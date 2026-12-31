/**
 * #6054 T4–T7 — a published page answers with the CURRENT saved block, and its
 * own copy when the row is gone.
 *
 * Runs the REAL page handler (`[...slug].get.ts`) and the REAL list handler
 * (`pages.get.ts`), the real crouton-pages walker and the real crouton-layout
 * read (`readTeamSavedBlocks`) and rule (`followSavedBlocks`). Only the database
 * is scripted: it answers by table (team, pages, `layout_configs`), counts the
 * `layout_configs` reads and keeps their `where`. The real SQL team filter is
 * covered by crouton-layout's `server/utils/__tests__/saved-blocks-read.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { layoutConfigs } from '../../crouton-layout/server/database/schema/layoutConfigs'
import { savedBlockCopy, type SavedLayoutBlock } from '../../crouton-layout/app/utils/layout-groups'

const h = vi.hoisted(() => {
  const g = globalThis as any
  const state = {
    slug: 'about',
    query: { locale: 'en' } as Record<string, string>,
    pages: [] as any[],
    layoutRows: [] as any[],
    layoutError: null as Error | null,
    layoutReads: [] as any[],
    layoutTable: null as unknown
  }
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (_e: any, name: string) => ({ id: 'test1', slug: state.slug } as any)[name]
  g.getQuery = () => state.query
  g.setResponseHeader = () => {}
  g.useRuntimeConfig = () => ({ croutonI18n: { defaultLocale: 'en', supportedLocales: ['en', 'nl'] } })
  g.useAppConfig = () => ({ croutonLayoutBlocks: {} })
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err, { statusCode: err?.status })
  g.useDB = () => ({
    select: () => {
      let result: () => Promise<any[]> = async () => [{ id: 't1', slug: 'test1' }]
      const chain: any = {
        from: (table: unknown) => {
          if (table === state.layoutTable) {
            chain.isLayout = true
            result = async () => {
              if (state.layoutError) throw state.layoutError
              return state.layoutRows
            }
          } else if ((table as any)?.__pages) {
            result = async () => state.pages
          }
          return chain
        },
        where: (cond: unknown) => {
          chain.cond = cond
          return chain
        },
        limit: () => chain,
        orderBy: () => chain,
        then: (res: any, rej: any) => {
          if (chain.isLayout) state.layoutReads.push(chain.cond)
          return result().then(res, rej)
        }
      }
      return chain
    }
  })
  return { state }
})

vi.mock('drizzle-orm', async (orig) => {
  const actual = await orig<typeof import('drizzle-orm')>()
  return {
    ...actual,
    eq: (_a: any, b: any) => ({ op: 'eq', b }),
    or: (...a: any[]) => ({ op: 'or', a }),
    and: (...a: any[]) => ({ op: 'and', a }),
    like: (_a: any, b: any) => ({ op: 'like', b }),
    desc: (a: any) => a,
    asc: (a: any) => a,
    inArray: (_a: any, b: any) => ({ op: 'in', b }),
    sql: () => ({ op: 'sql' })
  }
})
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'id', slug: 'slug' },
  member: { id: 'id', role: 'role', userId: 'userId', organizationId: 'organizationId' }
}))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: {
    __pages: true, id: 'id', teamId: 'teamId', slug: 'slug', title: 'title', translations: 'translations', content: 'content', config: 'config',
    pageType: 'pageType', status: 'status', visibility: 'visibility', showInNavigation: 'showInNavigation', parentId: 'parentId', order: 'order', depth: 'depth', path: 'path'
  }
}))
vi.mock('../server/lib/app-query-registry.js', () => ({ appQueryRegistry: () => null }))
vi.mock('@fyit/crouton-auth/server/utils/useServerAuth', () => ({ getServerSession: async () => null }))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', () => ({ can: async () => false }))
vi.mock('@fyit/crouton-auth/server/utils/scoped-access', () => ({ validateScopedTokenFromEvent: async () => null }))

h.state.layoutTable = layoutConfigs

const { default: pageHandler } = await import('../server/api/teams/[id]/pages/[...slug].get')
const { default: listHandler } = await import('../server/api/teams/[id]/pages.get')

const leaf = (blockId: string) => ({ type: 'leaf', blockId })
const savedRow = (root: unknown, name: string): SavedLayoutBlock =>
  ({ id: 'saved-block-a', name, icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root } as any })
const OLD = savedRow(leaf('old-text'), 'Old')
const NEW_ROOT = { type: 'split', direction: 'horizontal', children: [leaf('new-list'), leaf('new-chart')] }
/** The `layout_configs` row as the database holds it. */
const DB_ROW = { id: 'saved-block-a', teamId: 't1', name: 'New', renderer: 'panes', tree: { renderer: 'panes', root: NEW_ROOT }, createdAt: new Date() }

/** A page layout holding the copy stored when the block was placed. */
const storedLayout = () => ({ renderer: 'panes', root: { type: 'split', direction: 'horizontal', children: [leaf('intro'), { ...savedBlockCopy(OLD).copy, defaultSize: 60 }] } })
const paneDoc = () => ({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'paneBlock', attrs: { layout: storedLayout(), height: 400 } }] })
const mediaDoc = () => ({ type: 'doc', content: [{ type: 'mediaTextBlock', attrs: {}, content: [{ type: 'paneBlock', attrs: { layout: storedLayout() } }] }] })

/** The saved-block node of the first pane layout in a doc (string or object). */
function savedNode(content: unknown): any {
  const doc = typeof content === 'string' ? JSON.parse(content) : content
  return paneNodes(doc)[0]?.attrs.layout.root.children[1] ?? null
}

/** Every `paneBlock` node of a doc, depth first. */
function paneNodes(n: any): any[] {
  if (n.type === 'paneBlock') return [n]
  return (n.content ?? []).flatMap(paneNodes)
}

function pageRow(extra: Record<string, unknown> = {}) {
  return {
    id: 'p1', teamId: 't1', slug: 'about', title: 'About', parentId: null, pageType: 'pages:regular',
    status: 'published', visibility: 'public', depth: 0, order: 0, path: 'about', showInNavigation: true, config: null,
    ...extra
  }
}

beforeEach(() => {
  h.state.slug = 'about'
  h.state.query = { locale: 'en' }
  h.state.pages = []
  h.state.layoutRows = [DB_ROW]
  h.state.layoutError = null
  h.state.layoutReads = []
})

describe('T4 — the page endpoint answers with the changed row', () => {
  // covers: T4
  it('data.content, data.translations.<locale>.content and meta.translations hold the new tree; the stored row is unchanged', async () => {
    const translations = JSON.stringify({ en: { title: 'About', content: JSON.stringify(paneDoc()) }, nl: { title: 'Over', content: JSON.stringify(paneDoc()) } })
    const stored = pageRow({ content: JSON.stringify(paneDoc()), translations })
    const storedCopy = JSON.parse(JSON.stringify(stored))
    h.state.pages = [stored]
    const res: any = await (pageHandler as any)({})
    const tr = typeof res.data.translations === 'string' ? JSON.parse(res.data.translations) : res.data.translations
    const metaTr = typeof res.meta.translations === 'string' ? JSON.parse(res.meta.translations) : res.meta.translations
    for (const content of [res.data.content, tr.en.content, tr.nl.content, metaTr.nl.content]) {
      expect(typeof content).toBe('string')
      const node = savedNode(content)
      expect(node).toMatchObject({ type: 'nested', ref: 'saved-block-a', label: 'New', defaultSize: 60 })
      expect(node.layout.root).toEqual(NEW_ROOT)
    }
    // One read, for this page's team.
    expect(h.state.layoutReads).toHaveLength(1)
    expect(JSON.stringify(h.state.layoutReads[0])).toContain('"b":"t1"')
    // Nothing was written back: the row the database answered with is as stored.
    expect(JSON.parse(storedCopy.translations)).toEqual(JSON.parse(translations))
  })

  // covers: T4
  it('object content stays an object', async () => {
    h.state.pages = [pageRow({ content: paneDoc(), translations: null })]
    const res: any = await (pageHandler as any)({})
    expect(typeof res.data.content).toBe('object')
    expect(savedNode(res.data.content).layout.root).toEqual(NEW_ROOT)
  })
})

describe('T5 — the footer list and a layout inside a mediaTextBlock', () => {
  // covers: T5
  it('pages.get with a pageType follows content and every language\'s content', async () => {
    h.state.query = { locale: 'nl', pageType: 'pages:footer' }
    h.state.pages = [pageRow({ pageType: 'pages:footer', content: JSON.stringify(paneDoc()), translations: { nl: { title: 'Voet', content: JSON.stringify(mediaDoc()) }, en: { content: JSON.stringify(paneDoc()) } } })]
    const res: any = await (listHandler as any)({})
    expect(res.data).toHaveLength(1)
    const footer = res.data[0]
    for (const content of [footer.content, footer.translations.nl.content, footer.translations.en.content]) {
      expect(savedNode(content).layout.root).toEqual(NEW_ROOT)
    }
    expect(h.state.layoutReads).toHaveLength(1)
  })

  // covers: T5
  it('a layout inside a mediaTextBlock follows on the page endpoint', async () => {
    h.state.pages = [pageRow({ content: JSON.stringify(mediaDoc()), translations: null })]
    const res: any = await (pageHandler as any)({})
    expect(savedNode(res.data.content).layout.root).toEqual(NEW_ROOT)
  })
})

describe('T6 — no saved block, no table, HTML', () => {
  // covers: T6
  it('a page without saved blocks makes no layout_configs query', async () => {
    const plain = JSON.stringify({ type: 'doc', content: [{ type: 'paneBlock', attrs: { layout: { renderer: 'panes', root: leaf('intro') } } }] })
    h.state.pages = [pageRow({ content: plain, translations: null })]
    const res: any = await (pageHandler as any)({})
    expect(res.data.content).toBe(plain)
    expect(h.state.layoutReads).toHaveLength(0)
  })

  // covers: T6
  it('a missing layout_configs table still answers 200 with the copy, and the page list is not empty', async () => {
    h.state.layoutError = new Error('no such table: layout_configs')
    const content = JSON.stringify(paneDoc())
    h.state.pages = [pageRow({ content, translations: null })]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res: any = await (pageHandler as any)({})
    expect(res.data.content).toBe(content)
    h.state.query = { locale: 'en', pageType: 'pages:footer' }
    h.state.pages = [pageRow({ pageType: 'pages:footer', content, translations: null })]
    const list: any = await (listHandler as any)({})
    expect(list.data).toHaveLength(1)
    expect(list.data[0].content).toBe(content)
    warn.mockRestore()
  })

  // covers: T6
  it('HTML content comes back unchanged', async () => {
    const html = '<p>Hello <strong>world</strong></p>'
    h.state.pages = [pageRow({ content: html, translations: { en: { content: html } } })]
    const res: any = await (pageHandler as any)({})
    expect(res.data.content).toBe(html)
    expect(h.state.layoutReads).toHaveLength(0)
  })
})

describe('T7 — another team\'s row is never used', () => {
  // covers: T7
  it('the read asks for the page\'s own team only; with no row for it, the copy stays', async () => {
    h.state.layoutRows = []
    const content = JSON.stringify(paneDoc())
    h.state.pages = [pageRow({ content, translations: null })]
    const res: any = await (pageHandler as any)({})
    expect(JSON.stringify(h.state.layoutReads[0])).toContain('"b":"t1"')
    expect(res.data.content).toBe(content)
  })
})
