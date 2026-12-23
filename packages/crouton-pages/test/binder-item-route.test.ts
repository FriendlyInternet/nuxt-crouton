/**
 * #5296 — the page route for a binder item address (`/{binder}/{itemId}`) answers
 * 404 when the item doesn't exist for this visitor, AFTER the page's own 401/403.
 * Runs the real `[...slug].get.ts` handler with a scripted DB.
 * #4424 — readable item addresses: page-vs-item order, resolved id, meta.itemPaths.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  const state = { slug: 'articles/x', locale: 'en', queue: [] as any[][] }
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (_e: any, name: string) => ({ id: 'test1', slug: state.slug } as any)[name]
  g.getQuery = () => ({ locale: state.locale })
  const setResponseHeader = vi.fn()
  g.setResponseHeader = setResponseHeader
  g.useRuntimeConfig = () => ({ croutonI18n: { defaultLocale: 'en', supportedLocales: ['en', 'fr', 'es', 'it'] } })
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

function binder(visibility: string, collection = 'articles', extra: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    slug: 'articles',
    parentId: null,
    pageType: 'pages:collection-binder',
    status: 'published',
    visibility,
    config: JSON.stringify({ collection, ...extra })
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
  h.state.locale = 'en'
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

// ── #4424: readable item addresses on the page route ─────────────────────────

const ARTICLES = [
  { id: 'fw', slug: 'forest-walks', translations: { en: { slug: 'forest-walks' }, fr: { slug: 'promenades-en-foret' } }, status: 'published' },
  { id: 'hm', slug: 'home', translations: { en: { slug: 'home' }, fr: { slug: 'accueil-article' } }, status: 'published' }
]

function registerSlugArticles() {
  const find = (teamId: string, locale: string, slug: string) => teamId === 't1' && ['en', 'fr'].includes(locale)
    ? ARTICLES.find(r => (r.translations as any)[locale]?.slug === slug || (locale === 'en' && r.slug === slug)) ?? null
    : null
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => ARTICLES,
      getByIds: async () => async (teamId: string, ids: string[]) => teamId === 't1' ? ARTICLES.filter(i => ids.includes(i.id)) : [],
      getBySlug: async () => async (teamId: string, locale: string, slug: string) => find(teamId, locale, slug)
    }
  }
}

const homePage = (parentId: string | null = null) => ({
  id: 'home-page', slug: 'home', parentId, pageType: 'pages:regular', status: 'published', visibility: 'public', config: '{}'
})
const libraryPage = { id: 'lib', slug: 'library', parentId: null, pageType: 'pages:regular', status: 'published', visibility: 'public' }

describe('binder item page route — readable addresses (#4424)', () => {
  beforeEach(() => registerSlugArticles())

  // covers: T2
  it('item slug equal to a root page slug → the binder page with that item (case 10)', async () => {
    h.state.slug = 'library/articles/home'
    // team → page "home" by base slug (root, no ancestors) → binder by base slug → its parent "library"
    h.state.queue = [[TEAM], [homePage()], [{ ...binder('public'), parentId: 'lib' }], [libraryPage]]
    const res = await run()
    expect(res.data.pageType).toBe('pages:collection-binder')
    expect(res.data.config.binderItemId).toBe('hm')
    expect(res.meta.fullPath).toBe('library/articles')
  })

  // covers: T2
  it('a page whose ancestors match the whole address still wins (case 10)', async () => {
    h.state.slug = 'articles/home'
    // team → page "home" under the articles page → its parent
    h.state.queue = [[TEAM], [homePage('p1')], [binder('public')]]
    const res = await run()
    expect(res.data.id).toBe('home-page')
    expect(res.meta.fullPath).toBe('articles/home')
    expect(res.meta.itemPaths).toBeUndefined()
  })

  // covers: T2
  it('page slug under a segment that is not a binder → 404 (case 10)', async () => {
    h.state.slug = 'topics-x/home'
    // team → page "home" (root) → "topics-x" by base, then translated: none
    h.state.queue = [[TEAM], [homePage()], [], []]
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('one-segment address of a nested page under the wrong parents → 404 as before', async () => {
    h.state.slug = 'home'
    h.state.queue = [[TEAM], [homePage('p1')], [binder('public')]]
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('slug address injects the resolved id and sends itemPaths + slugAddresses (cases 1, 3, 7)', async () => {
    script('forest-walks', binder('public'), 0)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('fw')
    expect(res.meta.itemId).toBe('fw')
    expect(res.meta.itemPaths).toEqual({ en: 'forest-walks', fr: 'promenades-en-foret', es: 'forest-walks', it: 'forest-walks' })
    expect(res.meta.slugAddresses).toBe(true)
  })

  // covers: T2
  it('id address still opens the item, with the same itemPaths', async () => {
    script('fw', binder('public'), 0)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('fw')
    expect(res.meta.itemPaths.fr).toBe('promenades-en-foret')
  })

  // covers: T2
  it('made-up slug → 404 (case 5)', async () => {
    script('made-up', binder('public'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('collection without getBySlug → itemPaths are ids, no slugAddresses (cases 1, 12b)', async () => {
    ;(globalThis as any).__crouton_query_registry = {
      articles: {
        getAll: async () => async () => [],
        getByIds: async () => async (_t: string, ids: string[]) => ids.includes('ev1') ? [{ id: 'ev1', slug: 'summer-fair', status: 'published' }] : []
      }
    }
    script('ev1', binder('public'), 0)
    const res = await run()
    expect(res.meta.itemPaths).toEqual({ en: 'ev1', fr: 'ev1', es: 'ev1', it: 'ev1' })
    expect('slugAddresses' in res.meta).toBe(false)
    script('summer-fair', binder('public'), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T2
  it('not checkable (members binder, unlisted collection) → requested segment, no itemPaths', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    script('anything', binder('members', 'salesEvents'), 1)
    const res = await run()
    expect(res.data.config.binderItemId).toBe('anything')
    expect(res.meta.itemPaths).toBeUndefined()
    expect(res.meta.slugAddresses).toBeUndefined()
  })
})

// ── #5377: the binder page tells the list renderer to link by slug ──────────────

describe('binder page config.slugAddresses (#5377)', () => {
  // covers: T2
  it('opted-in binder list page → config.slugAddresses true (case 1)', async () => {
    registerSlugArticles()
    h.state.slug = 'articles'
    h.state.queue = [[TEAM], [binder('public')]]
    const res = await run()
    expect(res.data.pageType).toBe('pages:collection-binder')
    expect(res.data.config.slugAddresses).toBe(true)
    expect(res.data.config.collection).toBe('articles')
  })

  // covers: T2
  it('opted-in binder item route → config.slugAddresses true', async () => {
    registerSlugArticles()
    script('forest-walks', binder('public'), 0)
    const res = await run()
    expect(res.data.config.slugAddresses).toBe(true)
    expect(res.data.config.binderItemId).toBe('fw')
  })

  // covers: T2
  it('binder over a collection without getBySlug → no slugAddresses in config (case 12b)', async () => {
    h.state.slug = 'articles'
    h.state.queue = [[TEAM], [binder('public')]]
    const res = await run()
    const config = typeof res.data.config === 'string' ? JSON.parse(res.data.config) : res.data.config
    expect('slugAddresses' in config).toBe(false)
    script('real', binder('public'), 0)
    const item = await run()
    expect('slugAddresses' in item.data.config).toBe(false)
  })

  // covers: T2
  it('binder list page with no collection picked → still 200, no slugAddresses', async () => {
    registerSlugArticles()
    h.state.slug = 'articles'
    h.state.queue = [[TEAM], [{ ...binder('public'), config: '{}' }]]
    const res = await run()
    expect(res.data.id).toBe('p1')
    const config = typeof res.data.config === 'string' ? JSON.parse(res.data.config) : res.data.config
    expect(config?.slugAddresses).toBeUndefined()
  })
})

// ── #4425: the binder page carries its full address for the list's links ───────

describe('binder page config.binderPath (#4425)', () => {
  const nestedBinder = () => ({ ...binder('public'), parentId: 'lib' })

  // covers: T1
  it('nested binder list page → binderPath includes the parent', async () => {
    h.state.slug = 'library/articles'
    // team → binder by base slug (parent "library") → its parent
    h.state.queue = [[TEAM], [nestedBinder()], [libraryPage]]
    const res = await run()
    expect(res.data.config.binderPath).toBe('library/articles')
    expect(res.data.slug).toBe('articles')
  })

  // covers: T1
  it('nested binder item page → binderPath is the binder\'s address, not the item\'s', async () => {
    h.state.slug = 'library/articles/real'
    // team → "real" as a page (base, translated): none → binder by base slug → its parent
    h.state.queue = [[TEAM], [], [], [nestedBinder()], [libraryPage]]
    const res = await run()
    expect(res.data.config.binderItemId).toBe('real')
    expect(res.data.config.binderPath).toBe('library/articles')
  })

  // covers: T1
  it('parent segment comes out in the request\'s language', async () => {
    h.state.locale = 'fr'
    h.state.slug = 'bibliotheque/articles'
    h.state.queue = [[TEAM], [nestedBinder()], [{ ...libraryPage, translations: { fr: { slug: 'bibliotheque' } } }]]
    const res = await run()
    expect(res.data.config.binderPath).toBe('bibliotheque/articles')
  })

  // covers: T1
  it('top-level binder → binderPath is its own slug (list and item)', async () => {
    h.state.slug = 'articles'
    h.state.queue = [[TEAM], [binder('public')]]
    expect((await run()).data.config.binderPath).toBe('articles')
    script('real', binder('public'), 0)
    expect((await run()).data.config.binderPath).toBe('articles')
  })

  // covers: T1
  it('a page that is not a binder gets no binderPath', async () => {
    h.state.slug = 'home'
    h.state.queue = [[TEAM], [homePage()]]
    const res = await run()
    const config = typeof res.data.config === 'string' ? JSON.parse(res.data.config) : res.data.config
    expect(config?.binderPath).toBeUndefined()
  })
})

// ── #4426: a filtered binder opens only the items its filter shows ─────────────────

describe('filtered binder item route (#4426)', () => {
  const TOPIC_ARTICLES = [
    { id: 'fw', slug: 'forest-walks', topic: 'nature', status: 'published' },
    { id: 'cl', slug: 'city-lights', topic: 'cities', status: 'published' }
  ]
  const nature = { filter: { field: 'topic', value: 'nature' } }
  const cities = { filter: { field: 'topic', value: 'cities' } }

  beforeEach(() => {
    ;(globalThis as any).__crouton_query_registry = {
      articles: {
        getAll: async () => async () => TOPIC_ARTICLES,
        getByIds: async () => async (teamId: string, ids: string[]) => teamId === 't1' ? TOPIC_ARTICLES.filter(i => ids.includes(i.id)) : [],
        getBySlug: async () => async (teamId: string, _locale: string, slug: string) =>
          teamId === 't1' ? TOPIC_ARTICLES.find(r => r.slug === slug) ?? null : null
      }
    }
  })

  // covers: T5
  it('Nature binder + a city article → 404, by slug and by id', async () => {
    script('city-lights', binder('public', 'articles', nature), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
    script('cl', binder('public', 'articles', nature), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })

  // covers: T5
  it('Nature binder + a nature article → 200, by slug and by id', async () => {
    script('forest-walks', binder('public', 'articles', nature), 0)
    expect((await run()).data.config.binderItemId).toBe('fw')
    script('fw', binder('public', 'articles', nature), 0)
    expect((await run()).data.config.binderItemId).toBe('fw')
  })

  // covers: T9
  it('members-only Cities binder, signed-in member + a city article → 200', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    script('cl', binder('members', 'articles', cities), 2)
    expect((await run()).data.config.binderItemId).toBe('cl')
  })

  // covers: T1
  it('half-filled filter → 404 (a broken filter shows nothing)', async () => {
    script('fw', binder('public', 'articles', { filter: { field: 'topic' } }), 0)
    await expect(run()).rejects.toMatchObject({ status: 404 })
  })
})
