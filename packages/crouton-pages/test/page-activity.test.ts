/**
 * #4785 — page create / update / delete each ask for exactly one Activité entry
 * (`crouton:activity`) after a successful save; a refused save (404) asks for
 * none; the "before" is the plain table row (no joined people); and a failing
 * hook never fails the save.
 *
 * The real route handlers and the real queries run; drizzle is a recorder (as in
 * pages-write-requires-edit.test.ts). `requireCan()` is the ./stubs/team-auth
 * stand-in; the hook bus is a `vi.fn` spy behind `nitropack/runtime`.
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
  return {
    callHook: vi.fn(async (..._a: any[]) => {}),
    create: vi.fn(async (d: any) => d),
    found: true,
    /** Stored translations served by the select read (null = the plain ROW, no translations). */
    stored: null as Record<string, any> | null,
    ctx: () => ({ team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: 'admin' } })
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
vi.mock('nitropack/runtime', () => ({ useNitroApp: () => ({ hooks: { callHook: h.callHook } }) }))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { id: 'id', teamId: 'teamId', owner: 'owner', path: 'path', order: 'order' }
}))
vi.mock('../collections/pages/server/database/queries', async orig => ({
  ...(await orig() as object),
  createPagesPage: h.create
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({ resolveTeamAndCheckMembership: async () => h.ctx() }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub } = await import('./stubs/team-auth')
  return teamAuthStub(h.ctx).module
})

import postHandler from '../collections/pages/server/api/teams/[id]/pages-pages/index.post'
import patchHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].patch'
import deleteHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].delete'

/** The plain row the recorder's `select()` returns: only the table's own columns. */
const ROW = { id: 'p1', teamId: 'team_1', owner: 'other', path: '/p1/', depth: 0, status: 'draft' }

/** A db whose update/delete `returning()` finds p1 (or nothing when `h.found` is false). `.leftJoin` is a pass-through. */
function installDb() {
  ;(globalThis as any).useDB = () => {
    const writer = () => () => {
      const chain: any = {
        set: () => chain,
        where: () => chain,
        returning: async () => (h.found ? [{ ...ROW, status: 'published' }] : []),
        then: (res: any) => Promise.resolve([]).then(res)
      }
      return chain
    }
    const row = () => (h.stored ? { ...ROW, translations: structuredClone(h.stored) } : { ...ROW })
    const select = () => {
      const chain: any = {
        from: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: async () => [row()],
        then: (res: any) => Promise.resolve([row()]).then(res)
      }
      return chain
    }
    return { update: writer(), delete: writer(), select }
  }
}

const validPage = { pageType: 'regular', status: 'draft', visibility: 'public', translations: { en: { title: 'T', slug: 't' } } }
const create = () => (postHandler as any)({ __body: validPage })
const update = () => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: { status: 'published' } })
const remove = () => (deleteHandler as any)({ __params: { pageId: 'p1' } })

const activityCalls = () => h.callHook.mock.calls.filter(c => c[0] === 'crouton:activity').map(c => c[1])

beforeEach(() => {
  h.callHook.mockReset()
  h.callHook.mockImplementation(async () => {})
  h.create.mockClear()
  h.found = true
  h.stored = null
  installDb()
})

describe('page saves record the languages they changed (#4934)', () => {
  const patch = (body: any) => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: body })

  // covers: T1
  it('only the language whose title changed is listed, though all are sent', async () => {
    h.stored = { en: { title: 'T', slug: 't' }, fr: { title: 'F', slug: 'f' }, nl: { title: 'N', slug: 'n' } }
    await patch({ translations: { en: { title: 'T', slug: 't' }, fr: { title: 'F2', slug: 'f' }, nl: { title: 'N', slug: 'n' } } })
    expect(activityCalls()[0].metadata.locales).toEqual(['fr'])
  })

  // covers: T2
  it('a status-only save records no languages', async () => {
    h.stored = { en: { title: 'T', slug: 't' } }
    await patch({ status: 'published' })
    expect(activityCalls()[0]).not.toHaveProperty('metadata')
  })

  // covers: T3
  it('a deleted language is listed', async () => {
    h.stored = { en: { title: 'T', slug: 't' }, fr: { title: 'F', slug: 'f' } }
    await patch({ translations: { fr: null } })
    expect(activityCalls()[0].metadata.locales).toEqual(['fr'])
  })

  // covers: T4
  it('undefined, null and empty string count as the same value', async () => {
    h.stored = { en: { title: 'T', slug: 't' }, nl: { title: 'N', slug: 'n' } }
    await patch({ translations: { en: { title: 'T', slug: 't' }, nl: { title: 'N', slug: 'n', seoTitle: null, seoDescription: '' } } })
    expect(activityCalls()[0]).not.toHaveProperty('metadata')
  })

  // covers: T5
  it('create lists the languages created with a title', async () => {
    await create()
    expect(activityCalls()[0].metadata.locales).toEqual(['en'])
  })
})

describe('page writes record one Activité entry (#4785)', () => {
  // covers: T1
  it('create → one `create` entry with the generated id', async () => {
    const result: any = await create()
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ teamId: 'team_1', operation: 'create', collection: 'pagesPages', itemId: result.id, source: 'crouton-pages' })
    expect(calls[0].itemId).toBeTruthy()
    expect(calls[0].after).toBe(result)
    expect(calls[0].event).toBeDefined()
  })

  // covers: T1
  it('update → one `update` entry; before is exactly the plain row', async () => {
    const result = await update()
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ operation: 'update', collection: 'pagesPages', itemId: 'p1', after: result })
    expect(calls[0].before).toEqual(ROW)
    for (const k of ['ownerUser', 'createdByUser', 'updatedByUser']) expect(calls[0].before).not.toHaveProperty(k)
  })

  // covers: T1
  it('delete → one `delete` entry with the row as it was', async () => {
    expect(await remove()).toEqual({ success: true })
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ operation: 'delete', collection: 'pagesPages', itemId: 'p1' })
    expect(calls[0].before).toEqual(ROW)
  })

  // covers: T1
  it.each([['update', update], ['delete', remove]] as const)('%s that 404s → no entry', async (_n, call) => {
    h.found = false
    await expect(call()).rejects.toMatchObject({ status: 404 })
    expect(activityCalls()).toHaveLength(0)
  })

  // covers: T1
  it.each([['create', create], ['update', update], ['delete', remove]] as const)('%s still succeeds when the hook throws', async (_n, call) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.callHook.mockImplementation(async () => { throw new Error('listener down') })
    await expect(call()).resolves.toBeTruthy()
    expect(h.callHook).toHaveBeenCalledTimes(1)
  })
})
