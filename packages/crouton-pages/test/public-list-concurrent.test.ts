/**
 * #5473 fix round 1 — the public collection block shows its rows once both lists
 * have arrived.
 *
 * On the preview, signed out, /test1/fr/library stayed on « Chargement... »: the
 * page menu asks `/api/public/test1/mainArticles` twice and the block asks a third
 * time, all at once. The endpoint was a nitro `defineCachedEventHandler`, which
 * makes concurrent requests for the same key await ONE shared promise (nitropack
 * dist/runtime/internal/cache.mjs, `pending[key]`). On Cloudflare Workers a request
 * awaiting a promise another request created is cancelled once that request ends,
 * so the block's request never answered (3 concurrent curls on the preview: one
 * 200, two hung until timeout; fresh cache keys and single requests answered).
 *
 * The test runs the REAL list handler. Nitro's runtime isn't a dependency of this
 * package, so `defineCachedEventHandler` is a small copy of nitro's sharing rule
 * (one in-flight promise per cache key) — enough to say "no request waits on
 * another request's work", which is the property Workers needs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.hoisted(() => {
  const g = globalThis as any
  // nitro: concurrent calls with the same key share the first call's promise
  g.defineCachedEventHandler = (fn: any, opts: any) => {
    const pending: Record<string, Promise<any>> = {}
    return (event: any) => {
      const key = opts?.getKey ? opts.getKey(event) : event.path
      if (!pending[key]) {
        pending[key] = Promise.resolve(fn(event)).finally(() => delete pending[key])
      }
      return pending[key]
    }
  }
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (event: any, name: string) => event.params[name]
  g.getQuery = () => ({})
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  g.useDB = () => (globalThis as any).__db
})

// Partial: concurrent dynamic imports can get the real auth schema from vitest's
// mocker, and that module needs drizzle's real table builders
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

const articles = [
  { id: 'seed:main:articles:forest-walks', title: 'Forest walks', createdAt: '2026-12-01' },
  { id: 'seed:main:articles:river-notes', title: 'River notes', createdAt: '2026-12-02' }
]

// Team lookup ends in .limit(); the binder lookup doesn't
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

const request = (requestId: string) => ({
  path: '/api/public/test1/mainArticles',
  params: { team: 'test1', collection: 'mainArticles' },
  context: { requestId }
})

describe('public list endpoint under concurrent requests (#5473)', () => {
  let getAll: ReturnType<typeof vi.fn>

  function register() {
    getAll = vi.fn(async () => articles.map(a => ({ ...a })))
    ;(globalThis as any).__crouton_query_registry = { mainArticles: { getAll: async () => getAll } }
    ;(globalThis as any).__db = makeDb()
  }

  beforeEach(register)

  it('the menu (twice) and the block asking at once each get the rows from their own request', async () => {
    const [menuA, menuB, block] = await Promise.all([
      (listHandler as any)(request('menu-a')),
      (listHandler as any)(request('menu-b')),
      (listHandler as any)(request('block'))
    ])

    // No request rides on another's work (on Workers that wait never ends)
    expect(getAll).toHaveBeenCalledTimes(3)
    for (const res of [menuA, menuB, block]) {
      expect(res.data.map((r: any) => r.title)).toEqual(['River notes', 'Forest walks'])
    }
  })
})
