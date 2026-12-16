/**
 * #5296 — findBinderItem decides like the renderer's fetch path: a public binder by
 * the public item endpoint's rules, any other visibility by the team `?ids=` route's.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const auth = vi.hoisted(() => {
  const g = globalThis as any
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  return {
    getServerSession: vi.fn(),
    can: vi.fn()
  }
})

vi.mock('drizzle-orm', () => ({
  eq: (_a: any, b: any) => ({ op: 'eq', b }),
  and: (...a: any[]) => ({ op: 'and', a })
}))
vi.mock('../server/lib/app-query-registry.js', () => ({ appQueryRegistry: () => null }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({ getServerSession: auth.getServerSession }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({ can: auth.can }))

import { findBinderItem } from '../server/utils/binder-item'

const authSchema = { member: { id: 'id', userId: 'userId', organizationId: 'organizationId' } }

// Rows per team: getByIds is team-scoped
const ROWS: Record<string, any[]> = {
  t1: [
    { id: 'pub', title: 'Published', status: 'published', owner: 'alice' },
    { id: 'draft', title: 'Draft', status: 'draft', owner: 'alice' },
    { id: 'bobs', title: 'Bob note', owner: 'bob' }
  ],
  t2: [{ id: 'other-team', status: 'published', owner: 'alice' }]
}

function register(access?: Record<string, unknown>) {
  const getByIds = vi.fn(async (teamId: string, ids: string[]) => (ROWS[teamId] || []).filter(r => ids.includes(r.id)))
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => [],
      getByIds: async () => getByIds,
      ...(access ? { access: async () => access } : {})
    }
  }
  return getByIds
}

/** DB whose membership query returns `member` (one row or none). */
function db(member: boolean) {
  return {
    select: () => {
      const chain: any = {
        from: () => chain,
        where: () => chain,
        limit: () => chain,
        then: (res: any) => Promise.resolve(member ? [{ id: 'm1' }] : []).then(res)
      }
      return chain
    }
  }
}

const call = (over: Partial<Parameters<typeof findBinderItem>[0]>) =>
  findBinderItem({
    event: {},
    database: db(true),
    authSchema,
    teamId: 't1',
    collection: 'articles',
    itemId: 'pub',
    isPublic: true,
    ...over
  })

beforeEach(() => {
  delete (globalThis as any).__crouton_query_registry
  auth.getServerSession.mockReset()
  auth.can.mockReset()
  auth.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
  auth.can.mockResolvedValue(false)
})

describe('findBinderItem — public binder', () => {
  // covers: T1
  it('made-up id → 404 (case 1)', async () => {
    register()
    await expect(call({ itemId: 'made-up' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('published item → returned (case 2)', async () => {
    register()
    await expect(call({ itemId: 'pub' })).resolves.toMatchObject({ id: 'pub' })
  })

  // covers: T1
  it("status: 'draft' → 404 (case 3)", async () => {
    register()
    await expect(call({ itemId: 'draft' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it("list: 'own' → 404 before any query (case 4)", async () => {
    const getByIds = register({ list: 'own' })
    await expect(call({ itemId: 'pub' })).rejects.toMatchObject({ status: 404 })
    expect(getByIds).not.toHaveBeenCalled()
  })

  // covers: T1
  it('id that only exists in another team → 404 (case 5)', async () => {
    register()
    await expect(call({ itemId: 'other-team' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('collection not in the query list → 404', async () => {
    register()
    await expect(call({ collection: 'salesEvents' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('never asks for a session', async () => {
    register()
    await call({ itemId: 'pub' })
    expect(auth.getServerSession).not.toHaveBeenCalled()
  })
})

describe('findBinderItem — non-public binder', () => {
  // covers: T1
  it('member gets the real item, no published check (cases 6, 9)', async () => {
    register()
    await expect(call({ isPublic: false, itemId: 'draft' })).resolves.toMatchObject({ id: 'draft' })
  })

  // covers: T1
  it('member + made-up id → 404 (case 6)', async () => {
    register()
    await expect(call({ isPublic: false, itemId: 'made-up' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it("list: 'own' — own row returned without a permission check (case 7)", async () => {
    register({ list: 'own' })
    await expect(call({ isPublic: false, itemId: 'pub' })).resolves.toMatchObject({ id: 'pub' })
    expect(auth.can).not.toHaveBeenCalled()
  })

  // covers: T1
  it("list: 'own' — another member's row → 404, can() checked with 'collections:manage' (case 7)", async () => {
    register({ list: 'own' })
    await expect(call({ isPublic: false, itemId: 'bobs' })).rejects.toMatchObject({ status: 404 })
    expect(auth.can).toHaveBeenCalledWith('t1', 'alice', 'collections:manage', {})
  })

  // covers: T1
  it("list: 'own' — another member's row with the declared action allowed → returned (case 7)", async () => {
    register({ list: 'own', action: 'articles:moderate' })
    auth.can.mockResolvedValue(true)
    await expect(call({ isPublic: false, itemId: 'bobs' })).resolves.toMatchObject({ id: 'bobs' })
    expect(auth.can).toHaveBeenCalledWith('t1', 'alice', 'articles:moderate', {})
  })

  // covers: T1
  it('no session → 404 (case 10)', async () => {
    register()
    auth.getServerSession.mockResolvedValue(null)
    await expect(call({ isPublic: false })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('session without membership → 404 (case 11)', async () => {
    register()
    await expect(call({ isPublic: false, database: db(false) })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('session lookup throwing → 404, not 500', async () => {
    register()
    auth.getServerSession.mockRejectedValue(new Error('boom'))
    await expect(call({ isPublic: false })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('collection not in the query list (no app list) → null, no session lookup', async () => {
    register()
    await expect(call({ isPublic: false, collection: 'salesEvents', itemId: 'anything' })).resolves.toBeNull()
    expect(auth.getServerSession).not.toHaveBeenCalled()
  })
})
