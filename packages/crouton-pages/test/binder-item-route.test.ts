/**
 * #5296 — the page route for a binder item address (`/{binder}/{itemId}`) answers
 * 404 when the item doesn't exist for this visitor, AFTER the page's own 401/403.
 * Runs the real `[...slug].get.ts` handler with a scripted DB.
 * #4424 — readable item addresses: slug lookup, page-vs-item order, address meta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  const state = { slug: 'articles/x', locale: 'en', queue: [] as any[][] }
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (_e: any, name: string) => ({ id: 'test1', slug: state.slug } as any)[name]
  g.getQuery = () => ({ locale: state.locale })
  g.useRuntimeConfig = () => ({ croutonI18n: { defaultLocale: 'en', supportedLocales: ['en', 'fr', 'es', 'it'] } })
  g.setResponseHeader = () => {}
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
const ITEMS: any[] = [
  { id: 'real', title: 'Forest walks', status: 'published' }
]
// Opted-in collection (#4424): generated getBySlug, base slug = default-language slug
const ARTICLES: any[] = [
  { id: 'seed:fw', title: 'Forest walks', status: 'published', slug: 'forest-walks', translations: JSON.stringify({ en: { slug: 'forest-walks' }, fr: { slug: 'promenades-en-foret' } }) },
  { id: 'seed:home', title: 'Home', status: 'published', slug: 'home', translations: JSON.stringify({ en: { slug: 'home' } }) }
]
function articleBySlug(teamId: string, locale: string, slug: string) {
  if (teamId !== 't1' || !['en', 'fr'].includes(locale)) return null
  return ARTICLES.find(r => JSON.parse(r.translations)[locale]?.slug === slug || (locale === 'en' && r.slug === slug)) ?? null
}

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
  h.state.locale = 'en'
  h.state.queue = [[TEAM], [], [], [page], ...Array.from({ length: memberships }, () => [{ id: 'm1', role: 'member' }])]
}

const run = () => (handler as any)({})

beforeEach(() => {
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => ITEMS,
      getByIds: async () => async (teamId: string, ids: string[]) => teamId === 't1' ? ITEMS.filter(i => ids.includes(i.id)) : []
    },
    mainArticles: {
      getAll: async () => async () => ARTICLES,
      getByIds: async () => async (teamId: string, ids: string[]) => teamId === 't1' ? ARTICLES.filter(i => ids.includes(i.id)) : [],
      getBySlug: async () => async (teamId: string, locale: string, slug: string) => articleBySlug(teamId, locale, slug)
    },
    // A plain, not opted-in `slug` column (like sales events): no getBySlug
    plainSlugs: {
      getAll: async () => async () => [],
      getByIds: async () => async (teamId: string, ids: string[]) =>
        teamId === 't1' ? [{ id: 'ev1', slug: 'summer-fair', status: 'published' }].filter(i => ids.includes(i.id)) : []
    }
  }
  h.getServerSession.mockReset().mockResolvedValue(null)
  h.can.mockReset().mockResolvedValue(false)
  h.validateScopedTokenFromEvent.mockReset().mockResolvedValue(null)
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

// ── #4424: readable item addresses ──────────────────────────────────────────

const LIBRARY = { id: 'lib', slug: 'library', parentId: null, pageType: 'regular', status: 'published', visibility: 'public' }
const HOME = { id: 'home', slug: 'home', parentId: null, pageType: 'regular', status: 'published', visibility: 'public' }

function articlesBinder(over: Record<string, unknown> = {}) {
  return { ...binder('public', 'mainArticles'), parentId: 'lib', ...over }
}

/**
 * `library/articles/<seg>` where <seg> is not a page slug: team → seg (base,
 * translated) → binder `articles` (base) → its parent `library`.
 */
function scriptLibrary(seg: string, locale = 'en', page: any = articlesBinder()) {
  h.state.slug = `library/articles/${seg}`
  h.state.locale = locale
  h.state.queue = [[TEAM], [], [], [page], [LIBRARY]]
}

describe('binder item by readable address (#4424)', () => {
  // covers: T2
  it('en/forest-walks → the article; injects the resolved id; meta.itemPaths per language (cases 2, 3, 9)', async () => {
    scriptLibrary('forest-walks')
    const res = await run()
    expect(res.data.config.binderItemId).toBe('seed:fw')
    expect(res.meta.itemId).toBe('seed:fw')
    expect(res.meta.itemPaths).toEqual({ en: 'forest-walks', fr: 'promenades-en-foret', es: 'forest-walks', it: 'forest-walks' })
    expect(res.meta.slugAddresses).toBe(true)
    expect(res.meta.fullPath).toBe('library/articles')
  })

  // covers: T2
  it('fr/promenades-en-foret and es/forest-walks open the same article (cases 2, 4)', async () => {
    scriptLibrary('promenades-en-foret', 'fr')
    expect((await run()).data.config.binderItemId).toBe('seed:fw')
    scriptLibrary('forest-walks', 'es')
    expect((await run()).data.config.binderItemId).toBe('seed:fw')
  })

  // covers: T2
  it('the id address still opens it, with the same itemPaths (case 3 data)', async () => {
    scriptLibrary('seed:fw')
    const res = await run()
    expect(res.data.config.binderItemId).toBe('seed:fw')
    expect(res.meta.itemPaths.en).toBe('forest-walks')
  })

  // covers: T2
  it('a made-up slug → 404 (case 5)', async () => {
    scriptLibrary('made-up')
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('item slug equal to a root page slug: library/articles/home → the article (case 10)', async () => {
    h.state.slug = 'library/articles/home'
    h.state.locale = 'en'
    // team → `home` (base: the root page; no ancestors) → binder `articles` → `library`
    h.state.queue = [[TEAM], [HOME], [articlesBinder()], [LIBRARY]]
    const res = await run()
    expect(res.data.id).toBe('p1')
    expect(res.data.config.binderItemId).toBe('seed:home')
    expect(res.meta.itemPaths.en).toBe('home')
  })

  // covers: T2
  it('a page whose ancestors match the whole address still wins (case 10)', async () => {
    h.state.slug = 'library/home'
    h.state.locale = 'en'
    // team → `home` (base: child of library) → its parent `library`
    h.state.queue = [[TEAM], [{ ...HOME, parentId: 'lib' }], [LIBRARY]]
    const res = await run()
    expect(res.data.id).toBe('home')
    expect(res.meta.itemPaths).toBeUndefined()
  })

  // covers: T2
  it('a page slug under the wrong parents, segment before not a binder → 404 (case 10)', async () => {
    h.state.slug = 'topics-x/home'
    h.state.locale = 'en'
    // team → `home` (root page, prefix mismatch) → `topics-x` (base, translated): none
    h.state.queue = [[TEAM], [HOME], [], []]
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('a single wrong segment still 404s', async () => {
    h.state.slug = 'home'
    h.state.locale = 'en'
    h.state.queue = [[TEAM], [{ ...HOME, parentId: 'lib' }], [LIBRARY]]
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('collection without getBySlug: itemPaths are ids, no slugAddresses (cases 1, 12b)', async () => {
    script('real', binder('public'), 0)
    const res = await run()
    expect(res.meta.itemPaths).toEqual({ en: 'real', fr: 'real', es: 'real', it: 'real' })
    expect(res.meta).not.toHaveProperty('slugAddresses')
  })

  // covers: T2
  it('plain slug column, not opted in: the slug 404s, the id opens with id paths (case 12b)', async () => {
    script('summer-fair', binder('public', 'plainSlugs'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
    script('ev1', binder('public', 'plainSlugs'), 0)
    const res = await run()
    expect(res.meta.itemPaths).toEqual({ en: 'ev1', fr: 'ev1', es: 'ev1', it: 'ev1' })
    expect(res.meta).not.toHaveProperty('slugAddresses')
  })

  // covers: T2
  it('not checkable (members binder, unlisted collection): requested segment injected, no itemPaths', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    script('anything', binder('members', 'salesEvents'), 1)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('anything')
    expect(res.meta.itemPaths).toBeUndefined()
  })
})
