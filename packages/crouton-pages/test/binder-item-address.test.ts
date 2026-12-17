/**
 * #4424 — a binder item address may be the item's readable slug. findBinderItemByAddress
 * tries the slug in the page's language, then the default language, then the id, and
 * keeps every refusal findBinderItem has: a slug address never shows an item the id
 * address would refuse. findBinderItem (the public JSON endpoint's lookup) stays id-only.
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

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildBinderItemPath } from '../app/utils/page-path'
import {
  findBinderItem,
  findBinderItemByAddress,
  hasSlugAddresses,
  itemPathSegments
} from '../server/utils/binder-item'

const authSchema = { member: { id: 'id', userId: 'userId', organizationId: 'organizationId' } }

const tr = (fr: string, en: string) => ({ en: { slug: en }, fr: { slug: fr } })

// Rows per team: the queries are team-scoped
const ROWS: Record<string, any[]> = {
  t1: [
    { id: 'fw', slug: 'forest-walks', translations: tr('promenades-en-foret', 'forest-walks'), status: 'published', owner: 'alice' },
    { id: 'dr', slug: 'draft-one', translations: tr('brouillon', 'draft-one'), status: 'draft', owner: 'alice' },
    { id: 'bob', slug: 'bob-note', translations: tr('note-de-bob', 'bob-note'), owner: 'bob' }
  ],
  t2: [{ id: 'ot', slug: 'other-team', translations: tr('autre', 'other-team'), status: 'published', owner: 'alice' }]
}

/** The generated getBySlug's rules: en/fr only; the default language also matches the base column. */
function bySlugImpl(teamId: string, locale: string, slug: string) {
  if (!['en', 'fr'].includes(locale)) return null
  return (ROWS[teamId] || []).find(r =>
    r.translations?.[locale]?.slug === slug || (locale === 'en' && r.slug === slug)
  ) ?? null
}

function register(opts: { access?: Record<string, unknown>, slugs?: boolean } = {}) {
  const { access, slugs = true } = opts
  const getByIds = vi.fn(async (teamId: string, ids: string[]) => (ROWS[teamId] || []).filter(r => ids.includes(r.id)))
  const getBySlug = vi.fn(async (teamId: string, locale: string, slug: string) => bySlugImpl(teamId, locale, slug))
  ;(globalThis as any).__crouton_query_registry = {
    articles: {
      getAll: async () => async () => [],
      getByIds: async () => getByIds,
      ...(slugs ? { getBySlug: async () => getBySlug } : {}),
      ...(access ? { access: async () => access } : {})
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
  auth.getServerSession.mockReset().mockResolvedValue({ user: { id: 'alice' } })
  auth.can.mockReset().mockResolvedValue(false)
})

describe('findBinderItemByAddress — lookup order (cases 1, 2, 4, 5)', () => {
  // covers: T1
  it('current-language slug wins (case 2)', async () => {
    const { getBySlug } = register()
    await expect(call({ locale: 'fr', itemId: 'promenades-en-foret' })).resolves.toMatchObject({ id: 'fw' })
    expect(getBySlug).toHaveBeenCalledTimes(1)
    expect(getBySlug).toHaveBeenCalledWith('t1', 'fr', 'promenades-en-foret')
  })

  // covers: T1
  it('en slug opens the same item (case 2)', async () => {
    register()
    await expect(call({ locale: 'en', itemId: 'forest-walks' })).resolves.toMatchObject({ id: 'fw' })
  })

  // covers: T1
  it('language without its own slug → found by the default-language slug (case 4)', async () => {
    const { getBySlug } = register()
    await expect(call({ locale: 'es', itemId: 'forest-walks' })).resolves.toMatchObject({ id: 'fw' })
    expect(getBySlug).toHaveBeenNthCalledWith(1, 't1', 'es', 'forest-walks')
    expect(getBySlug).toHaveBeenNthCalledWith(2, 't1', 'en', 'forest-walks')
  })

  // covers: T1
  it('getBySlug is always called with 3 args — no ownerId', async () => {
    const { getBySlug } = register()
    await call({ locale: 'es', itemId: 'made-up' }).catch(() => {})
    expect(getBySlug.mock.calls.length).toBeGreaterThan(0)
    for (const args of getBySlug.mock.calls) expect(args).toHaveLength(3)
  })

  // covers: T1
  it('no slug match → the id still works', async () => {
    const { getByIds } = register()
    await expect(call({ itemId: 'fw' })).resolves.toMatchObject({ id: 'fw' })
    expect(getByIds).toHaveBeenCalledWith('t1', ['fw'])
  })

  // covers: T1
  it('made-up slug → 404 (case 5)', async () => {
    register()
    await expect(call({ itemId: 'made-up' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('collection without getBySlug → id only; a slug 404s (case 1)', async () => {
    register({ slugs: false })
    await expect(call({ itemId: 'fw' })).resolves.toMatchObject({ id: 'fw' })
    await expect(call({ itemId: 'forest-walks' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('findBinderItemByAddress — refusals hold for slugs (case 6)', () => {
  // covers: T1
  it('unpublished item by slug → 404', async () => {
    register()
    await expect(call({ itemId: 'draft-one' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it("public binder, list: 'own' → 404 before any query", async () => {
    const { getBySlug, getByIds } = register({ access: { list: 'own' } })
    await expect(call({ itemId: 'forest-walks' })).rejects.toMatchObject({ status: 404 })
    expect(getBySlug).not.toHaveBeenCalled()
    expect(getByIds).not.toHaveBeenCalled()
  })

  // covers: T1
  it("another team's slug → 404", async () => {
    register()
    await expect(call({ itemId: 'other-team' })).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('public collection outside the query list → 404', async () => {
    register()
    await expect(call({ collection: 'salesEvents' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('findBinderItemByAddress — members-only binder (case 7)', () => {
  // covers: T1
  it('own row by slug → returned', async () => {
    register({ access: { list: 'own' } })
    await expect(call({ isPublic: false, itemId: 'forest-walks' })).resolves.toMatchObject({ id: 'fw' })
    expect(auth.can).not.toHaveBeenCalled()
  })

  // covers: T1
  it("another member's row by slug → 404", async () => {
    register({ access: { list: 'own' } })
    await expect(call({ isPublic: false, itemId: 'bob-note' })).rejects.toMatchObject({ status: 404 })
    expect(auth.can).toHaveBeenCalledWith('t1', 'alice', 'collections:manage', {})
  })

  // covers: T1
  it("manager opens another member's row by slug", async () => {
    register({ access: { list: 'own' } })
    auth.can.mockResolvedValue(true)
    await expect(call({ isPublic: false, itemId: 'bob-note' })).resolves.toMatchObject({ id: 'bob' })
  })

  // covers: T1
  it('no session → 404 before any query', async () => {
    const { getBySlug } = register()
    auth.getServerSession.mockResolvedValue(null)
    await expect(call({ isPublic: false })).rejects.toMatchObject({ status: 404 })
    expect(getBySlug).not.toHaveBeenCalled()
  })

  // covers: T1
  it('collection outside the query list → null (not checkable)', async () => {
    register()
    await expect(call({ isPublic: false, collection: 'salesEvents' })).resolves.toBeNull()
  })
})

describe('findBinderItem stays id-only (case 11)', () => {
  // covers: T1
  it('a slug 404s even when the collection has getBySlug; the id works', async () => {
    const { getBySlug } = register()
    const base = { event: {}, database: db(true), authSchema, teamId: 't1', collection: 'articles', isPublic: true }
    await expect(findBinderItem({ ...base, itemId: 'forest-walks' })).rejects.toMatchObject({ status: 404 })
    await expect(findBinderItem({ ...base, itemId: 'fw' })).resolves.toMatchObject({ id: 'fw' })
    expect(getBySlug).not.toHaveBeenCalled()
  })
})

describe('hasSlugAddresses', () => {
  // covers: T1
  it('true only with a getBySlug entry', () => {
    register()
    expect(hasSlugAddresses('articles')).toBe(true)
    register({ slugs: false })
    expect(hasSlugAddresses('articles')).toBe(false)
    expect(hasSlugAddresses('salesEvents')).toBe(false)
  })
})

describe('itemPathSegments (cases 3-meta, 12b)', () => {
  const locales = ['en', 'fr', 'es', 'it']

  // covers: T1
  it('opted in: own slug, else the base slug, per language', () => {
    expect(itemPathSegments(ROWS.t1![0], locales, true)).toEqual({
      en: 'forest-walks', fr: 'promenades-en-foret', es: 'forest-walks', it: 'forest-walks'
    })
  })

  // covers: T1
  it('opted in: translations stored as a JSON string are parsed', () => {
    const row = { id: 'fw', slug: 'forest-walks', translations: JSON.stringify(tr('promenades-en-foret', 'forest-walks')) }
    expect(itemPathSegments(row, ['fr'], true)).toEqual({ fr: 'promenades-en-foret' })
  })

  // covers: T1
  it('opted in but no slug at all → the id', () => {
    expect(itemPathSegments({ id: 'x1', translations: null }, ['en', 'fr'], true)).toEqual({ en: 'x1', fr: 'x1' })
  })

  // covers: T1
  it('not opted in → the id even with a plain slug column (case 12b)', () => {
    expect(itemPathSegments({ id: 'ev1', slug: 'summer-fair' }, ['en', 'fr'], false)).toEqual({ en: 'ev1', fr: 'ev1' })
  })
})

// #5377 T6 — browser links and the server's itemPaths come from one rule, so the
// redirect can never bounce between them.
describe('browser links agree with itemPathSegments (#5377 T6)', () => {
  const locales = ['en', 'fr', 'es', 'it']
  const rows: Record<string, any>[] = [
    { id: 'fw', slug: 'forest-walks', translations: tr('promenades-en-foret', 'forest-walks') },
    { id: 'en1', slug: 'only-en', translations: { en: { slug: 'only-en' } } },
    { id: 'x1', translations: null },
    { id: 'js', slug: 'json-row', translations: JSON.stringify(tr('ligne-json', 'json-row')) },
    { id: 'ev1', slug: 'summer-fair' }
  ]

  for (const slugAddresses of [true, false]) {
    // covers: T6
    it(`same segment per row and language (slugAddresses: ${slugAddresses})`, () => {
      for (const row of rows) {
        const segments = itemPathSegments(row, locales, slugAddresses)
        for (const locale of locales) {
          expect(buildBinderItemPath('/b', row, { locale, slugAddresses })).toBe(`/b/${segments[locale]}`)
        }
      }
    })
  }

  // covers: T6
  it('the server imports the one rule and keeps no copy', () => {
    const source = readFileSync(resolve(__dirname, '../server/utils/binder-item.ts'), 'utf8')
    expect(source).toMatch(/import \{ binderItemSegment \} from '\.\.\/\.\.\/app\/utils\/page-path'/)
    expect(source).not.toContain('function slugSegment')
  })
})
