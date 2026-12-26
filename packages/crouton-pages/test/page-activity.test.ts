/**
 * #4785 — page create / update / delete each ask for exactly one Activité entry
 * (`crouton:activity`) after a successful save; a refused save (404) asks for
 * none; the "before" is the plain table row (no joined people); and a failing
 * hook never fails the save.
 *
 * The real route handlers and the real queries run; drizzle is a recorder (as in
 * pages-write-requires-edit.test.ts). `requireCan()` is the ./stubs/team-auth
 * stand-in; the hook bus is a `vi.fn` spy behind `nitropack/runtime`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.useServerTiming = () => ({ start: () => ({ end: () => {} }) })
  g.getRouterParams = (event: any) => event?.__params ?? {}
  g.getRouterParam = (event: any, name: string) => event?.__params?.[name]
  g.readBody = async (event: any) => event?.__body
  g.readValidatedBody = async (event: any, validate: any) => validate(event?.__body)
  g.useRuntimeConfig = () => ({})
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err)
  return {
    callHook: vi.fn(async (..._a: any[]) => {}),
    create: vi.fn(async (d: any) => d),
    found: true,
    /** Stored translations served by the select read (null = the plain ROW, no translations). */
    stored: null as Record<string, any> | null,
    /** Per-test row override merged over ROW (#5013). */
    row: null as Record<string, any> | null,
    /** What the update's `.set(arg)` received (#5013). */
    setArg: {} as Record<string, any>,
    /** The mocked `pagesVersions` table (#5053): column names that can't be confused with the page table's. */
    PV: { id: 'pv.id', teamId: 'pv.teamId', pageId: 'pv.pageId', locale: 'pv.locale', createdAt: 'pv.createdAt' },
    seq: 0,
    /** Recorded `insert(t).values(v)` calls. */
    inserts: [] as Array<{ t: any, v: any }>,
    /** Recorded `delete(t).where(cond)` calls. */
    deletes: [] as Array<{ t: any, cond: any }>,
    /** Recorded `where(cond)` of each pagesVersions select. */
    versionWheres: [] as any[],
    /** Version ids the pagesVersions select serves, newest first. */
    versionRows: ['v1'] as string[],
    insertThrows: false,
    /** The caller's team role (#5070); `member` has no `pages:edit`. */
    role: 'admin',
    /** Full pagesVersions rows (#5070): when set, the select keeps the rows matching every `eq` of its where. */
    versionTable: null as Array<Record<string, any>> | null,
    /** Number of pagesVersions selects run. */
    versionReads: 0,
    /** The PATCH's plain "before" read (the select without `leftJoin`) throws (#5798). */
    beforeThrows: false,
    /** `listPageUnsavedChanges` throws, so building History's `fields` fails (#5798). */
    fieldsThrow: false,
    ctx: () => ({ team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: h.role } })
  }
})

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...a: any[]) => ({ op: 'and', a }),
  inArray: (a: any, b: any) => ({ op: 'in', a, b }),
  desc: (a: any) => a,
  asc: (a: any) => a,
  sql: (() => ({})) as any
}))
vi.mock('drizzle-orm/sqlite-core', () => ({ alias: (t: any) => t }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({ user: {} }))
vi.mock('nitropack/runtime', () => ({ useNitroApp: () => ({ hooks: { callHook: h.callHook } }) }))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { id: 'id', teamId: 'teamId', owner: 'owner', path: 'path', order: 'order' },
  pagesVersions: h.PV
}))
vi.mock('nanoid', () => ({ nanoid: () => 'v' + (++h.seq) }))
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
vi.mock('../collections/pages/server/database/queries', async orig => ({
  ...(await orig() as object),
  createPagesPage: h.create
}))

vi.mock('@fyit/crouton-auth/server/utils/team', () => ({ resolveTeamAndCheckMembership: async () => h.ctx() }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub } = await import('./stubs/team-auth')
  return teamAuthStub(h.ctx).module
})

import postHandler from '../collections/pages/server/api/teams/[id]/pages-pages/index.post'
import patchHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].patch'
import deleteHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].delete'
import { changedLocales } from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId].patch'
import versionGetHandler from '../collections/pages/server/api/teams/[id]/pages-pages/[pageId]/versions/[versionId].get'

/** The plain row the recorder's `select()` returns: only the table's own columns. */
const ROW = { id: 'p1', teamId: 'team_1', owner: 'other', path: '/p1/', depth: 0, status: 'draft' }

/** A db whose update/delete `returning()` finds p1 (or nothing when `h.found` is false). `.leftJoin` is a pass-through. */
function installDb() {
  const row = () => {
    const base: Record<string, any> = { ...ROW, ...(h.row ? structuredClone(h.row) : {}) }
    return h.stored ? { ...base, translations: structuredClone(h.stored) } : base
  }
  ;(globalThis as any).useDB = () => {
    const writer = (kind: 'update' | 'delete') => (t: any) => {
      const chain: any = {
        set: (arg: any) => { h.setArg = arg ?? {}; return chain },
        where: (cond: any) => { if (kind === 'delete') h.deletes.push({ t, cond }); return chain },
        returning: async () => (h.found ? [{ ...row(), status: 'published', ...h.setArg }] : []),
        then: (res: any) => Promise.resolve([]).then(res)
      }
      return chain
    }
    const select = () => {
      let versions = false
      let joined = false
      let cond: any = null
      const tableRows = () => h.versionTable!.filter(r => flat(cond).every((leaf: any) =>
        leaf?.op !== 'eq' || r[String(leaf.a).replace(/^pv\./, '')] === leaf.b))
      const versionRows = () => (h.versionTable ? tableRows() : h.versionRows.map(id => ({ id })))
      const rows = () => (versions ? versionRows() : [row()])
      const chain: any = {
        from: (t: any) => { versions = t === h.PV; if (versions) h.versionReads++; return chain },
        leftJoin: () => { joined = true; return chain },
        where: (c: any) => { if (versions) { h.versionWheres.push(c); cond = c } return chain },
        orderBy: () => chain,
        limit: async () => rows(),
        then: (res: any, rej: any) => (h.beforeThrows && !versions && !joined
          ? Promise.reject(new Error('before read failed'))
          : Promise.resolve(rows())).then(res, rej)
      }
      return chain
    }
    const insert = (t: any) => ({
      values: (v: any) => {
        if (h.insertThrows) throw new Error('insert failed')
        h.inserts.push({ t, v })
        return Promise.resolve()
      }
    })
    return { update: writer('update'), delete: writer('delete'), select, insert }
  }
}

const validPage = { pageType: 'regular', status: 'draft', visibility: 'public', translations: { en: { title: 'T', slug: 't' } } }
const create = () => (postHandler as any)({ __body: validPage })
const update = () => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: { status: 'published' } })
const remove = () => (deleteHandler as any)({ __params: { pageId: 'p1' } })

const activityCalls = () => h.callHook.mock.calls.filter(c => c[0] === 'crouton:activity').map(c => c[1])

beforeEach(() => {
  h.callHook.mockReset()
  h.callHook.mockImplementation(async () => {})
  h.create.mockClear()
  h.found = true
  h.stored = null
  h.row = null
  h.setArg = {}
  h.seq = 0
  h.inserts = []
  h.deletes = []
  h.versionWheres = []
  h.versionRows = ['v1']
  h.insertThrows = false
  h.role = 'admin'
  h.versionTable = null
  h.versionReads = 0
  h.beforeThrows = false
  h.fieldsThrow = false
  installDb()
})

/** Flattens nested `and` nodes into the list of their leaf conditions. */
const flat = (cond: any): any[] => (cond?.op === 'and' ? cond.a.flatMap(flat) : [cond])
const versionInserts = () => h.inserts.filter(i => i.t === h.PV)
const versionDeletes = () => h.deletes.filter(d => d.t === h.PV)

describe('reading one kept copy back (#5070)', () => {
  const V = (id: string, extra: Record<string, any> = {}) => ({
    id, teamId: 'team_1', pageId: 'p1', locale: 'fr', content: liveDoc('Bonjour ' + id), createdAt: '2026-12-09T18:02:00Z', createdBy: 'u1', ...extra
  })
  const read = (versionId: string, pageId = 'p1') => (versionGetHandler as any)({ __params: { id: 'team_1', pageId, versionId } })
  beforeEach(() => {
    h.versionTable = [V('v-mine'), V('v-other-team', { teamId: 'team_2' }), V('v-other-page', { pageId: 'p2' })]
  })

  // covers: T1
  it('this team\'s copy of this page → its id, locale, content and date', async () => {
    expect(await read('v-mine')).toEqual({ id: 'v-mine', locale: 'fr', content: liveDoc('Bonjour v-mine'), createdAt: '2026-12-09T18:02:00Z' })
  })

  // covers: T1
  it('another team\'s copy → 404', async () => {
    await expect(read('v-other-team')).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('another page\'s copy in the same team → 404', async () => {
    await expect(read('v-other-page')).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('a copy the trim removed → 404', async () => {
    await expect(read('v-pruned')).rejects.toMatchObject({ status: 404 })
  })

  // covers: T1
  it('a member without pages:edit → 403 and no read', async () => {
    h.role = 'member'
    await expect(read('v-mine')).rejects.toMatchObject({ status: 403 })
    expect(h.versionReads).toBe(0)
  })
})

describe('a text save keeps a copy of that language, newest 20 (#5053)', () => {
  const patch = (body: any) => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: body })
  const stored = () => ({
    en: { title: 'Home', slug: 'home', content: storedDoc('Hello') },
    fr: { title: 'Accueil', slug: 'accueil', content: storedDoc('Bonjour') },
    nl: { title: 'Thuis', slug: 'thuis', content: storedDoc('Hallo') }
  })

  // covers: T16
  it('a French text change inserts one FR copy and names it in the metadata', async () => {
    h.stored = stored()
    await patch({ translations: { fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') } } })
    expect(versionInserts()).toHaveLength(1)
    expect(versionInserts()[0].v).toMatchObject({ teamId: 'team_1', pageId: 'p1', locale: 'fr', content: liveDoc('Salut'), createdBy: 'u1' })
    const id = versionInserts()[0].v.id
    expect(id).toBeTruthy()
    expect(activityCalls()[0].metadata.versions).toEqual({ fr: id })
  })

  // covers: T16
  it('only the French title changed → no copy, no versions', async () => {
    h.stored = stored()
    await patch({ translations: { fr: { title: 'Accueil 2', slug: 'accueil' } } })
    expect(versionInserts()).toHaveLength(0)
    expect(activityCalls()[0].metadata).not.toHaveProperty('versions')
  })

  // covers: T16
  it('a new language with only a title → no copy', async () => {
    h.stored = stored()
    await patch({ translations: { de: { title: 'Startseite', slug: 'start' } } })
    expect(activityCalls()[0].metadata.locales).toEqual(['de'])
    expect(versionInserts()).toHaveLength(0)
    expect(activityCalls()[0].metadata).not.toHaveProperty('versions')
  })

  // covers: T16
  it('a removed language → no copy', async () => {
    h.stored = stored()
    await patch({ translations: { fr: null } })
    expect(activityCalls()[0].metadata.locales).toEqual(['fr'])
    expect(versionInserts()).toHaveLength(0)
    expect(activityCalls()[0].metadata).not.toHaveProperty('versions')
  })

  // covers: T16
  it('FR and NL text both changed → two copies, both named', async () => {
    h.stored = stored()
    await patch({ translations: {
      fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') },
      nl: { title: 'Thuis', slug: 'thuis', content: liveDoc('Hoi') }
    } })
    const ins = versionInserts()
    expect(ins.map(i => i.v.locale)).toEqual(['fr', 'nl'])
    expect(activityCalls()[0].metadata.versions).toEqual({ fr: ins[0]!.v.id, nl: ins[1]!.v.id })
  })

  // covers: T17
  it('21 copies → one delete of only the oldest id', async () => {
    h.stored = stored()
    h.versionRows = Array.from({ length: 21 }, (_, i) => `id${i}`)
    await patch({ translations: { fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') } } })
    expect(versionDeletes()).toHaveLength(1)
    expect(versionDeletes()[0]!.cond).toEqual({ op: 'in', a: 'pv.id', b: ['id20'] })
  })

  // covers: T17
  it('20 copies → no delete', async () => {
    h.stored = stored()
    h.versionRows = Array.from({ length: 20 }, (_, i) => `id${i}`)
    await patch({ translations: { fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') } } })
    expect(versionDeletes()).toHaveLength(0)
  })

  // covers: T18
  it('the trim reads only that team, page and language', async () => {
    h.stored = stored()
    await patch({ translations: { fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') } } })
    expect(h.versionWheres).toHaveLength(1)
    const leaves = flat(h.versionWheres[0])
    expect(leaves).toContainEqual({ op: 'eq', a: 'pv.teamId', b: 'team_1' })
    expect(leaves).toContainEqual({ op: 'eq', a: 'pv.pageId', b: 'p1' })
    expect(leaves).toContainEqual({ op: 'eq', a: 'pv.locale', b: 'fr' })
  })

  // covers: T19
  it('a failing copy never fails the save; History gets no versions', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.stored = stored()
    h.insertThrows = true
    const insertSpy = vi.fn()
    const db = (globalThis as any).useDB
    ;(globalThis as any).useDB = () => {
      const d = db()
      return { ...d, insert: (t: any) => { insertSpy(t); return d.insert(t) } }
    }
    const result: any = await patch({ translations: { fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') } } })
    expect(insertSpy).toHaveBeenCalledWith(h.PV)
    expect(result).toMatchObject({ id: 'p1', status: 'published' })
    expect(activityCalls()).toHaveLength(1)
    expect(activityCalls()[0].metadata).not.toHaveProperty('versions')
    expect(activityCalls()[0].metadata.locales).toEqual(['fr'])
  })

  // covers: T20
  it('page delete removes that page\'s copies', async () => {
    await remove()
    expect(versionDeletes()).toHaveLength(1)
    const leaves = flat(versionDeletes()[0]!.cond)
    expect(leaves).toContainEqual({ op: 'eq', a: 'pv.pageId', b: 'p1' })
    expect(leaves).toContainEqual({ op: 'eq', a: 'pv.teamId', b: 'team_1' })
  })

  // covers: T20
  it('a page delete that 404s touches no copies', async () => {
    h.found = false
    await expect(remove()).rejects.toMatchObject({ status: 404 })
    expect(versionDeletes()).toHaveLength(0)
  })
})

describe('page saves record the languages they changed (#4934)', () => {
  const patch = (body: any) => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: body })

  // covers: T1
  it('only the language whose title changed is listed, though all are sent', async () => {
    h.stored = { en: { title: 'T', slug: 't' }, fr: { title: 'F', slug: 'f' }, nl: { title: 'N', slug: 'n' } }
    await patch({ translations: { en: { title: 'T', slug: 't' }, fr: { title: 'F2', slug: 'f' }, nl: { title: 'N', slug: 'n' } } })
    expect(activityCalls()[0].metadata.locales).toEqual(['fr'])
  })

  // covers: T2
  it('a status-only save records no languages', async () => {
    h.stored = { en: { title: 'T', slug: 't' } }
    await patch({ status: 'published' })
    expect(activityCalls()[0].metadata).not.toHaveProperty('locales')
    expect(activityCalls()[0].metadata.itemTitle).toBe('T')
  })

  // covers: T3
  it('a deleted language is listed', async () => {
    h.stored = { en: { title: 'T', slug: 't' }, fr: { title: 'F', slug: 'f' } }
    await patch({ translations: { fr: null } })
    expect(activityCalls()[0].metadata.locales).toEqual(['fr'])
  })

  // covers: T4
  it('undefined, null and empty string count as the same value', async () => {
    h.stored = { en: { title: 'T', slug: 't' }, nl: { title: 'N', slug: 'n' } }
    await patch({ translations: { en: { title: 'T', slug: 't' }, nl: { title: 'N', slug: 'n', seoTitle: null, seoDescription: '' } } })
    expect(activityCalls()[0].metadata).not.toHaveProperty('locales')
    expect(activityCalls()[0].metadata.itemTitle).toBe('T')
  })

  // covers: T5
  it('create lists the languages created with a title', async () => {
    await create()
    expect(activityCalls()[0].metadata.locales).toEqual(['en'])
  })
})

/** Stored spelling: a paragraph carrying `attrs: { textAlign: null }`. */
const storedDoc = (t: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: null }, content: [{ type: 'text', text: t }] }] })
/** The live editor's spelling: no attrs. */
const liveDoc = (t: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
const META = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'teamId', 'owner'])
/** The columns History would count as changed for one hook call. */
const loggedChanges = (call: any) => Object.keys(call.after)
  .filter(k => !META.has(k) && JSON.stringify(call.after[k]) !== JSON.stringify(call.before?.[k]))

describe('content is compared by meaning (#5013)', () => {
  // covers: T6
  it('only French is listed when NL/EN come back in live spelling with the same text', () => {
    const before = { fr: { title: 'F', content: storedDoc('Bonjour') }, nl: { title: 'N', content: storedDoc('Hallo') }, en: { title: 'E', content: storedDoc('Hello') } }
    const after = { fr: { title: 'F', content: liveDoc('Salut') }, nl: { title: 'N', content: liveDoc('Hallo') }, en: { title: 'E', content: liveDoc('Hello') } }
    expect(changedLocales(before, after)).toEqual(['fr'])
  })

  // covers: T7
  it('a raw block string sent back canonical and equal is not listed; one changed word is', () => {
    const raw = '{"content":[{"content":[{"text":"Hallo","type":"text"}],"type":"paragraph"}],"type":"doc"}'
    expect(changedLocales({ nl: { title: 'N', content: raw } }, { nl: { title: 'N', content: liveDoc('Hallo') } })).toEqual([])
    expect(changedLocales({ en: { title: 'E', content: storedDoc('Hello world') } }, { en: { title: 'E', content: liveDoc('Hello there') } })).toEqual(['en'])
  })

  // covers: T8
  it('plain non-JSON text falls back to a plain compare', () => {
    expect(changedLocales({ nl: { title: 'N', content: 'a' } }, { nl: { title: 'N', content: 'b' } })).toEqual(['nl'])
  })

  // covers: T9
  it.each([[null], ['']])('stored %j and an empty doc sent back are the same', (stored) => {
    const empty = '{"type":"doc","content":[{"type":"paragraph"}]}'
    expect(changedLocales({ nl: { title: 'N', content: stored } }, { nl: { title: 'N', content: empty } })).toEqual([])
  })
})

describe('History gets the page name and only the real changes (#5013)', () => {
  const patch = (body: any) => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: body })
  const stored = () => ({
    en: { title: 'Home', slug: 'home', content: storedDoc('Hello') },
    fr: { title: 'Accueil', slug: 'accueil', content: storedDoc('Bonjour') },
    nl: { title: 'Thuis', slug: 'thuis', content: storedDoc('Hallo') }
  })

  // covers: T10
  it('a French title change logs only translations, named by the new French title', async () => {
    h.row = { status: 'published', title: 'Home', slug: 'home', content: storedDoc('Hello') }
    h.stored = stored()
    await patch({ title: 'Home', translations: { fr: { title: 'Accueil 2', slug: 'accueil' } } })
    const call = activityCalls()[0]
    expect(loggedChanges(call)).toEqual(['translations'])
    expect(call.metadata.itemTitle).toBe('Accueil 2')
    expect(call.metadata.locales).toEqual(['fr'])
  })

  // covers: T11
  it('a French text change logs one field, only FR, named by the French title', async () => {
    h.row = { status: 'published', title: 'Home', slug: 'home', content: storedDoc('Hello'), seoTitle: null, config: {} }
    h.stored = stored()
    await patch({
      title: 'Home', slug: 'home', content: liveDoc('Hello'), seoTitle: '', config: null,
      translations: {
        en: { title: 'Home', slug: 'home', content: liveDoc('Hello') },
        fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Salut') },
        nl: { title: 'Thuis', slug: 'thuis', content: liveDoc('Hallo') }
      }
    })
    const call = activityCalls()[0]
    expect(loggedChanges(call)).toEqual(['translations'])
    expect(call.metadata.locales).toEqual(['fr'])
    expect(call.metadata.itemTitle).toBe('Accueil')
  })

  // covers: T12
  it('a save without translations is named by the stored English title', async () => {
    h.stored = stored()
    await patch({ showInNavigation: true })
    // The fake's before row is a draft and its saved row published, hence `status` (#5798)
    expect(activityCalls()[0].metadata).toEqual({ itemTitle: 'Home', fields: [{ field: 'showInNavigation' }, { field: 'status' }] })
  })

  // covers: T12
  it('with no English entry, the first titled entry names it', async () => {
    h.stored = { de: { slug: 'x' }, fr: { title: 'Accueil', slug: 'accueil' } }
    await patch({ showInNavigation: true })
    expect(activityCalls()[0].metadata.itemTitle).toBe('Accueil')
  })

  // covers: T13
  it('the save itself is untouched: flat columns are written and returned, only History skips them', async () => {
    h.stored = stored()
    const body = {
      title: 'Home', content: liveDoc('Hello'), seoTitle: '', config: null,
      translations: { en: { title: 'Home', slug: 'home', content: liveDoc('Hello') } }
    }
    const result: any = await patch(body)
    for (const [k, v] of Object.entries({ title: 'Home', content: liveDoc('Hello'), seoTitle: '', config: null })) {
      expect(h.setArg[k]).toEqual(v)
      expect(result[k]).toEqual(v)
    }
    const after = activityCalls()[0].after
    for (const k of ['title', 'content', 'seoTitle']) expect(after).not.toHaveProperty(k)
  })
})

describe('History names the fields each save changed (#5798)', () => {
  const patch = (body: any) => (patchHandler as any)({ __params: { pageId: 'p1' }, __body: body })
  const stored = () => ({
    en: { title: 'Home', slug: 'home', content: storedDoc('Hello') },
    fr: { title: 'Accueil', slug: 'accueil', content: storedDoc('Bonjour') },
    nl: { title: 'Thuis', slug: 'thuis', content: storedDoc('Hallo') }
  })
  /** A published row, so the fake's published saved row shows no false status change. */
  const published = () => { h.row = { status: 'published' }; h.stored = stored() }
  const fields = () => activityCalls()[0].metadata.fields

  // covers: T1
  it('a title changed in one language → that title with from/to', async () => {
    published()
    await patch({ translations: { fr: { title: 'Accueil 2', slug: 'accueil' } } })
    expect(fields()).toEqual([{ field: 'title', locale: 'fr', from: 'Accueil', to: 'Accueil 2' }])
  })

  // covers: T2
  it('text changed in two languages → two content entries, with no text in them', async () => {
    published()
    await patch({ translations: { fr: { content: liveDoc('Salut') }, nl: { content: liveDoc('Hoi') } } })
    expect(fields()).toEqual([{ field: 'content', locale: 'fr' }, { field: 'content', locale: 'nl' }])
  })

  // covers: T3
  it('a setting changed → the setting, no language', async () => {
    published()
    await patch({ showInNavigation: true })
    expect(fields()).toEqual([{ field: 'showInNavigation' }])
  })

  // covers: T4
  it('text and a setting together → both, setting first (the helper\'s order)', async () => {
    published()
    await patch({ showInNavigation: true, translations: { fr: { content: liveDoc('Salut') } } })
    expect(fields()).toEqual([{ field: 'showInNavigation' }, { field: 'content', locale: 'fr' }])
  })

  // covers: T5
  it('the rule: a full resend with nothing changed has no fields', async () => {
    h.row = { status: 'published', title: 'Home', slug: 'home', content: storedDoc('Hello'), seoTitle: null, config: {} }
    h.stored = stored()
    await patch({
      title: 'Home', slug: 'home', content: liveDoc('Hello'), seoTitle: '', config: null, status: 'published',
      translations: {
        en: { title: 'Home', slug: 'home', content: liveDoc('Hello'), seoTitle: null, seoDescription: '' },
        fr: { title: 'Accueil', slug: 'accueil', content: liveDoc('Bonjour') },
        nl: { title: 'Thuis', slug: 'thuis', content: liveDoc('Hallo') }
      }
    })
    expect(activityCalls()[0].metadata).not.toHaveProperty('fields')
  })

  // covers: T5
  it('the rule: one save changing FR text, NL text and the status → exactly those three', async () => {
    h.stored = stored() // the fake's before row is a draft, its saved row published
    await patch({ status: 'published', translations: { fr: { content: liveDoc('Salut') }, nl: { content: liveDoc('Hoi') } } })
    expect(fields()).toEqual([{ field: 'status' }, { field: 'content', locale: 'fr' }, { field: 'content', locale: 'nl' }])
  })

  // covers: T5
  it('the rule: a removed language → its title, web address and text', async () => {
    published()
    await patch({ translations: { fr: null } })
    expect(fields()).toEqual([
      { field: 'title', locale: 'fr', from: 'Accueil', to: '' },
      { field: 'slug', locale: 'fr', from: 'accueil', to: '' },
      { field: 'content', locale: 'fr' }
    ])
  })

  // covers: T6
  it('a page stored without translations, first save with one setting changed → only that setting', async () => {
    h.row = { status: 'published', title: 'Home', slug: 'home', content: storedDoc('Hello') }
    await patch({ showInNavigation: true, translations: { en: { title: 'Home', slug: 'home', content: liveDoc('Hello') } } })
    expect(fields()).toEqual([{ field: 'showInNavigation' }])
  })

  // covers: T7
  it('no row from before (the read failed) → the save works, the entry has no fields', async () => {
    const body = { translations: { fr: { title: 'Accueil 2', slug: 'accueil' } } }
    published()
    await patch(body)
    expect(fields()).toEqual([{ field: 'title', locale: 'fr', from: 'Accueil', to: 'Accueil 2' }])

    h.callHook.mockClear()
    h.beforeThrows = true
    const result: any = await patch(body)
    expect(result).toMatchObject({ id: 'p1', status: 'published' })
    const meta = activityCalls()[0].metadata
    expect(meta.itemTitle).toBe('Accueil 2')
    expect(meta).not.toHaveProperty('fields')
  })

  // covers: T8
  it('building fields throws → the save works, the rest of the entry is there', async () => {
    const body = { translations: { fr: { content: liveDoc('Salut') } } }
    published()
    await patch(body)
    expect(fields()).toEqual([{ field: 'content', locale: 'fr' }])

    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.callHook.mockClear()
    h.fieldsThrow = true
    const result: any = await patch(body)
    expect(result).toMatchObject({ id: 'p1', status: 'published' })
    const meta = activityCalls()[0].metadata
    expect(meta).toMatchObject({ itemTitle: 'Accueil', locales: ['fr'], versions: { fr: expect.any(String) } })
    expect(meta).not.toHaveProperty('fields')
    expect(err).toHaveBeenCalledWith('[pages-pages] History fields failed:', expect.any(Error))
  })
})

describe('page writes record one Activité entry (#4785)', () => {
  // covers: T1
  it('create → one `create` entry with the generated id', async () => {
    const result: any = await create()
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ teamId: 'team_1', operation: 'create', collection: 'pagesPages', itemId: result.id, source: 'crouton-pages' })
    expect(calls[0].itemId).toBeTruthy()
    expect(calls[0].after).toBe(result)
    expect(calls[0].event).toBeDefined()
  })

  // covers: T1, T15
  it('update → one `update` entry; before is the plain row minus flat copies and empty columns', async () => {
    h.row = { title: 'Flat', seoTitle: null }
    const result: any = await update()
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ operation: 'update', collection: 'pagesPages', itemId: 'p1' })
    expect(result).toEqual({ ...ROW, title: 'Flat', seoTitle: null, status: 'published', updatedBy: 'u1' })
    expect(calls[0].before).toEqual(ROW)
    expect(calls[0].after).toEqual({ ...ROW, status: 'published', updatedBy: 'u1' })
    for (const k of ['ownerUser', 'createdByUser', 'updatedByUser']) expect(calls[0].before).not.toHaveProperty(k)
  })

  // covers: T1
  it('delete → one `delete` entry with the row as it was', async () => {
    expect(await remove()).toEqual({ success: true })
    const calls = activityCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ operation: 'delete', collection: 'pagesPages', itemId: 'p1' })
    expect(calls[0].before).toEqual(ROW)
  })

  // covers: T1
  it.each([['update', update], ['delete', remove]] as const)('%s that 404s → no entry', async (_n, call) => {
    h.found = false
    await expect(call()).rejects.toMatchObject({ status: 404 })
    expect(activityCalls()).toHaveLength(0)
  })

  // covers: T1
  it.each([['create', create], ['update', update], ['delete', remove]] as const)('%s still succeeds when the hook throws', async (_n, call) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.callHook.mockImplementation(async () => { throw new Error('listener down') })
    await expect(call()).resolves.toBeTruthy()
    expect(h.callHook).toHaveBeenCalledTimes(1)
  })
})
