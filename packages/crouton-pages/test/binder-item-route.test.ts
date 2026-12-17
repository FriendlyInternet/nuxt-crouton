/**
 * #5296 — the page route for a binder item address (`/{binder}/{itemId}`) answers
 * 404 when the item doesn't exist for this visitor, AFTER the page's own 401/403.
 * Runs the real `[...slug].get.ts` handler with a scripted DB.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  const state = { slug: 'articles/x', queue: [] as any[][] }
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (_e: any, name: string) => ({ id: 'test1', slug: state.slug } as any)[name]
  g.getQuery = () => ({ locale: 'en' })
  const setResponseHeader = vi.fn()
  g.setResponseHeader = setResponseHeader
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  g.useDB = () => ({
    select: () => {
      const result = state.queue.length ? state.queue.shift()! : []
      const chain: any = {
        from: () => chain,
        where: () => chain,
        limit: () => chain,
        orderBy: () => chain,
        then: (res: any, rej: any) => Promise.resolve(result).then(res, rej)
      }
      return chain
    }
  })
  return {
    state,
    setResponseHeader,
    getServerSession: vi.fn(),
    can: vi.fn(),
    validateScopedTokenFromEvent: vi.fn()
  }
})

vi.mock('drizzle-orm', () => ({
  eq: (_a: any, b: any) => ({ op: 'eq', b }),
  or: (...a: any[]) => ({ op: 'or', a }),
  and: (...a: any[]) => ({ op: 'and', a }),
  sql: () => ({ op: 'sql' })
}))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'id', slug: 'slug' },
  member: { id: 'id', role: 'role', userId: 'userId', organizationId: 'organizationId' }
}))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { id: 'id', teamId: 'teamId', slug: 'slug', translations: 'translations', pageType: 'pageType', status: 'status', visibility: 'visibility', depth: 'depth' }
}))
vi.mock('../server/lib/app-query-registry.js', () => ({ appQueryRegistry: () => null }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({ getServerSession: h.getServerSession }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({ can: h.can }))
vi.mock('@fyit/crouton-auth/server/utils/scoped-access', () => ({ validateScopedTokenFromEvent: h.validateScopedTokenFromEvent }))

import handler from '../server/api/teams/[id]/pages/[...slug].get'

const TEAM = { id: 't1', slug: 'test1' }
const ITEMS = [{ id: 'real', title: 'Forest walks', status: 'published' }]

function binder(visibility: string, collection = 'articles') {
  return {
    id: 'p1',
    slug: 'articles',
    parentId: null,
    pageType: 'pages:collection-binder',
    status: 'published',
    visibility,
    config: JSON.stringify({ collection })
  }
}

/**
 * Select order for `articles/<item>`: team → item slug (base, translated) →
 * binder slug (base) → membership rows (page check, then helper) as given.
 */
function script(itemId: string, page: any, memberships: number) {
  h.state.slug = `articles/${itemId}`
  h.state.queue = [[TEAM], [], [], [page], ...Array.from({ length: memberships }, () => [{ id: 'm1', role: 'member' }])]
}

const run = () => (handler as any)({})

beforeEach(() => {
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => ITEMS,
      getByIds: async () => async (teamId: string, ids: string[]) => teamId === 't1' ? ITEMS.filter(i => ids.includes(i.id)) : []
    }
  }
  h.getServerSession.mockReset().mockResolvedValue(null)
  h.can.mockReset().mockResolvedValue(false)
  h.validateScopedTokenFromEvent.mockReset().mockResolvedValue(null)
  h.setResponseHeader.mockReset()
})

describe('binder item page route (#5296)', () => {
  // covers: T2
  it('public binder + made-up id → 404 (case 1)', async () => {
    script('made-up', binder('public'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('public binder + real id → 200 with config.binderItemId (case 2)', async () => {
    script('real', binder('public'), 0)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('real')
  })

  // covers: T2
  it('members binder, signed out → 401 for a real and a made-up id (case 8)', async () => {
    script('real', binder('members'), 0)
    await expect(run()).rejects.toMatchObject({ status: 401 })
    script('made-up', binder('members'), 0)
    await expect(run()).rejects.toMatchObject({ status: 401 })
  })

  // covers: T2
  it('members binder, member + made-up id → 404 (case 6)', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    script('made-up', binder('members'), 2)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('members binder, member + real id → 200', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    script('real', binder('members'), 2)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('real')
  })

  // covers: T2
  it('hidden binder, signed out, real id → 404 (case 10)', async () => {
    script('real', binder('hidden'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('scoped binder, valid token but no session → 404 (case 11)', async () => {
    h.validateScopedTokenFromEvent.mockResolvedValue({ organizationId: 't1', resourceType: 'page', resourceId: 'p1' })
    script('real', binder('scoped'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('scoped binder, neither token nor session → 401 (case 11)', async () => {
    script('real', binder('scoped'), 0)
    await expect(run()).rejects.toMatchObject({ status: 401 })
  })

  // covers: T2
  it('members binder over a collection not in the query list, member → 200 as today', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    script('anything', binder('members', 'salesEvents'), 1)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('anything')
  })

  // covers: T2
  it('public binder over a collection not in the query list → 404', async () => {
    script('anything', binder('public', 'salesEvents'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })
})

describe('draft page route (#5383)', () => {
  function plainPage(status: string) {
    return {
      id: 'p2',
      teamId: 't1',
      slug: 'about',
      parentId: null,
      pageType: 'regular',
      status,
      visibility: 'public',
      config: null
    }
  }

  /** Select order for a plain root slug: team → base-slug hit (no parent, so no parent query). */
  function scriptPlain(page: any) {
    h.state.slug = 'about'
    h.state.queue = [[TEAM], [page]]
  }

  const signedInAs = (id: string) => h.getServerSession.mockResolvedValue({ user: { id } })
  const noStore = () => h.setResponseHeader.mock.calls.some(c => c[1] === 'Cache-Control' && c[2] === 'private, no-store')

  // covers: T1
  it('draft + caller with pages:edit in this team → 200, answered private, no-store', async () => {
    signedInAs('editor')
    h.can.mockImplementation(async (team: string, _u: string, action: string) => team === 't1' && action === 'pages:edit')
    scriptPlain(plainPage('draft'))
    const res = await run()
    expect(res.data.status).toBe('draft')
    expect(h.can).toHaveBeenCalledWith('t1', 'editor', 'pages:edit', expect.anything())
    expect(noStore()).toBe(true)
  })

  // covers: T1
  it('draft, signed out → 404 (T2a)', async () => {
    scriptPlain(plainPage('draft'))
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('draft, member without pages:edit → 404 (T2b)', async () => {
    signedInAs('member')
    scriptPlain(plainPage('draft'))
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('draft, pages:edit only in another team → 404 (T2c)', async () => {
    signedInAs('other-editor')
    h.can.mockImplementation(async (team: string) => team === 't2')
    scriptPlain(plainPage('draft'))
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('archived + editor → 404 (T2d)', async () => {
    signedInAs('editor')
    h.can.mockResolvedValue(true)
    scriptPlain(plainPage('archived'))
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('_home with only a draft root + editor → 404 (T3)', async () => {
    signedInAs('editor')
    h.can.mockResolvedValue(true)
    h.state.slug = '_home'
    h.state.queue = [[TEAM], []]
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('published page, signed out → 200 without asking about edit rights', async () => {
    scriptPlain(plainPage('published'))
    const res = await run()
    expect(res.data.status).toBe('published')
    expect(h.can).not.toHaveBeenCalled()
  })
})
