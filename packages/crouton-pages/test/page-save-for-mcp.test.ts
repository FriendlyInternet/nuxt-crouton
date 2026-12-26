/**
 * #5108 T1 — `savePageContentForMcp`, Claude's save_page write: team-scoped,
 * content only, skips unchanged languages, keeps a version copy and builds the
 * History metadata through the same core as the editor's Save.
 *
 * The real function and the real shared core run; drizzle is a recorder and the
 * collection's `updatePagesPage` is captured (as in page-live-source.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  ;(globalThis as any).useRuntimeConfig = () => ({ croutonI18n: { defaultLocale: 'fr' } })
  return {
    rows: [] as any[],
    updates: [] as any[],
    inserts: [] as Array<{ t: any, v: any }>,
    PV: { id: 'pv.id', teamId: 'pv.teamId', pageId: 'pv.pageId', locale: 'pv.locale', createdAt: 'pv.createdAt' },
    seq: 0,
    /** `listPageUnsavedChanges` throws, so building History's `fields` fails (#5798). */
    fieldsThrow: false
  }
})

vi.mock('../app/utils/page-unsaved', async orig => {
  const real = await orig() as Record<string, any>
  return {
    ...real,
    listPageUnsavedChanges: (...a: any[]) => {
      if (h.fieldsThrow) throw new Error('fields failed')
      return real.listPageUnsavedChanges(...a)
    }
  }
})

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...a: any[]) => ({ op: 'and', a }),
  inArray: (a: any, b: any) => ({ op: 'in', a, b }),
  desc: (a: any) => a
}))
vi.mock('nanoid', () => ({ nanoid: () => 'v' + (++h.seq) }))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { id: 'id', teamId: 'teamId', translations: 'translations' },
  pagesVersions: h.PV
}))
vi.mock('../collections/pages/server/database/queries', () => ({
  createPagesPage: vi.fn(),
  reorderSiblingsPagesPages: vi.fn(),
  updatePositionPagesPage: vi.fn(),
  updatePagesPage: async (...args: any[]) => {
    h.updates.push(args)
    const row = h.rows.find(r => r.id === args[0])
    return { ...row, ...args[3], updatedBy: args[2] }
  }
}))

import { savePageContentForMcp } from '../server/utils/page-live-source'

function matches(row: any, cond: any): boolean {
  if (!cond) return true
  if (cond.op === 'and') return cond.a.every((c: any) => matches(row, c))
  if (cond.op === 'eq') return row[cond.a] === cond.b
  return true
}

function installDb() {
  ;(globalThis as any).useDB = () => ({
    select: () => {
      let cond: any
      let versions = false
      const rows = () => (versions ? [] : h.rows.filter(r => matches(r, cond)))
      const chain: any = {
        from: (t: any) => { versions = t === h.PV; return chain },
        where: (c: any) => { cond = c; return chain },
        orderBy: () => chain,
        limit: () => chain,
        then: (res: any, rej: any) => Promise.resolve(rows()).then(res, rej)
      }
      return chain
    },
    insert: (t: any) => ({ values: (v: any) => { h.inserts.push({ t, v }); return Promise.resolve() } }),
    delete: () => ({ where: () => Promise.resolve() }),
    update: () => { throw new Error('direct update not expected') }
  })
}

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const FORBIDDEN = ['status', 'publishedAt', 'slug', 'title', 'config', 'parentId', 'order']

describe('savePageContentForMcp (#5108)', () => {
  beforeEach(() => {
    h.updates = []
    h.inserts = []
    h.seq = 0
    h.fieldsThrow = false
    h.rows = [
      { id: 'pA', teamId: 'team_A', status: 'draft', title: 'Accueil', slug: 'accueil', content: JSON.stringify(doc('Bonjour')),
        translations: {
          fr: { title: 'Accueil', slug: 'accueil', content: JSON.stringify(doc('Bonjour')) },
          nl: { title: 'Welkom', slug: 'welkom', content: JSON.stringify(doc('Hallo')) }
        } },
      { id: 'pB', teamId: 'team_B', status: 'draft', title: 'Secret', slug: 'secret',
        translations: { fr: { title: 'Secret', slug: 'secret', content: JSON.stringify(doc('x')) } } }
    ]
    installDb()
  })

  it('refuses another team\'s page and writes nothing', async () => {
    const res = await savePageContentForMcp('team_A', 'u1', 'pB', { fr: doc('Hacked') })
    expect(res).toEqual({ data: null, error: 'page_not_found' })
    expect(h.updates).toHaveLength(0)
    expect(h.inserts).toHaveLength(0)
  })

  it('saves the changed main language: translation + flat content, a version copy and History metadata', async () => {
    const res = await savePageContentForMcp('team_A', 'u1', 'pA', { fr: doc('Bonjour à tous') })
    expect(res.error).toBeNull()
    expect(res.data!.saved).toEqual(['fr'])
    expect(h.updates).toHaveLength(1)
    const [pageId, teamId, userId, updates, opts] = h.updates[0]
    expect([pageId, teamId, userId, opts]).toEqual(['pA', 'team_A', 'u1', { seesAll: true }])
    expect(Object.keys(updates).sort()).toEqual(['content', 'translations'])
    for (const k of FORBIDDEN) expect(updates).not.toHaveProperty(k)
    const text = JSON.stringify(doc('Bonjour à tous'))
    expect(updates.translations.fr).toEqual({ title: 'Accueil', slug: 'accueil', content: text })
    expect(updates.translations.nl).toEqual(h.rows[0].translations.nl)
    expect(updates.content).toBe(text)
    expect(h.inserts).toHaveLength(1)
    expect(h.inserts[0]!.t).toBe(h.PV)
    expect(h.inserts[0]!.v).toMatchObject({ id: 'v1', teamId: 'team_A', pageId: 'pA', locale: 'fr', content: text, createdBy: 'u1' })
    expect(res.data!.metadata).toEqual({ itemTitle: 'Accueil', locales: ['fr'], versions: { fr: 'v1' }, fields: [{ field: 'content', locale: 'fr' }] })
    expect(res.data!.after).not.toHaveProperty('content')
  })

  it('a non-main language save leaves the flat content alone', async () => {
    const res = await savePageContentForMcp('team_A', 'u1', 'pA', { nl: doc('Hallo allemaal') })
    expect(res.data!.saved).toEqual(['nl'])
    const updates = h.updates[0][3]
    expect(Object.keys(updates)).toEqual(['translations'])
    expect(updates.translations.fr).toEqual(h.rows[0].translations.fr)
    expect(updates.translations.nl.slug).toBe('welkom')
    expect(res.data!.metadata).toEqual({ itemTitle: 'Welkom', locales: ['nl'], versions: { nl: 'v1' }, fields: [{ field: 'content', locale: 'nl' }] })
  })

  it('text equal to the saved text writes nothing and keeps no version', async () => {
    const res = await savePageContentForMcp('team_A', 'u1', 'pA', { fr: doc('Bonjour'), nl: doc('Hallo') })
    expect(res).toEqual({ data: { pageId: 'pA', saved: [], before: null, after: null, metadata: {} }, error: null })
    expect(h.updates).toHaveLength(0)
    expect(h.inserts).toHaveLength(0)
  })

  it('a language with no saved translation gets only its content', async () => {
    const res = await savePageContentForMcp('team_A', 'u1', 'pA', { en: doc('Hello') })
    expect(res.data!.saved).toEqual(['en'])
    const updates = h.updates[0][3]
    expect(updates.translations.en).toEqual({ content: JSON.stringify(doc('Hello')) })
    expect(updates).not.toHaveProperty('content')
  })

  // covers: T9
  it('History names the changed text: fields is one content entry per saved language (#5798)', async () => {
    const res = await savePageContentForMcp('team_A', 'u1', 'pA', { fr: doc('Salut'), nl: doc('Hoi') })
    expect(res.data!.metadata.fields).toEqual([{ field: 'content', locale: 'fr' }, { field: 'content', locale: 'nl' }])
  })

  // covers: T10
  it('building fields throws → the save still returns data with the rest of the metadata (#5798)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.fieldsThrow = true
    const res = await savePageContentForMcp('team_A', 'u1', 'pA', { fr: doc('Bonjour à tous') })
    expect(res.error).toBeNull()
    expect(res.data!.saved).toEqual(['fr'])
    expect(h.updates).toHaveLength(1)
    expect(res.data!.metadata).toEqual({ itemTitle: 'Accueil', locales: ['fr'], versions: { fr: 'v1' } })
    expect(err).toHaveBeenCalledWith('[pages-pages] History fields failed:', expect.any(Error))
    err.mockRestore()
  })
})
