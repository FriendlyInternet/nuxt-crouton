/**
 * #6011 T2 — the page tools store a layout with its groups filled: a bookings
 * list or chart placed beside the locations block joins the `bookings` group, so
 * the published page draws them connected. Runs the real tools with the real
 * crouton-layout `checkLayoutForPageTools` as `deps.checkLayout` (as `deps.ts`
 * wires it) and the real converter inside a fake room and page source (copied
 * from mcpPagesLayoutCheck.test.ts). A layout already saved on the page and not
 * resent stays exactly as saved (#5264).
 */
import { describe, it, expect, vi } from 'vitest'
import * as Y from 'yjs'
import { yFragmentToTiptap } from '@fyit/crouton-collab/shared/tiptap-yjs'
import { checkLayoutForPageTools } from '@fyit/crouton-layout/app/utils/layout-join-groups'
import {
  addLayoutTool,
  createPageTool,
  editPageTool,
  type PagesToolDeps
} from '../server/mcp-pages/lib/tools'

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const A = 'team-a'
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

// `any`: the fake has only the fields the check and the rule read (the bookings blocks' source / joinsStore)
const registry: any = {
  'bookings-locations': { id: 'bookings-locations', name: 'Locations', minWidth: 200, source: 'bookings' },
  'bookings-list': { id: 'bookings-list', name: 'Bookings list', minWidth: 300, joinsStore: 'bookings' },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', minWidth: 280, joinsStore: 'bookings' }
}

const layoutOf = (ids: string[]) => ({
  renderer: 'panes',
  root: { type: 'split', direction: 'vertical', children: ids.map(blockId => ({ type: 'leaf', blockId })) }
})
const threeBlocks = layoutOf(['bookings-locations', 'bookings-list', 'bookings-chart'])
/** A layout saved before this change: a list with no source (it must stay that way). */
const savedListLayout = layoutOf(['bookings-list'])
const pane = (layout: unknown) => ({ type: 'paneBlock', attrs: { layout, height: 480 } })

function catalogBlock(type: string) {
  return { type, name: type, description: type, source: 'text' as const, fields: [], example: { type } }
}

function makeDeps(stored: unknown = { type: 'doc', content: [para('Video here')] }) {
  const rooms = new Map<string, Y.Doc>()
  const key = (r: any) => `${r.teamId}:${r.roomType}:${r.roomId}`
  const room = {
    readCollabRoomDoc: vi.fn(async (r: any) => {
      const doc = new Y.Doc()
      const live = rooms.get(key(r))
      if (live) Y.applyUpdate(doc, Y.encodeStateAsUpdate(live))
      return { doc, error: null }
    }),
    updateCollabRoomDoc: vi.fn(async (r: any, mutate: (d: Y.Doc) => void) => {
      if (!rooms.has(key(r))) rooms.set(key(r), new Y.Doc())
      const doc = rooms.get(key(r))!
      try {
        doc.transact(() => mutate(doc))
      } catch (e: any) {
        return { doc: null, error: e.message }
      }
      return { doc, error: null }
    })
  }
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => (x === A || x === 'team_A') ? { id: 'team_A', slug: A, name: 'Team A' } : null),
      canEditPages: vi.fn(async () => true),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async () => [{ id: 'pA' }]),
      getStoredPageContentForMcp: vi.fn(async (teamId: string, pageId: string, locale: string) =>
        (teamId === 'team_A' && pageId === 'pA') ? { id: 'pA', locale, content: stored } : null),
      createPageForMcp: vi.fn(async () => ({ data: { pageId: 'new' }, error: null }))
    },
    room,
    registry,
    checkLayout: checkLayoutForPageTools,
    defaultLocale: 'fr',
    pageTypes: ['pages:regular'],
    catalog: { pageTypes: [], blocks: ['paragraph', 'paneBlock'].map(catalogBlock) }
  } as PagesToolDeps
  return { deps, rooms }
}

const liveDoc = (rooms: Map<string, Y.Doc>) => yFragmentToTiptap(rooms.get('team_A:pagesPages:pagesPages-pA')!.getXmlFragment('content-fr'))
type StoredLayout = { root: { children: Array<{ blockId: string, source?: string }> } }
const sources = (layout: unknown) => (layout as StoredLayout).root.children.map(c => c.source)
const livePaneSources = (rooms: Map<string, Y.Doc>) =>
  sources(liveDoc(rooms).content.find(b => b.type === 'paneBlock')!.attrs?.layout)

describe('#6011 T2 — the page tools store locations + list + chart in one bookings group', () => {
  // covers: T2
  it('add_layout stores all three leaves with source bookings', async () => {
    const { deps, rooms } = makeDeps()
    const res = await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 1, layout: threeBlocks }, deps)
    expect(res.isError).toBeUndefined()
    expect(livePaneSources(rooms)).toEqual(['bookings', 'bookings', 'bookings'])
  })

  // covers: T2
  it('edit_page insert stores all three leaves with source bookings', async () => {
    const { deps, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [pane(threeBlocks)] }, deps)
    expect(res.isError).toBeUndefined()
    expect(livePaneSources(rooms)).toEqual(['bookings', 'bookings', 'bookings'])
  })

  // covers: T2
  it('edit_page replace stores all three leaves with source bookings', async () => {
    const { deps, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'replace', index: 0, blocks: [pane(threeBlocks)] }, deps)
    expect(res.isError).toBeUndefined()
    expect(livePaneSources(rooms)).toEqual(['bookings', 'bookings', 'bookings'])
  })

  // covers: T2
  it('create_page stores all three leaves with source bookings', async () => {
    const { deps } = makeDeps()
    const res = await createPageTool(ctxA, { team: A, locale: 'fr', title: 'X', slug: 'x', blocks: [pane(threeBlocks)] }, deps)
    expect(res.isError).toBeUndefined()
    const sent = (deps.pages.createPageForMcp as any).mock.calls[0][2].blocks
    expect(sources(sent[0].attrs.layout)).toEqual(['bookings', 'bookings', 'bookings'])
  })

  // covers: T2
  it('a saved source-less list layout is left byte-for-byte unchanged by an edit_page paragraph insert', async () => {
    const stored = { type: 'doc', content: [pane(savedListLayout)] }
    const { deps, rooms } = makeDeps(stored)
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [para('hello')] }, deps)
    expect(res.isError).toBeUndefined()
    const live = liveDoc(rooms)
    expect(live.content[0]!.type).toBe('paragraph')
    const kept = live.content.find(b => b.type === 'paneBlock')!.attrs?.layout
    expect(JSON.stringify(kept)).toBe(JSON.stringify(savedListLayout))
  })
})
