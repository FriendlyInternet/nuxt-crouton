/**
 * #4426 — the public list and item endpoints serve only the items at least one
 * public, published binder of the collection shows (`config.filter`).
 *
 * Runs the REAL handlers with a scripted DB (same harness as
 * public-collection-access.test.ts). The binder query asks the DB for public,
 * published binders only, so the script returns just those.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  const state = { itemId: 'forest', binders: [] as Record<string, unknown>[] }
  g.defineCachedEventHandler = (fn: any) => fn
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (_e: any, name: string) => ({ team: 't', collection: 'mainArticles', itemId: state.itemId } as any)[name]
  g.getQuery = () => ({})
  g.useAppConfig = () => ({})
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  g.useDB = () => ({
    select: () => {
      let isTeamQuery = false
      const chain: any = {
        from: () => chain,
        where: () => chain,
        limit: () => { isTeamQuery = true; return chain },
        then: (res: any, rej: any) => Promise.resolve(
          isTeamQuery
            ? [{ id: 't', slug: 't' }]
            : state.binders.map(config => ({ config: JSON.stringify(config) }))
        ).then(res, rej)
      }
      return chain
    }
  })
  return { state }
})

vi.mock('drizzle-orm', () => ({
  eq: (_a: any, b: any) => ({ op: 'eq', b }),
  or: (...a: any[]) => ({ op: 'or', a }),
  and: (...a: any[]) => ({ op: 'and', a })
}))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'id', slug: 'slug' }
}))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { teamId: 'teamId', pageType: 'pageType', status: 'status', visibility: 'visibility' }
}))

import listHandler from '../server/api/public/[team]/[collection].get'
import itemHandler from '../server/api/public/[team]/[collection]/[itemId].get'

const rows = [
  { id: 'forest', topic: 'nature', status: 'published' },
  { id: 'city', topic: 'cities', status: 'published' },
  { id: 'river', topic: 'nature', status: 'published' }
]

const articles = { collection: 'mainArticles' }
const nature = { collection: 'mainArticles', filter: { field: 'topic', value: 'nature' } }

const listIds = async () => ((await (listHandler as any)({})).data as any[]).map(r => r.id)
const item = (id: string) => { h.state.itemId = id; return (itemHandler as any)({}) }

beforeEach(() => {
  ;(globalThis as any).__crouton_query_registry = {
    mainArticles: {
      getAll: async () => async () => rows,
      getByIds: async () => async (_t: string, ids: string[]) => rows.filter(r => ids.includes(r.id))
    }
  }
})

describe('public endpoints vs binder filter (#4426)', () => {
  // covers: T3, T4
  it('only public binder filtered on Nature → no city rows; city item 404, nature item answers', async () => {
    h.state.binders = [nature]
    expect(await listIds()).toEqual(['forest', 'river'])
    await expect(item('city')).rejects.toMatchObject({ status: 404 })
    expect((await item('forest')).data.id).toBe('forest')
  })

  // covers: T9
  it('public Nature + members-only Cities (not returned by the public query) → no city article', async () => {
    h.state.binders = [nature]
    expect(await listIds()).not.toContain('city')
    await expect(item('city')).rejects.toMatchObject({ status: 404 })
  })

  // covers: T8
  it('public unfiltered Articles + public Nature → every row', async () => {
    h.state.binders = [articles, nature]
    expect(await listIds()).toEqual(['forest', 'city', 'river'])
    expect((await item('city')).data.id).toBe('city')
  })

  // covers: T1
  it('a broken filter on the only public binder → nothing served', async () => {
    h.state.binders = [{ collection: 'mainArticles', filter: { field: 'topic' } }]
    expect(await listIds()).toEqual([])
    await expect(item('forest')).rejects.toMatchObject({ status: 404 })
  })

  it('a binder over another collection does not count → 404', async () => {
    h.state.binders = [{ collection: 'mainTopics' }]
    await expect((listHandler as any)({})).rejects.toMatchObject({ status: 404 })
    await expect(item('forest')).rejects.toMatchObject({ status: 404 })
  })
})
