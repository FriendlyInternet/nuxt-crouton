/**
 * #5594 — an item on several binders gets ONE canonical address: the page route
 * sends `meta.mainPaths`, the full path of the item's main binder per language
 * (published, public, not noindex, filter shows the item, lowest `order`, ties
 * lowest id — `pickCollectionBinder`). No such binder → the opened page.
 *
 * Runs the real `[...slug].get.ts` handler against an in-memory DB that evaluates
 * the drizzle `where` tree (eq / and / or / the translated-slug sql) and records
 * every select's columns and condition, so the tests can see which queries ran.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  const tables = {
    organization: { __table: 'organization', id: 'id', slug: 'slug' },
    member: { __table: 'member', id: 'id', role: 'role', userId: 'userId', organizationId: 'organizationId' },
    pagesPages: {
      __table: 'pages',
      id: 'id', teamId: 'teamId', slug: 'slug', parentId: 'parentId', translations: 'translations',
      pageType: 'pageType', status: 'status', visibility: 'visibility', depth: 'depth',
      order: 'order', robots: 'robots', config: 'config'
    }
  }
  const state = {
    slug: '',
    locale: 'en',
    data: { organization: [] as any[], member: [] as any[], pages: [] as any[] },
    selects: [] as Array<{ table: string, columns: Record<string, string> | undefined, where: any }>
  }

  const parseJson = (v: any) => typeof v === 'string' ? JSON.parse(v) : v
  const ops: Record<string, (row: any, cond: any) => boolean> = {
    and: (row, cond) => cond.a.every((c: any) => matches(row, c)),
    or: (row, cond) => cond.a.some((c: any) => matches(row, c)),
    eq: (row, cond) => row[cond.a] === cond.b,
    // json_extract(translations, '$.' || locale || '.slug') = value
    sql: (row, cond) => parseJson(row.translations)?.[cond.vals[1]]?.slug === cond.vals[2]
  }
  function matches(row: any, cond: any): boolean {
    return !cond || ops[cond.op]!(row, cond)
  }

  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (_e: any, name: string) => ({ id: 'test1', slug: state.slug } as any)[name]
  g.getQuery = () => ({ locale: state.locale })
  g.setResponseHeader = vi.fn()
  g.useRuntimeConfig = () => ({ croutonI18n: { defaultLocale: 'en', supportedLocales: ['en', 'fr', 'es', 'it'] } })
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  g.useDB = () => ({
    select: (columns?: Record<string, string>) => {
      const record: any = { table: '', columns, where: undefined }
      state.selects.push(record)
      let limit = Infinity
      const run = () => {
        const rows = (state.data as any)[record.table] as any[]
        return rows
          .filter(r => matches(r, record.where))
          .slice(0, limit)
          .map(r => columns ? Object.fromEntries(Object.entries(columns).map(([k, col]) => [k, r[col]])) : { ...r })
      }
      const chain: any = {
        from: (t: any) => { record.table = t.__table; return chain },
        where: (c: any) => { record.where = c; return chain },
        limit: (n: number) => { limit = n; return chain },
        orderBy: () => chain,
        then: (res: any, rej: any) => Promise.resolve().then(run).then(res, rej)
      }
      return chain
    }
  })
  return { tables, state, getServerSession: vi.fn(), can: vi.fn(), validateScopedTokenFromEvent: vi.fn() }
})

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  or: (...a: any[]) => ({ op: 'or', a }),
  and: (...a: any[]) => ({ op: 'and', a }),
  sql: (_s: TemplateStringsArray, ...vals: any[]) => ({ op: 'sql', vals })
}))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: h.tables.organization,
  member: h.tables.member
}))
vi.mock('../collections/pages/server/database/schema', () => ({ pagesPages: h.tables.pagesPages }))
vi.mock('../server/lib/app-query-registry.js', () => ({ appQueryRegistry: () => null }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({ getServerSession: h.getServerSession }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({ can: h.can }))
vi.mock('@fyit/crouton-auth/server/utils/scoped-access', () => ({ validateScopedTokenFromEvent: h.validateScopedTokenFromEvent }))

import handler from '../server/api/teams/[id]/pages/[...slug].get'

const ARTICLES = [
  { id: 'fw', slug: 'forest-walks', topic: 'nature', translations: { en: { slug: 'forest-walks' }, fr: { slug: 'promenades-en-foret' } }, status: 'published' }
]

function page(id: string, slug: string, extra: Record<string, unknown> = {}) {
  return {
    id, teamId: 't1', slug, parentId: null, translations: null, pageType: 'pages:regular',
    status: 'published', visibility: 'public', depth: 0, order: 0, robots: null, config: null,
    content: '{"type":"doc","content":[]}',
    ...extra
  }
}

function binder(id: string, slug: string, order: number, extra: Record<string, unknown> = {}, config: Record<string, unknown> = {}) {
  return page(id, slug, {
    pageType: 'pages:collection-binder', parentId: 'lib', depth: 1, order,
    config: JSON.stringify({ collection: 'articles', ...config }),
    ...extra
  })
}

const library = (extra: Record<string, unknown> = {}) => page('lib', 'library', extra)

function setPages(...pages: any[]) {
  h.state.data.pages = pages
}

/** The selects that read the public binders (the new query, #5594). */
function binderQueries() {
  const isBinderEq = (e: { a: string, b: unknown }) => e.a === 'pageType' && e.b === 'pages:collection-binder'
  return h.state.selects.filter(s => s.table === 'pages' && eqsOf(s.where).some(isBinderEq))
}

/** Every `eq` in a condition tree (and/or nest them in `a`). */
function eqsOf(c: any): Array<{ a: string, b: unknown }> {
  const out: Array<{ a: string, b: unknown }> = []
  JSON.stringify(c ?? null, (_key, v) => {
    if (v && v.op === 'eq') out.push({ a: v.a, b: v.b })
    return v
  })
  return out
}

async function open(path: string, locale = 'en') {
  h.state.slug = path
  h.state.locale = locale
  h.state.selects = []
  return (handler as any)({})
}

const ARTICLES_PATHS = { en: 'library/articles', fr: 'library/articles', es: 'library/articles', it: 'library/articles' }

beforeEach(() => {
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => ARTICLES,
      getByIds: async () => async (teamId: string, ids: string[]) => teamId === 't1' ? ARTICLES.filter(i => ids.includes(i.id)) : [],
      getBySlug: async () => async (teamId: string, locale: string, slug: string) => teamId === 't1'
        ? ARTICLES.find(r => (r.translations as any)[locale]?.slug === slug) ?? null
        : null
    }
  }
  h.state.data.organization = [{ id: 't1', slug: 'test1' }]
  h.state.data.member = []
  h.getServerSession.mockReset().mockResolvedValue(null)
  h.can.mockReset().mockResolvedValue(false)
  h.validateScopedTokenFromEvent.mockReset().mockResolvedValue(null)
})

describe('page route meta.mainPaths — an item on several binders (#5594)', () => {
  // covers: T1
  it('item on Articles (order 0) and Nature (order 1): both addresses → Articles in every language', async () => {
    setPages(library(), binder('articles', 'articles', 0), binder('nature', 'nature', 1))
    const viaNature = await open('library/nature/forest-walks')
    expect(viaNature.meta.fullPath).toBe('library/nature')
    expect(viaNature.meta.mainPaths).toEqual(ARTICLES_PATHS)
    const viaArticles = await open('library/articles/forest-walks')
    expect(viaArticles.meta.mainPaths).toEqual(ARTICLES_PATHS)
    // the page itself stays the opened binder
    expect(viaNature.data.id).toBe('nature')
  })

  // covers: T1
  it('same from the French address (translated item slug)', async () => {
    setPages(library(), binder('articles', 'articles', 0), binder('nature', 'nature', 1))
    const res = await open('library/nature/promenades-en-foret', 'fr')
    expect(res.meta.mainPaths).toEqual(ARTICLES_PATHS)
  })

  // covers: T2
  it('a members-only binder with a lower order is not chosen, even for a signed-in member', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    h.state.data.member = [{ id: 'm1', role: 'member', userId: 'alice', organizationId: 't1' }]
    setPages(library(), binder('articles', 'articles', 0, { visibility: 'members' }), binder('nature', 'nature', 1))
    const res = await open('library/nature/forest-walks')
    expect(res.meta.mainPaths).toEqual({ en: 'library/nature', fr: 'library/nature', es: 'library/nature', it: 'library/nature' })
    const [query] = binderQueries()
    expect(query).toBeDefined()
    expect(eqsOf(query!.where)).toEqual(expect.arrayContaining([
      { a: 'status', b: 'published' },
      { a: 'visibility', b: 'public' },
      { a: 'teamId', b: 't1' }
    ]))
    // the binder query reads no page content
    expect(Object.keys(query!.columns ?? {})).not.toContain('content')
    expect(query!.columns).toBeDefined()
  })

  // covers: T3
  it('item only Nature\'s filter shows → Nature\'s path', async () => {
    setPages(
      library(),
      binder('articles', 'articles', 0, {}, { filter: { field: 'topic', value: 'city' } }),
      binder('nature', 'nature', 1, {}, { filter: { field: 'topic', value: 'nature' } })
    )
    const res = await open('library/nature/forest-walks')
    expect(res.meta.mainPaths.en).toBe('library/nature')
  })

  // covers: T4
  it('main binder under a parent with a translated slug → each language uses the parent\'s own slug', async () => {
    setPages(
      library({ translations: JSON.stringify({ fr: { slug: 'bibliotheque' } }) }),
      binder('articles', 'articles', 0, { translations: JSON.stringify({ es: { slug: 'articulos' } }) }),
      binder('nature', 'nature', 1)
    )
    const res = await open('library/nature/forest-walks')
    expect(res.meta.mainPaths).toEqual({
      en: 'library/articles',
      fr: 'bibliotheque/articles',
      es: 'library/articulos',
      it: 'library/articles'
    })
  })

  // covers: T6
  it('a regular page gets no mainPaths and issues no binder query', async () => {
    setPages(library(), binder('articles', 'articles', 0))
    const res = await open('library')
    expect(res.data.id).toBe('lib')
    expect('mainPaths' in res.meta).toBe(false)
    expect(binderQueries()).toEqual([])
  })

  // covers: T7
  it('lowest-order binder is noindex → the next one; all noindex → the opened page', async () => {
    setPages(library(), binder('articles', 'articles', 0, { robots: 'noindex' }), binder('nature', 'nature', 1))
    const next = await open('library/articles/forest-walks')
    expect(next.meta.mainPaths.en).toBe('library/nature')

    setPages(library(), binder('articles', 'articles', 0, { robots: 'noindex' }), binder('nature', 'nature', 1, { robots: 'noindex' }))
    const none = await open('library/nature/forest-walks')
    expect(none.meta.mainPaths).toEqual({ en: 'library/nature', fr: 'library/nature', es: 'library/nature', it: 'library/nature' })
  })

  // covers: T8
  it('main binder\'s parent is draft / members-only → its slug is still in the path', async () => {
    setPages(
      library(),
      page('arch', 'archive', { status: 'draft', visibility: 'members' }),
      binder('articles', 'articles', 0, { parentId: 'arch' }),
      binder('nature', 'nature', 1)
    )
    const res = await open('library/nature/forest-walks')
    expect(res.meta.mainPaths.en).toBe('archive/articles')
    expect(res.meta.mainPaths.fr).toBe('archive/articles')
  })

  // covers: T9
  it('main binder is the homepage (root, lowest order) → its own slug, never empty', async () => {
    setPages(library(), binder('articles', 'articles', 0, { parentId: null, depth: 0 }), binder('nature', 'nature', 1))
    const res = await open('library/nature/forest-walks')
    expect(res.meta.mainPaths).toEqual({ en: 'articles', fr: 'articles', es: 'articles', it: 'articles' })
  })

  // covers: T10
  it('item opened on a members-only binder (member signed in) → no mainPaths, no binder query', async () => {
    h.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
    h.state.data.member = [{ id: 'm1', role: 'member', userId: 'alice', organizationId: 't1' }]
    setPages(library(), binder('articles', 'articles', 0), binder('nature', 'nature', 1, { visibility: 'members' }))
    const res = await open('library/nature/forest-walks')
    expect(res.data.config.binderItemId).toBe('fw')
    expect('mainPaths' in res.meta).toBe(false)
    expect(binderQueries()).toEqual([])
  })
})
