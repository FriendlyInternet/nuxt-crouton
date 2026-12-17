/**
 * #5377 — the nav data (`GET /api/teams/<team>/pages`) tells the menu which
 * binders link their items by readable slug: `slugAddresses: true` top-level on
 * an opted-in binder row, never inside `config` (so it never round-trips into a
 * save), and no key at all otherwise. Drives the real handler with a mocked DB;
 * `hasSlugAddresses` is mocked here because its real lookup (the query registry)
 * is covered by test/binder-item-address.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({ rows: [] as any[] }))

vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = () => 't'
  g.getQuery = () => ({ locale: 'en' })
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err)
  g.useDB = () => ({
    select: () => {
      const chain: any = {
        from: () => chain,
        where: () => chain,
        limit: () => chain,
        orderBy: async () => state.rows,
        then: (res: any) => Promise.resolve([{ id: 't' }]).then(res)
      }
      return chain
    }
  })
})

vi.mock('drizzle-orm', () => ({
  eq: (_a: any, b: any) => ({ op: 'eq', b }),
  or: (...a: any[]) => ({ op: 'or', a }),
  and: (...a: any[]) => ({ op: 'and', a }),
  asc: (a: any) => a,
  inArray: (_a: any, b: any) => ({ op: 'in', b })
}))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({ getServerSession: async () => null }))
vi.mock('@fyit/crouton-auth/server/utils/scoped-access', () => ({ validateScopedTokenFromEvent: async () => null }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'id', slug: 'slug' },
  member: { id: 'id', role: 'role', userId: 'userId', organizationId: 'organizationId' }
}))
vi.mock('../server/utils/binder-item', () => ({
  hasSlugAddresses: (collection: string) => collection === 'articles'
}))

import handler from '../server/api/teams/[id]/pages.get'

const row = (id: string, pageType: string, config: unknown) => ({
  id, title: id, slug: id, pageType, status: 'published', visibility: 'public',
  showInNavigation: true, parentId: null, order: 0, depth: 0, path: id, config
})

const run = async () => {
  const res: any = await (handler as any)({})
  return Object.fromEntries(res.data.map((r: any) => [r.id, r]))
}

describe('GET pages — slugAddresses on binder nav rows (#5377)', () => {
  beforeEach(() => {
    state.rows = []
  })

  // covers: T3
  it('opted-in binder row → slugAddresses true top-level, not in config (case 8)', async () => {
    state.rows = [row('articles', 'pages:collection-binder', JSON.stringify({ collection: 'articles' }))]
    const byId = await run()
    expect(byId.articles.slugAddresses).toBe(true)
    expect('slugAddresses' in byId.articles.config).toBe(false)
  })

  // covers: T3
  it('not opted in, no collection, unparseable config, regular page → no key, still answers (case 12b)', async () => {
    state.rows = [
      row('topics', 'pages:collection-binder', JSON.stringify({ collection: 'topics' })),
      row('empty', 'pages:collection-binder', '{}'),
      row('broken', 'pages:collection-binder', '{not json'),
      row('about', 'pages:regular', JSON.stringify({ collection: 'articles' }))
    ]
    const byId = await run()
    expect(Object.keys(byId)).toEqual(['topics', 'empty', 'broken', 'about'])
    for (const id of ['topics', 'empty', 'broken', 'about']) {
      expect('slugAddresses' in byId[id]).toBe(false)
    }
  })
})
