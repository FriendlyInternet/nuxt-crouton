/**
 * #4424 — the page route finds a binder item by its address: for an opted-in
 * collection (registry `getBySlug`), its slug in the current locale, then in the
 * default locale, then its id — with the same refusals as an id address. The shared
 * `findBinderItem` (public JSON item endpoint) stays id-only.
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

import { findBinderItem, findBinderItemByAddress, hasSlugAddresses, itemPathSegments } from '../server/utils/binder-item'

const authSchema = { member: { id: 'id', userId: 'userId', organizationId: 'organizationId' } }

const LOCALES = ['en', 'fr'] // the collection's own language list (es/it → getBySlug null)

// Rows per team: both lookups are team-scoped
const ROWS: Record<string, any[]> = {
  t1: [
    { id: 'fw', slug: 'forest-walks', translations: { en: { slug: 'forest-walks' }, fr: { slug: 'promenades-en-foret' } }, status: 'published', owner: 'alice' },
    { id: 'draft', slug: 'draft-post', translations: { en: { slug: 'draft-post' } }, status: 'draft', owner: 'alice' },
    { id: 'bobs', slug: 'bob-note', translations: { en: { slug: 'bob-note' } }, owner: 'bob' }
  ],
  t2: [{ id: 'other', slug: 'elsewhere', translations: { en: { slug: 'elsewhere' } }, status: 'published', owner: 'alice' }]
}

/** Mirrors the generated `getBy…Slug`: null outside the list; default locale also matches the base column. */
function fakeGetBySlug(teamId: string, locale: string, slug: string) {
  if (!LOCALES.includes(locale)) return null
  return (ROWS[teamId] || []).find(r =>
    r.translations?.[locale]?.slug === slug || (locale === 'en' && r.slug === slug)
  ) ?? null
}

function register(opts: { access?: Record<string, unknown>, bySlug?: boolean } = {}) {
  const getByIds = vi.fn(async (teamId: string, ids: string[]) => (ROWS[teamId] || []).filter(r => ids.includes(r.id)))
  const getBySlug = vi.fn(async (...args: any[]) => fakeGetBySlug(args[0], args[1], args[2]))
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => [],
      getByIds: async () => getByIds,
      ...(opts.bySlug === false ? {} : { getBySlug: async () => getBySlug }),
      ...(opts.access ? { access: async () => opts.access } : {})
    }
  }
  return { getByIds, getBySlug }
}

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

const call = (over: Partial<Parameters<typeof findBinderItemByAddress>[0]>) =>
  findBinderItemByAddress({
    event: {},
    database: db(true),
    authSchema,
    teamId: 't1',
    collection: 'articles',
    itemId: 'forest-walks',
    isPublic: true,
    locale: 'en',
    defaultLocale: 'en',
    ...over
  })

beforeEach(() => {
  delete (globalThis as any).__crouton_query_registry
  auth.getServerSession.mockReset()
  auth.can.mockReset()
  auth.getServerSession.mockResolvedValue({ user: { id: 'alice' } })
  auth.can.mockResolvedValue(false)
})

describe('findBinderItemByAddress — lookup order (cases 2, 4, 5)', () => {
  // covers: T1
  it('current-locale slug wins: fr/promenades-en-foret → the item', async () => {
    register()
    await expect(call({ locale: 'fr', itemId: 'promenades-en-foret' })).resolves.toMatchObject({ id: 'fw' })
  })

  // covers: T1
  it('en/forest-walks → the item', async () => {
    register()
    await expect(call({ itemId: 'forest-walks' })).resolves.toMatchObject({ id: 'fw' })
  })

  // covers: T1
  it('es/forest-walks → found via the default-locale slug', async () => {
    const { getBySlug } = register()
    await expect(call({ locale: 'es', itemId: 'forest-walks' })).resolves.toMatchObject({ id: 'fw' })
    expect(getBySlug).toHaveBeenCalledWith('t1', 'es', 'forest-walks')
    expect(getBySlug).toHaveBeenCalledWith('t1', 'en', 'forest-walks')
  })

  // covers: T1
  it('getBySlug is always called with three args (no ownerId)', async () => {
    const { getBySlug } = register()
    await call({ locale: 'fr', itemId: 'fw', isPublic: false })
    expect(getBySlug.mock.calls.length).toBeGreaterThan(0)
    for (const args of getBySlug.mock.calls) expect(args).toHaveLength(3)
  })

  // covers: T1
  it('the id still works when no slug matches', async () => {
    register()
    await expect(call({ itemId: 'fw' })).resolves.toMatchObject({ id: 'fw' })
  })

  // covers: T1
  it('a made-up slug → 404', async () => {
    register()
    await expect(call({ itemId: 'made-up' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('no getBySlug (not opted in, case 1): resolves by id only and 404s a slug', async () => {
    const { getByIds } = register({ bySlug: false })
    await expect(call({ itemId: 'fw' })).resolves.toMatchObject({ id: 'fw' })
    await expect(call({ itemId: 'forest-walks' })).rejects.toMatchObject({ status: 404 })
    expect(getByIds).toHaveBeenCalled()
  })
})

describe('findBinderItemByAddress — refusals hold for slugs (case 6)', () => {
  // covers: T1
  it('unpublished item by slug → 404', async () => {
    register()
    await expect(call({ itemId: 'draft-post' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it("public binder over list: 'own' → 404 before any query", async () => {
    const { getByIds, getBySlug } = register({ access: { list: 'own' } })
    await expect(call({ itemId: 'forest-walks' })).rejects.toMatchObject({ status: 404 })
    expect(getBySlug).not.toHaveBeenCalled()
    expect(getByIds).not.toHaveBeenCalled()
  })

  // covers: T1
  it("another team's slug → 404", async () => {
    register()
    await expect(call({ itemId: 'elsewhere' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('collection not in the query list, public → 404', async () => {
    register()
    await expect(call({ collection: 'salesEvents' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('findBinderItemByAddress — members-only binder (case 7)', () => {
  // covers: T1
  it('own row by slug → returned', async () => {
    register({ access: { list: 'own' } })
    await expect(call({ isPublic: false, itemId: 'forest-walks' })).resolves.toMatchObject({ id: 'fw' })
  })

  // covers: T1
  it("another member's row by slug → 404", async () => {
    register({ access: { list: 'own' } })
    await expect(call({ isPublic: false, itemId: 'bob-note' })).rejects.toMatchObject({ status: 404 })
    expect(auth.can).toHaveBeenCalledWith('t1', 'alice', 'collections:manage', {})
  })

  // covers: T1
  it("another member's row by slug with the manage permission → returned", async () => {
    register({ access: { list: 'own' } })
    auth.can.mockResolvedValue(true)
    await expect(call({ isPublic: false, itemId: 'bob-note' })).resolves.toMatchObject({ id: 'bobs' })
  })

  // covers: T1
  it('no session → 404 before any lookup', async () => {
    const { getBySlug } = register()
    auth.getServerSession.mockResolvedValue(null)
    await expect(call({ isPublic: false })).rejects.toMatchObject({ status: 404 })
    expect(getBySlug).not.toHaveBeenCalled()
  })
})

describe('findBinderItem stays id-only (case 11)', () => {
  // covers: T1
  it('a slug 404s even when the entry has getBySlug; the id still works', async () => {
    const { getBySlug } = register()
    const base = { event: {}, database: db(true), authSchema, teamId: 't1', collection: 'articles', isPublic: true }
    await expect(findBinderItem({ ...base, itemId: 'forest-walks' })).rejects.toMatchObject({ status: 404 })
    await expect(findBinderItem({ ...base, itemId: 'fw' })).resolves.toMatchObject({ id: 'fw' })
    expect(getBySlug).not.toHaveBeenCalled()
  })
})

describe('hasSlugAddresses / itemPathSegments (cases 3, 12b)', () => {
  // covers: T1
  it('hasSlugAddresses follows the registry getBySlug', () => {
    register()
    expect(hasSlugAddresses('articles')).toBe(true)
    register({ bySlug: false })
    expect(hasSlugAddresses('articles')).toBe(false)
    expect(hasSlugAddresses('salesEvents')).toBe(false)
  })

  // covers: T1
  it('opted in: fr slug, es → default slug, no slug at all → id', () => {
    const row = ROWS.t1![0]
    expect(itemPathSegments(row, ['en', 'fr', 'es', 'it'], true)).toEqual({
      en: 'forest-walks', fr: 'promenades-en-foret', es: 'forest-walks', it: 'forest-walks'
    })
    expect(itemPathSegments({ id: 'x1' }, ['en', 'fr'], true)).toEqual({ en: 'x1', fr: 'x1' })
  })

  // covers: T1
  it('parses translations stored as a JSON string', () => {
    const row = { id: 'fw', slug: 'forest-walks', translations: JSON.stringify({ fr: { slug: 'promenades-en-foret' } }) }
    expect(itemPathSegments(row, ['en', 'fr'], true)).toEqual({ en: 'forest-walks', fr: 'promenades-en-foret' })
  })

  // covers: T1
  it('not opted in: the id for every locale, even with a plain slug column (case 12b)', () => {
    const row = { id: 'ev1', slug: 'summer-fair', translations: { fr: { slug: 'fete' } } }
    expect(itemPathSegments(row, ['en', 'fr'], false)).toEqual({ en: 'ev1', fr: 'ev1' })
  })
})
