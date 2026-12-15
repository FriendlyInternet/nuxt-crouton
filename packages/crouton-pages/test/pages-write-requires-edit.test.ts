/**
 * #4711 — every page write API requires `pages:edit`.
 *
 * Create, update, delete, reorder and move all go through `requireCan(event,
 * 'pages:edit')`: owner and admin pass by default, a plain member (no grant) and
 * someone outside the team are refused 403 before anything is written, and a
 * site config that gives `member` `pages:edit` lets that member through.
 *
 * The real route handlers and the real queries run; drizzle is a recorder (as in
 * pages-edit-action.test.ts). `requireCan()` is the test stand-in from
 * ./stubs/team-auth — the real one is proven in crouton-auth's tests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
  g.getRouterParams = (event: any) => event?.__params ?? {}
  g.getRouterParam = (event: any, name: string) => event?.__params?.[name]
  g.readBody = async (event: any) => event?.__body
  g.readValidatedBody = async (event: any, validate: any) => validate(event?.__body)
  g.useRuntimeConfig = () => ({})
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err)
  const h: any = {
    grants: {} as Record<string, '*' | string[]>,
    role: 'member' as string,
    outsider: false,
    writes: [] as string[],
    create: vi.fn(async (d: any) => d),
    stub: null as null | { asked: string[] },
    // requireCan resolves team + membership first: someone outside the team is
    // refused there, the way the real resolveTeamAndCheckMembership refuses them.
    ctx: () => {
      if (h.outsider) throw Object.assign(new Error('Not a member'), { status: 403 })
      return { team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: h.role } }
    }
  }
  return h as {
    grants: Record<string, '*' | string[]>
    role: string
    outsider: boolean
    writes: string[]
    create: ReturnType<typeof vi.fn>
    stub: null | { asked: string[] }
    ctx: () => { team: { id: string }, user: { id: string }, membership: { role: string } }
  }
})

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...a: any[]) => ({ op: 'and', a }),
  inArray: (a: any, b: any) => ({ op: 'in', a, b }),
  desc: (a: any) => a,
  asc: (a: any) => a,
  sql: (() => ({})) as any
}))
vi.mock('drizzle-orm/sqlite-core', () => ({ alias: (t: any) => t }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({ user: {} }))
// The Activité hook (#4785) is a no-op here; the real nitropack/runtime doesn't load outside a Nitro build
vi.mock('nitropack/runtime', () => ({ useNitroApp: () => ({ hooks: { callHook: () => Promise.resolve() } }) }))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { id: 'id', teamId: 'teamId', owner: 'owner', path: 'path', order: 'order' }
}))
vi.mock('../collections/pages/server/database/queries', async orig => ({
  ...(await orig() as object),
  createPagesPage: h.create
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({ resolveTeamAndCheckMembership: async () => h.ctx() }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub, DEFAULT_GRANTS } = await import('./stubs/team-auth')
  const stub = teamAuthStub(h.ctx, () => ({ ...DEFAULT_GRANTS, ...h.grants }))
  h.stub = stub
  return stub.module
})

import postHandler from '../collections/pages/server/api/teams/[id]/pages-pages/index.post'
import patchHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].patch'
import deleteHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].delete'
import reorderHandler from '../collections/pages/server/api/teams/[id]/pages-pages/reorder.patch'
import moveHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId]/move.patch'

/** A db that records every update/delete and finds page p1 (owned by someone else). */
function installDb() {
  const row = { id: 'p1', owner: 'other', path: '/p1/', depth: 0 }
  ;(globalThis as any).useDB = () => {
    const writer = (kind: string) => () => {
      h.writes.push(kind)
      const chain: any = {
        set: () => chain,
        where: () => chain,
        returning: async () => [{ id: 'p1' }],
        then: (res: any) => Promise.resolve([]).then(res)
      }
      return chain
    }
    const select = () => {
      const chain: any = {
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: async () => [row],
        then: (res: any) => Promise.resolve([row]).then(res)
      }
      return chain
    }
    return { update: writer('update'), delete: writer('delete'), select }
  }
}

const validPage = { pageType: 'regular', status: 'draft', visibility: 'public', translations: { en: { title: 'T', slug: 't' } } }

const endpoints: Record<string, () => Promise<unknown>> = {
  create: () => (postHandler as any)({ __body: validPage }),
  update: () => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: { status: 'published' } }),
  delete: () => (deleteHandler as any)({ __params: { pageId: 'p1' } }),
  reorder: () => (reorderHandler as any)({ __body: { updates: [{ id: 'p1', order: 0 }] } }),
  move: () => (moveHandler as any)({ __params: { pageId: 'p1' }, __body: { order: 1, parentId: null } })
}

/** Did the endpoint write anything (create call or a recorded update/delete)? */
const wrote = () => h.create.mock.calls.length > 0 || h.writes.length > 0

beforeEach(() => {
  h.grants = {}
  h.role = 'member'
  h.outsider = false
  h.writes = []
  h.create.mockClear()
  h.stub!.asked.length = 0
  installDb()
})

describe.each(Object.keys(endpoints))('page write API: %s (#4711)', (name) => {
  const call = endpoints[name]!

  it('T1 plain member (no grant) → 403, nothing written', async () => {
    await expect(call()).rejects.toMatchObject({ status: 403 })
    expect(wrote()).toBe(false)
    expect(h.stub!.asked).toContain('pages:edit')
  })

  it('T2 admin → passes and writes', async () => {
    h.role = 'admin'
    await expect(call()).resolves.toBeDefined()
    expect(wrote()).toBe(true)
    expect(h.stub!.asked).toContain('pages:edit')
  })

  it('T3 owner → passes and writes', async () => {
    h.role = 'owner'
    await expect(call()).resolves.toBeDefined()
    expect(wrote()).toBe(true)
  })

  it('T4 member with pages:edit granted by the site → passes and writes', async () => {
    h.grants = { member: ['pages:edit'] }
    await expect(call()).resolves.toBeDefined()
    expect(wrote()).toBe(true)
    expect(h.stub!.asked).toContain('pages:edit')
  })

  it('T5 not in the team → 403, nothing written, asked pages:edit', async () => {
    h.outsider = true
    await expect(call()).rejects.toMatchObject({ status: 403 })
    expect(wrote()).toBe(false)
    expect(h.stub!.asked).toEqual(['pages:edit'])
  })
})
