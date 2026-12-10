/**
 * #3136 — a rejected move/reorder must not write anything.
 * #4711 — move/reorder require `pages:edit`: a plain member (no grant) is
 * refused 403 even on their own pages, before any lookup or write.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
  g.getRouterParams = (event: any) => event?.__params ?? {}
  g.readBody = async (event: any) => event?.__body
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err)
  return { rows: [] as any[], updates: vi.fn(), role: 'member' }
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
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  resolveTeamAndCheckMembership: async () => ({
    team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: h.role }
  })
}))
// can() (#4108): owner/admin may pages:edit with no site config, member not
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub } = await import('./stubs/team-auth')
  return teamAuthStub(() => ({ team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: h.role } })).module
})

import moveHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId]/move.patch'
import reorderHandler from '../collections/pages/server/api/teams/[id]/pages-pages/reorder.patch'

function installDb() {
  ;(globalThis as any).useDB = () => ({
    select: () => {
      const chain: any = {
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        then: (res: any) => Promise.resolve(h.rows).then(res)
      }
      return chain
    },
    update: () => {
      const chain: any = {
        set: (v: any) => { h.updates(v); return chain },
        where: () => chain,
        returning: async () => [{ id: 'x' }]
      }
      return chain
    }
  })
}

const move = (pageId: string) =>
  (moveHandler as any)({ __params: { pageId }, __body: { order: 1, parentId: null } })
const reorder = (ids: string[]) =>
  (reorderHandler as any)({ __body: { updates: ids.map((id, i) => ({ id, order: i })) } })

describe('page move/reorder authorization (#3136)', () => {
  beforeEach(() => {
    h.updates.mockClear()
    h.role = 'member'
    h.rows = []
    installDb()
  })

  it('member moving another member\'s page → 403, nothing written', async () => {
    h.rows = [{ id: 'p1', owner: 'other', path: '/p1/', depth: 0 }]
    await expect(move('p1')).rejects.toMatchObject({ status: 403 })
    expect(h.updates).not.toHaveBeenCalled()
  })

  it('member moving own page → 403, nothing written (#4711)', async () => {
    h.rows = [{ id: 'p1', owner: 'u1', path: '/p1/', depth: 0 }]
    await expect(move('p1')).rejects.toMatchObject({ status: 403 })
    expect(h.updates).not.toHaveBeenCalled()
  })

  it('admin moving anyone\'s page → ok', async () => {
    h.role = 'admin'
    h.rows = [{ id: 'p1', owner: 'other', path: '/p1/', depth: 0 }]
    await expect(move('p1')).resolves.toBeDefined()
  })

  it('missing page → 404', async () => {
    h.role = 'admin'
    h.rows = []
    await expect(move('nope')).rejects.toMatchObject({ status: 404 })
  })

  it('member reordering a mix of own and others\' pages → 403 with no partial write', async () => {
    h.rows = [{ id: 'a', owner: 'u1' }, { id: 'b', owner: 'other' }]
    await expect(reorder(['a', 'b'])).rejects.toMatchObject({ status: 403 })
    expect(h.updates).not.toHaveBeenCalled()
  })

  // Admins skip the own-rows lookup (seesAll), so a member is the only caller that
  // reached the 404; since #4711 the guard refuses them before the lookup.
  it('member reordering missing ids → 403 before any lookup, nothing written (#4711)', async () => {
    h.rows = [{ id: 'a', owner: 'u1' }]
    await expect(reorder(['a', 'b'])).rejects.toMatchObject({ status: 403 })
    expect(h.updates).not.toHaveBeenCalled()
  })

  it('member reordering own pages → 403, nothing written (#4711)', async () => {
    h.rows = [{ id: 'a', owner: 'u1' }, { id: 'b', owner: 'u1' }]
    await expect(reorder(['a', 'b'])).rejects.toMatchObject({ status: 403 })
    expect(h.updates).not.toHaveBeenCalled()
  })

  it('admin reordering anyone\'s pages → ok', async () => {
    h.role = 'admin'
    h.rows = [{ id: 'a', owner: 'other' }]
    await expect(reorder(['a'])).resolves.toHaveLength(1)
  })
})
