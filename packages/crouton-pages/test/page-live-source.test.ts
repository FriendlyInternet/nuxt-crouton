/**
 * #3982 T10 — the MCP pages tools' page source: team-scoped reads (Rule A) and
 * no write path (Rule B).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  rows: [] as any[],
  wheres: [] as any[],
  writes: vi.fn(),
  created: [] as any[],
  reorders: [] as any[],
  updates: [] as any[],
  moves: [] as any[]
}))

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...a: any[]) => ({ op: 'and', a })
}))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: {
    id: 'id', teamId: 'teamId', pageType: 'pageType', status: 'status', parentId: 'parentId',
    title: 'title', slug: 'slug', translations: 'translations', path: 'path', depth: 'depth',
    order: 'order', createdAt: 'createdAt', config: 'config'
  }
}))
// The collection's own insert (#4193): captured, so a test sees exactly what is written
vi.mock('../collections/pages/server/database/queries', () => ({
  createPagesPage: async (data: any) => { h.created.push(data); h.rows.push(data); return data },
  // #4613: the collection's own reorder, captured with its arguments (it writes only `order`)
  reorderSiblingsPagesPages: async (...args: any[]) => { h.reorders.push(args); return [] },
  // #4194: the collection's own update / move, captured with their arguments
  updatePagesPage: async (...args: any[]) => { h.updates.push(args); return {} },
  updatePositionPagesPage: async (...args: any[]) => { h.moves.push(args); return {} }
}))

import { createPageForMcp, getStoredPageContentForMcp, listTeamPagesForMcp, movePageForMcp, setHomePageForMcp, updatePageSettingsForMcp } from '../server/utils/page-live-source'

/** Fake drizzle that filters the rows by the where clause, so a wrong scope shows up as a leak. */
function matches(row: any, cond: any): boolean {
  if (!cond) return true
  if (cond.op === 'and') return cond.a.every((c: any) => matches(row, c))
  if (cond.op === 'eq') return row[cond.a] === cond.b
  return false
}

function installDb() {
  ;(globalThis as any).useDB = () => ({
    select: () => {
      let cond: any
      let limit = Infinity
      const chain: any = {
        from: () => chain,
        where: (c: any) => { cond = c; h.wheres.push(c); return chain },
        limit: (n: number) => { limit = n; return chain },
        then: (res: any, rej: any) => Promise.resolve(h.rows.filter(r => matches(r, cond)).slice(0, limit)).then(res, rej)
      }
      return chain
    },
    update: () => { h.writes('update'); throw new Error('no writes') },
    insert: () => { h.writes('insert'); throw new Error('no writes') },
    delete: () => { h.writes('delete'); throw new Error('no writes') }
  })
}

const contains = (cond: any, wanted: any): boolean =>
  JSON.stringify(cond) === JSON.stringify(wanted)
  || (cond?.op === 'and' && cond.a.some((c: any) => contains(c, wanted)))

// covers: T10
describe('page-live-source (#3982)', () => {
  beforeEach(() => {
    h.wheres = []
    h.writes.mockClear()
    h.rows = [
      { id: 'pA', teamId: 'team_A', pageType: 'pages:regular', status: 'draft', parentId: null, title: 'Home', slug: 'home',
        translations: { fr: { title: 'Accueil', slug: 'accueil', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }) } } },
      { id: 'pB', teamId: 'team_B', pageType: 'pages:regular', status: 'draft', parentId: null, title: 'Secret', slug: 'secret',
        translations: { fr: { title: 'Secret', slug: 'secret', content: '{"type":"doc","content":[]}' } } }
    ]
    installDb()
  })

  it('getStoredPageContentForMcp: another team\'s page reads as null, scoped by teamId', async () => {
    expect(await getStoredPageContentForMcp('team_A', 'pB', 'fr')).toBeNull()
    expect(contains(h.wheres[0], { op: 'eq', a: 'teamId', b: 'team_A' })).toBe(true)
    expect(contains(h.wheres[0], { op: 'eq', a: 'id', b: 'pB' })).toBe(true)
  })

  it('getStoredPageContentForMcp: own page returns the parsed locale content', async () => {
    expect(await getStoredPageContentForMcp('team_A', 'pA', 'fr')).toEqual({
      id: 'pA', locale: 'fr', content: { type: 'doc', content: [{ type: 'paragraph' }] }
    })
    expect(await getStoredPageContentForMcp('team_A', 'pA', 'nl')).toEqual({ id: 'pA', locale: 'nl', content: null })
  })

  it('getStoredPageContentForMcp: stored HTML / plain text are marked unreadable with their text (#5697 T2)', async () => {
    h.rows[0].translations.en = { content: '<p>Old</p>' }
    h.rows[0].translations.de = { content: 'Just words' }
    expect(await getStoredPageContentForMcp('team_A', 'pA', 'en')).toEqual({
      id: 'pA', locale: 'en', content: null, unreadable: true, text: '<p>Old</p>'
    })
    expect(await getStoredPageContentForMcp('team_A', 'pA', 'de')).toEqual({
      id: 'pA', locale: 'de', content: null, unreadable: true, text: 'Just words'
    })
    // A JSON doc and no text: exactly today's object, no extra keys
    const docRead = await getStoredPageContentForMcp('team_A', 'pA', 'fr')
    expect(Object.keys(docRead!).sort()).toEqual(['content', 'id', 'locale'])
    const none = await getStoredPageContentForMcp('team_A', 'pA', 'nl')
    expect(Object.keys(none!).sort()).toEqual(['content', 'id', 'locale'])
  })

  it('listTeamPagesForMcp filters by teamId and lists title/slug per locale', async () => {
    const pages = await listTeamPagesForMcp('team_A')
    expect(h.wheres[0]).toEqual({ op: 'eq', a: 'teamId', b: 'team_A' })
    expect(pages).toEqual([
      { id: 'pA', pageType: 'pages:regular', status: 'draft', parentId: null, translations: { fr: { title: 'Accueil', slug: 'accueil' } } }
    ])
  })

  it('never writes (no update / insert / delete)', async () => {
    await listTeamPagesForMcp('team_A')
    await getStoredPageContentForMcp('team_A', 'pA', 'fr')
    await getStoredPageContentForMcp('team_A', 'pB', 'fr')
    expect(h.writes).not.toHaveBeenCalled()
    expect(h.created).toEqual([])
  })
})

describe('createPageForMcp (#4193)', () => {
  beforeEach(() => {
    h.wheres = []
    h.writes.mockClear()
    h.created = []
    h.rows = [
      { id: 'pA', teamId: 'team_A', path: '/pA/', depth: 0, title: 'Home', slug: 'home', translations: {} },
      { id: 'pA2', teamId: 'team_A', path: '/pA/pA2/', depth: 1, title: 'Sub', slug: 'sub', translations: {} },
      { id: 'pB', teamId: 'team_B', path: '/pB/', depth: 0, title: 'Secret', slug: 'secret', translations: {} }
    ]
    installDb()
  })

  // covers: T1
  it('inserts one draft row at the top level and returns its id', async () => {
    const out = await createPageForMcp('team_A', 'user_1', { locale: 'en', title: 'About', slug: 'about' })
    expect(out.error).toBeNull()
    expect(h.created).toHaveLength(1)
    const row = h.created[0]
    expect(out.data).toEqual({ pageId: row.id })
    expect(row).toMatchObject({
      teamId: 'team_A', status: 'draft', publishedAt: null, visibility: 'public', pageType: 'pages:regular',
      title: 'About', slug: 'about', parentId: null, path: `/${row.id}/`, depth: 0,
      owner: 'user_1', createdBy: 'user_1', updatedBy: 'user_1'
    })
    expect(row.translations.en).toMatchObject({ title: 'About', slug: 'about' })
    // Through the collection's insert only, never a raw useDB write
    expect(h.writes).not.toHaveBeenCalled()
  })

  // covers: T2
  it('stores the blocks as a TipTap doc in the locale and the base content', async () => {
    const blocks = [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
    await createPageForMcp('team_A', 'user_1', { locale: 'en', title: 'About', slug: 'about', blocks })
    const row = h.created[0]
    expect(JSON.parse(row.translations.en.content)).toEqual({ type: 'doc', content: blocks })
    expect(JSON.parse(row.content)).toEqual({ type: 'doc', content: blocks })
    // The read side then returns exactly that doc
    expect(await getStoredPageContentForMcp('team_A', row.id, 'en')).toEqual({
      id: row.id, locale: 'en', content: { type: 'doc', content: blocks }
    })
  })

  // covers: T3
  it('under a parent of the team: path = parent path + id + /, depth = parent + 1', async () => {
    await createPageForMcp('team_A', 'user_1', { locale: 'en', title: 'Deep', slug: 'deep', parentId: 'pA2' })
    const row = h.created[0]
    expect(row).toMatchObject({ parentId: 'pA2', path: `/pA/pA2/${row.id}/`, depth: 2 })
  })

  // covers: T3
  it('an unknown or other-team parentId refuses with parent_not_found and writes nothing', async () => {
    expect(await createPageForMcp('team_A', 'user_1', { locale: 'en', title: 'X', slug: 'x', parentId: 'pB' }))
      .toEqual({ data: null, error: 'parent_not_found' })
    expect(await createPageForMcp('team_A', 'user_1', { locale: 'en', title: 'X', slug: 'x', parentId: 'nope' }))
      .toEqual({ data: null, error: 'parent_not_found' })
    expect(h.created).toEqual([])
  })

  // covers: T4
  it('a slug already used in the team refuses with slug_taken and writes nothing', async () => {
    expect(await createPageForMcp('team_A', 'user_1', { locale: 'en', title: 'Home 2', slug: 'home' }))
      .toEqual({ data: null, error: 'slug_taken' })
    expect(h.created).toEqual([])
    // The same slug in ANOTHER team is free
    expect((await createPageForMcp('team_B', 'user_1', { locale: 'en', title: 'Home', slug: 'home' })).error).toBeNull()
  })

  // covers: T9
  it('stores every given setting and stays a draft even if status/publishedAt are smuggled in', async () => {
    await createPageForMcp('team_A', 'user_1', {
      locale: 'en', title: 'Members', slug: 'members',
      visibility: 'members', seoTitle: 'SEO t', seoDescription: 'SEO d', robots: 'noindex',
      showInNavigation: true, config: { hideNav: true },
      ...({ status: 'published', publishedAt: new Date() } as any)
    })
    const row = h.created[0]
    expect(row).toMatchObject({
      visibility: 'members', seoTitle: 'SEO t', seoDescription: 'SEO d', robots: 'noindex',
      showInNavigation: true, config: { hideNav: true }, status: 'draft', publishedAt: null
    })
    expect(row.translations.en).toMatchObject({ seoTitle: 'SEO t', seoDescription: 'SEO d' })
  })
})

// #4613 T6 — the home page is the published top-level page with the lowest order
describe('setHomePageForMcp (#4613)', () => {
  beforeEach(() => {
    h.wheres = []
    h.reorders = []
    h.writes.mockClear()
    h.rows = [
      { id: 'h1', teamId: 'team_A', depth: 0, order: 0, status: 'published', createdAt: new Date('2026-01-01') },
      { id: 'h2', teamId: 'team_A', depth: 0, order: 0, status: 'published', createdAt: new Date('2026-01-02') },
      { id: 'h3', teamId: 'team_A', depth: 0, order: 3, status: 'draft', createdAt: new Date('2026-01-03') },
      { id: 'h4', teamId: 'team_A', depth: 1, order: 0, status: 'published', createdAt: new Date('2026-01-04') },
      { id: 'hB', teamId: 'team_B', depth: 0, order: 0, status: 'published', createdAt: new Date('2026-01-01') }
    ]
    installDb()
  })

  // covers: T6
  it('gives the page order 0 and the other top-level pages 1..n in their old order, via the collection reorder with seesAll', async () => {
    expect(await setHomePageForMcp('team_A', 'h3')).toEqual({ data: { pageId: 'h3', status: 'draft', previousOrder: 3, wasHome: false }, error: null })
    expect(h.reorders).toEqual([['team_A', [{ id: 'h3', order: 0 }, { id: 'h1', order: 1 }, { id: 'h2', order: 2 }], undefined, { seesAll: true }]])
    expect(contains(h.wheres[0], { op: 'eq', a: 'teamId', b: 'team_A' })).toBe(true)
    // Only `order` is written: no raw update/insert, and no update carries a status
    expect(h.writes).not.toHaveBeenCalled()
    expect(JSON.stringify(h.reorders)).not.toContain('status')
  })

  // covers: T6
  it('a nested page → not_root; another team\'s or an unknown page → page_not_found; nothing written', async () => {
    expect(await setHomePageForMcp('team_A', 'h4')).toEqual({ data: null, error: 'not_root' })
    expect(await setHomePageForMcp('team_A', 'hB')).toEqual({ data: null, error: 'page_not_found' })
    expect(await setHomePageForMcp('team_A', 'nope')).toEqual({ data: null, error: 'page_not_found' })
    expect(h.reorders).toEqual([])
    expect(h.writes).not.toHaveBeenCalled()
  })

  // covers: T5 (#4843)
  it('a page alone at order 0 already was home: wasHome true', async () => {
    h.rows = h.rows.map(r => (r.id === 'h2' ? { ...r, order: 1 } : r))
    expect(await setHomePageForMcp('team_A', 'h1')).toEqual({ data: { pageId: 'h1', status: 'published', previousOrder: 0, wasHome: true }, error: null })
  })

  // covers: T5 (#4843)
  it('a tie at order 0 is not home yet: wasHome false', async () => {
    expect(await setHomePageForMcp('team_A', 'h1')).toEqual({ data: { pageId: 'h1', status: 'published', previousOrder: 0, wasHome: false }, error: null })
  })
})

// #4194 T2 — settings and per-locale title / slug / SEO, through the collection's update
describe('updatePageSettingsForMcp (#4194)', () => {
  const content = '{"type":"doc","content":[{"type":"paragraph"}]}'
  beforeEach(() => {
    h.wheres = []
    h.updates = []
    h.writes.mockClear()
    h.rows = [
      { id: 'p1', teamId: 'team_A', status: 'published', parentId: null, title: 'About', slug: 'about', visibility: 'public', config: { requiredScope: 'crew' },
        translations: { en: { title: 'About', slug: 'about', content }, nl: { title: 'Over', slug: 'over', content } } },
      { id: 'p2', teamId: 'team_A', status: 'draft', parentId: null, title: 'Contact', slug: 'contact', config: {},
        translations: { en: { title: 'Contact', slug: 'contact' }, nl: { title: 'Contact', slug: 'contact-nl' } } },
      { id: 'p3', teamId: 'team_A', status: 'draft', parentId: 'p2', title: 'Deep', slug: 'deep', config: {},
        translations: { en: { title: 'Deep', slug: 'deep' }, nl: { title: 'Diep', slug: 'diep' } } },
      { id: 'pB', teamId: 'team_B', status: 'draft', parentId: null, title: 'Secret', slug: 'secret', config: {}, translations: {} }
    ]
    installDb()
  })

  // covers: T2 (U1)
  it('stores the settings via the collection update with seesAll, merges config, and never writes status/publishedAt/content', async () => {
    const out = await updatePageSettingsForMcp('team_A', 'user_1', 'p1', {
      visibility: 'members', seoTitle: 'SEO', robots: 'noindex', config: { hideNav: true },
      ...({ status: 'draft', publishedAt: null, content: 'x', parentId: 'p2', path: '/x/', depth: 3, order: 9 } as any)
    })
    expect(out).toEqual({
      data: {
        pageId: 'p1',
        status: 'published',
        before: { visibility: 'public', seoTitle: null, robots: null, config: { requiredScope: 'crew' }, 'translations.en': {} },
        after: { visibility: 'members', seoTitle: 'SEO', robots: 'noindex', config: { requiredScope: 'crew', hideNav: true }, 'translations.en': { seoTitle: 'SEO' } }
      },
      error: null
    })
    expect(h.updates).toHaveLength(1)
    const [id, team, user, updates, options] = h.updates[0]
    expect([id, team, user, options]).toEqual(['p1', 'team_A', 'user_1', { seesAll: true }])
    expect(updates).toMatchObject({ visibility: 'members', seoTitle: 'SEO', robots: 'noindex', config: { requiredScope: 'crew', hideNav: true } })
    for (const key of ['status', 'publishedAt', 'content', 'parentId', 'path', 'depth', 'order']) expect(updates, key).not.toHaveProperty(key)
    // The top-level SEO title lands in the primary locale too, keeping its content
    expect(updates.translations.en).toEqual({ title: 'About', slug: 'about', content, seoTitle: 'SEO' })
    expect(contains(h.wheres[0], { op: 'eq', a: 'teamId', b: 'team_A' })).toBe(true)
    expect(h.writes).not.toHaveBeenCalled()
  })

  // covers: T2 (U2)
  it('a per-locale title/slug merges into that locale keeping content; flat title/slug follow only the primary locale', async () => {
    await updatePageSettingsForMcp('team_A', 'user_1', 'p1', { translations: { nl: { title: 'Over ons', slug: 'over-ons' } } })
    let updates = h.updates[0][3]
    expect(updates.translations).toEqual({
      en: { title: 'About', slug: 'about', content },
      nl: { title: 'Over ons', slug: 'over-ons', content }
    })
    expect(updates).not.toHaveProperty('title')
    expect(updates).not.toHaveProperty('slug')

    await updatePageSettingsForMcp('team_A', 'user_1', 'p1', { translations: { en: { title: 'About us', slug: 'about-us' } } })
    updates = h.updates[1][3]
    expect(updates).toMatchObject({ title: 'About us', slug: 'about-us' })
    expect(updates.translations.en).toEqual({ title: 'About us', slug: 'about-us', content })
  })

  // covers: T5 (#4843)
  it('returns the old → new value of each written setting and only the given locale fields (never content)', async () => {
    const out = await updatePageSettingsForMcp('team_A', 'user_1', 'p1', { visibility: 'members', translations: { nl: { title: 'Over ons' } } })
    expect(out.data).toMatchObject({
      before: { visibility: 'public', 'translations.nl': { title: 'Over' } },
      after: { visibility: 'members', 'translations.nl': { title: 'Over ons' } }
    })
    expect(Object.keys(out.data!.before).sort()).toEqual(['translations.nl', 'visibility'])
    expect(JSON.stringify([out.data!.before, out.data!.after])).not.toContain('content')
  })

  // covers: T2 (U4)
  it('a sibling\'s locale slug or another page\'s flat slug → slug_taken, nothing written', async () => {
    expect(await updatePageSettingsForMcp('team_A', 'user_1', 'p1', { translations: { nl: { slug: 'contact-nl' } } }))
      .toEqual({ data: null, error: 'slug_taken', slug: { locale: 'nl', slug: 'contact-nl' } })
    expect(await updatePageSettingsForMcp('team_A', 'user_1', 'p1', { translations: { en: { slug: 'deep' } } }))
      .toMatchObject({ data: null, error: 'slug_taken' })
    expect(h.updates).toEqual([])
    // A locale slug used under ANOTHER parent is free (non-primary locale, no flat column)
    expect((await updatePageSettingsForMcp('team_A', 'user_1', 'p1', { translations: { nl: { slug: 'diep' } } })).error).toBeNull()
  })

  // covers: T2 (U7)
  it('another team\'s or an unknown page → page_not_found, nothing written', async () => {
    expect(await updatePageSettingsForMcp('team_A', 'user_1', 'pB', { visibility: 'members' })).toEqual({ data: null, error: 'page_not_found' })
    expect(await updatePageSettingsForMcp('team_A', 'user_1', 'nope', { visibility: 'members' })).toEqual({ data: null, error: 'page_not_found' })
    expect(h.updates).toEqual([])
  })
})

// #4194 T2 — move: the collection's move (subtree paths) then the new siblings renumbered
describe('movePageForMcp (#4194)', () => {
  beforeEach(() => {
    h.wheres = []
    h.moves = []
    h.reorders = []
    h.writes.mockClear()
    h.rows = [
      { id: 'a', teamId: 'team_A', parentId: null, path: '/a/', depth: 0, order: 0, createdAt: new Date('2026-01-01') },
      { id: 'b', teamId: 'team_A', parentId: null, path: '/b/', depth: 0, order: 1, createdAt: new Date('2026-01-02') },
      { id: 'b1', teamId: 'team_A', parentId: 'b', path: '/b/b1/', depth: 1, order: 0, createdAt: new Date('2026-01-03') },
      { id: 'b2', teamId: 'team_A', parentId: 'b', path: '/b/b2/', depth: 1, order: 1, createdAt: new Date('2026-01-04') },
      { id: 'a1', teamId: 'team_A', parentId: 'a', path: '/a/a1/', depth: 1, order: 0, createdAt: new Date('2026-01-05') },
      { id: 'z', teamId: 'team_B', parentId: null, path: '/z/', depth: 0, order: 0, createdAt: new Date('2026-01-01') }
    ]
    installDb()
  })

  // covers: T2 (U5)
  it('moves under another page via the collection move with seesAll, then renumbers the new siblings with the page at order', async () => {
    expect(await movePageForMcp('team_A', 'user_1', 'a', 'b', 1)).toEqual({ data: { pageId: 'a', parentId: 'b', order: 1, previousParentId: null, previousOrder: 0 }, error: null })
    expect(h.moves).toEqual([['team_A', 'a', 'b', 1, 'user_1', { seesAll: true }]])
    expect(h.reorders).toEqual([['team_A', [{ id: 'b1', order: 0 }, { id: 'a', order: 1 }, { id: 'b2', order: 2 }], undefined, { seesAll: true }]])
    expect(contains(h.wheres[0], { op: 'eq', a: 'teamId', b: 'team_A' })).toBe(true)
    expect(JSON.stringify([h.moves, h.reorders])).not.toContain('status')
  })

  // covers: T2 (U5)
  it('to the top level (parentId null) with a too-large order lands last', async () => {
    expect(await movePageForMcp('team_A', 'user_1', 'b1', null, 99)).toEqual({ data: { pageId: 'b1', parentId: null, order: 2, previousParentId: 'b', previousOrder: 0 }, error: null })
    expect(h.moves).toEqual([['team_A', 'b1', null, 2, 'user_1', { seesAll: true }]])
    expect(h.reorders[0][1]).toEqual([{ id: 'a', order: 0 }, { id: 'b', order: 1 }, { id: 'b1', order: 2 }])
  })

  // covers: T2 (U6)
  it('under itself or one of its subpages → into_own_subpage, nothing written', async () => {
    expect(await movePageForMcp('team_A', 'user_1', 'b', 'b', 0)).toEqual({ data: null, error: 'into_own_subpage' })
    expect(await movePageForMcp('team_A', 'user_1', 'b', 'b2', 0)).toEqual({ data: null, error: 'into_own_subpage' })
    expect(h.moves).toEqual([])
    expect(h.reorders).toEqual([])
  })

  // covers: T2 (U7)
  it('another team\'s page → page_not_found; another team\'s or unknown parent → parent_not_found; nothing written', async () => {
    expect(await movePageForMcp('team_A', 'user_1', 'z', null, 0)).toEqual({ data: null, error: 'page_not_found' })
    expect(await movePageForMcp('team_A', 'user_1', 'a', 'z', 0)).toEqual({ data: null, error: 'parent_not_found' })
    expect(await movePageForMcp('team_A', 'user_1', 'a', 'nope', 0)).toEqual({ data: null, error: 'parent_not_found' })
    expect(h.moves).toEqual([])
    expect(h.reorders).toEqual([])
  })
})
