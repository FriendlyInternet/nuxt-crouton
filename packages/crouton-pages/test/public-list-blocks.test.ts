/**
 * #5645 — the public list leaves `blocks` fields (stored block JSON) out, at the
 * top level and inside `translations`; the single-item endpoint keeps them.
 *
 * Runs the REAL list and item handlers (harness as in public-list-concurrent.test.ts),
 * with the app config naming `body` as a blocks field of mainArticles.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.hoisted(() => {
  const g = globalThis as any
  g.defineCachedEventHandler = (fn: any) => fn
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (event: any, name: string) => event.params[name]
  g.getQuery = () => ({})
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  g.useDB = () => (globalThis as any).__db
  g.useAppConfig = () => ({
    croutonCollections: {
      mainArticles: { fields: [{ name: 'body', type: 'blocks' }, { name: 'title', type: 'string' }] }
    }
  })
})

vi.mock('drizzle-orm', async importOriginal => ({
  ...(await importOriginal<typeof import('drizzle-orm')>()),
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

const en = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Quiet paths"}]}]}'
const fr = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Sentiers calmes"}]}]}'
const articles = [
  {
    id: 'forest-walks',
    title: 'Forest walks',
    body: en,
    createdAt: '2026-12-01',
    translations: { en: { title: 'Forest walks', body: en }, fr: { title: 'Promenades en forêt', body: fr } }
  }
]

function makeDb() {
  return {
    select: () => {
      let isTeamQuery = false
      const chain: any = {
        from: () => chain,
        where: () => chain,
        limit: () => { isTeamQuery = true; return chain },
        then: (res: any, rej: any) => Promise.resolve(
          isTeamQuery
            ? [{ id: 'team-1', slug: 'test1' }]
            : [{ config: JSON.stringify({ collection: 'mainArticles' }) }]
        ).then(res, rej)
      }
      return chain
    }
  }
}

const request = (itemId?: string) => ({
  path: itemId ? `/api/public/test1/mainArticles/${itemId}` : '/api/public/test1/mainArticles',
  params: itemId
    ? { team: 'test1', collection: 'mainArticles', itemId }
    : { team: 'test1', collection: 'mainArticles' },
  context: {}
})

describe('public list leaves blocks fields out (#5645)', () => {
  beforeEach(() => {
    const clone = () => articles.map(a => structuredClone(a))
    ;(globalThis as any).__crouton_query_registry = {
      mainArticles: {
        getAll: async () => async () => clone(),
        getByIds: async () => async (_t: string, ids: string[]) => clone().filter(a => ids.includes(a.id))
      }
    }
    ;(globalThis as any).__db = makeDb()
  })

  // covers: T5
  it('list rows have no body at the top level or in translations, but keep the title', async () => {
    const res = await (listHandler as any)(request())
    expect(res.data).toHaveLength(1)
    const row = res.data[0]
    expect(row).not.toHaveProperty('body')
    expect(row.translations.fr).not.toHaveProperty('body')
    expect(row.translations.en).not.toHaveProperty('body')
    expect(row.title).toBe('Forest walks')
    expect(row.translations.fr.title).toBe('Promenades en forêt')
  })

  // covers: T5
  it('the single-item endpoint still returns body and its translations', async () => {
    const res = await (itemHandler as any)(request('forest-walks'))
    expect(res.data.body).toBe(en)
    expect(res.data.translations.fr.body).toBe(fr)
  })
})
