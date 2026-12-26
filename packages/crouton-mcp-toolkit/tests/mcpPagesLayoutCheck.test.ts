/**
 * #5617 — Rule D, layouts: a `paneBlock` layout sent through `edit_page` or
 * `create_page` is checked with the same `checkLayout` as `add_layout`, at any
 * depth. Runs the real tools, the real crouton-layout `checkLayoutForPlacement`
 * and the real converter (crouton-collab shared/tiptap-yjs) inside a fake room
 * and page source with the real contracts (copied from mcpPagesTools.test.ts).
 */
import { describe, it, expect, vi } from 'vitest'
import * as Y from 'yjs'
import { yFragmentToTiptap } from '@fyit/crouton-collab/shared/tiptap-yjs'
import { checkLayoutForPlacement } from '@fyit/crouton-layout/app/utils/layout-placement-check'
import {
  addLayoutTool,
  createPageTool,
  editPageTool,
  type PagesToolDeps
} from '../server/mcp-pages/lib/tools'

const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const A = 'team-a'
const storedHome = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Video here' }] }] }
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

// `any`: the fake has only the fields the check reads (the same shape mcpPagesTools.test.ts passes as deps.registry)
const registry: any = {
  'calendar': { id: 'calendar', name: 'Calendar', minWidth: 500 },
  'bookings-list': { id: 'bookings-list', name: 'Bookings', minWidth: 320, configSchema: [{ name: 'limit' }] }
}

function catalogBlock(type: string) {
  return { type, name: type, description: type, source: 'text' as const, fields: [], example: { type } }
}

function makeDeps() {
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
  const checkLayout = vi.fn(checkLayoutForPlacement)
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => (x === A || x === 'team_A') ? { id: 'team_A', slug: A, name: 'Team A' } : null),
      canEditPages: vi.fn(async () => true),
      listUserTeams: vi.fn(async () => [])
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async () => [{ id: 'pA' }]),
      getStoredPageContentForMcp: vi.fn(async (teamId: string, pageId: string, locale: string) =>
        (teamId === 'team_A' && pageId === 'pA') ? { id: 'pA', locale, content: storedHome } : null),
      createPageForMcp: vi.fn(async () => ({ data: { pageId: 'new' }, error: null }))
    },
    room,
    registry,
    checkLayout,
    defaultLocale: 'fr',
    pageTypes: ['pages:regular'],
    catalog: { pageTypes: [], blocks: ['paragraph', 'mediaTextBlock', 'paneBlock'].map(catalogBlock) }
  }
  return { deps, room, rooms, checkLayout }
}

const json = (res: any) => JSON.parse(res.content[0].text)
const liveDoc = (rooms: Map<string, Y.Doc>) => yFragmentToTiptap(rooms.get('team_A:pagesPages:pagesPages-pA')!.getXmlFragment('content-fr'))

const split = (...ids: string[]) => ({
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: ids.map(blockId => ({ type: 'leaf', blockId, defaultSize: Math.floor(100 / ids.length) })) }
})
const calendarBesideBookings = split('calendar', 'bookings-list')
const bookingsBesideCalendar = split('bookings-list', 'calendar')

const badLayouts: Array<[string, unknown]> = [
  ['an unknown block id', { renderer: 'panes', root: { type: 'leaf', blockId: 'nope' } }],
  ['an object that is not a layout', { hello: 'world' }],
  ['a string', 'calendar next to map']
]

const pane = (layout: unknown, extra: Record<string, unknown> = {}) => ({ type: 'paneBlock', attrs: { layout, height: 480, ...extra } })
const mediaText = (child: unknown) => ({ type: 'mediaTextBlock', attrs: {}, content: [para('beside'), child] })

function expectRefused(res: any) {
  expect(res.isError).toBe(true)
  expect(res.content[0].text).toContain('layout refused')
}

describe('#5617 — a paneBlock layout in edit_page / create_page is checked like add_layout', () => {
  // covers: T1
  for (const [label, layout] of badLayouts) {
    it(`edit_page insert refuses ${label}`, async () => {
      const { deps, room } = makeDeps()
      expectRefused(await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [pane(layout)] }, deps))
      expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
    })
    it(`edit_page replace refuses ${label}`, async () => {
      const { deps, room } = makeDeps()
      expectRefused(await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'replace', index: 0, blocks: [pane(layout)] }, deps))
      expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
    })
    it(`create_page refuses ${label}`, async () => {
      const { deps } = makeDeps()
      expectRefused(await createPageTool(ctxA, { team: A, locale: 'fr', title: 'X', slug: 'x', blocks: [pane(layout)] }, deps))
      expect(deps.pages.createPageForMcp).not.toHaveBeenCalled()
    })
  }

  // covers: T2
  it('edit_page and create_page refuse a bad layout nested inside a mediaTextBlock, naming its path', async () => {
    const bad = pane({ renderer: 'panes', root: { type: 'leaf', blockId: 'nope' } })
    const { deps, room } = makeDeps()
    const edit = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'replace', index: 0, blocks: [mediaText(bad)] }, deps)
    expectRefused(edit)
    expect(edit.content[0]!.text).toContain('blocks[0].content[1]')
    expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
    const create = await createPageTool(ctxA, { team: A, locale: 'fr', title: 'X', slug: 'x', blocks: [para('top'), mediaText(bad)] }, deps)
    expectRefused(create)
    expect(create.content[0]!.text).toContain('blocks[1].content[1]')
    expect(deps.pages.createPageForMcp).not.toHaveBeenCalled()
  })

  // covers: T3
  it('an empty paneBlock (layout null or absent) is accepted and not checked', async () => {
    const empty = pane(null)
    const noKey = { type: 'paneBlock', attrs: { height: 480 } }
    const { deps, rooms, checkLayout } = makeDeps()
    const edit = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [empty, noKey] }, deps)
    expect(edit.isError).toBeUndefined()
    const live = liveDoc(rooms)
    expect(live.content[0]!.type).toBe('paneBlock')
    expect(live.content[0]!.attrs?.layout).toBeUndefined()
    expect(live.content[1]!.type).toBe('paneBlock')
    const create = await createPageTool(ctxA, { team: A, locale: 'fr', title: 'X', slug: 'x', blocks: [empty, noKey] }, deps)
    expect(create.isError).toBeUndefined()
    expect((deps.pages.createPageForMcp as any).mock.calls[0][2].blocks).toEqual([empty, noKey])
    expect(checkLayout).not.toHaveBeenCalled()
  })

  // covers: T4
  it('a layout already on the page is changed in place with edit_page replace, with add_layout\'s notes', async () => {
    const { deps, rooms } = makeDeps()
    await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 1, layout: calendarBesideBookings }, deps)
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'replace', index: 1, blocks: [pane(bookingsBesideCalendar, { height: 600 })] }, deps)
    expect(res.isError).toBeUndefined()
    const live = liveDoc(rooms)
    const panes = live.content.filter(b => b.type === 'paneBlock')
    expect(panes).toHaveLength(1)
    expect(live.content[1]!.type).toBe('paneBlock')
    expect(live.content[1]!.attrs?.height).toBe(600)
    const layout = live.content[1]!.attrs?.layout as { root: { children: Array<{ blockId: string }> } }
    expect(layout.root.children.map(c => c.blockId)).toEqual(['bookings-list', 'calendar'])
    const expected = checkLayoutForPlacement(bookingsBesideCalendar, registry).notes
    expect(expected.length).toBeGreaterThan(0)
    expect(json(res).notes).toEqual(expected)
    expect('warnings' in json(res)).toBe(false)
  })

  // covers: T5
  it('create_page stores the cleaned tree and returns the notes', async () => {
    const { deps } = makeDeps()
    const res = await createPageTool(ctxA, { team: A, locale: 'fr', title: 'X', slug: 'x', blocks: [pane(calendarBesideBookings)] }, deps)
    expect(res.isError).toBeUndefined()
    const check = checkLayoutForPlacement(calendarBesideBookings, registry)
    const sent = (deps.pages.createPageForMcp as any).mock.calls[0][2].blocks
    expect(sent[0].attrs.layout).toEqual(check.tree)
    expect(json(res).notes).toEqual(check.notes)
    expect(json(res).notes.length).toBeGreaterThan(0)
  })

  // covers: T6
  it('edit_page with only text blocks carries no warnings key and runs no layout check', async () => {
    const { deps, checkLayout } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [para('hi')] }, deps)
    expect(res.isError).toBeUndefined()
    expect('warnings' in json(res)).toBe(false)
    expect('notes' in json(res)).toBe(false)
    expect(checkLayout).not.toHaveBeenCalled()
  })
})

/**
 * #5821 T5 — the check follows the page: it refuses only a non-layout or an unknown
 * block; `warnings` (what the page ignores) and `notes` (rows that go below each
 * other) travel back from add_layout, edit_page and create_page.
 */
describe('#5821 — warnings and notes travel back from the layout tools', () => {
  // A misspelt button name (a warning) on two blocks that stack at 768 and 375 (notes).
  const both = { ...calendarBesideBookings, breakpoints: [{ minWidth: 0, buttons: ['chrat'] }] }
  const lone = { renderer: 'panes', root: { type: 'leaf', blockId: 'calendar' } }
  const expected = () => checkLayoutForPlacement(both, registry)

  it('the real check gives this layout both', () => {
    expect(expected().ok).toBe(true)
    expect(expected().warnings).toEqual(['buttons at 0px: "chrat" is not in this layout — the page ignores it'])
    expect(expected().notes).toHaveLength(2)
  })

  it('add_layout places it and returns warnings and notes; with no notes there is no notes key', async () => {
    const { deps, rooms } = makeDeps()
    const res = await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 0, layout: both }, deps)
    expect(res.isError).toBeUndefined()
    expect(json(res)).toMatchObject({ warnings: expected().warnings, notes: expected().notes })
    expect(liveDoc(rooms).content[0]!.type).toBe('paneBlock')
    const alone = json(await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 0, layout: lone }, deps))
    expect(alone.warnings).toEqual([])
    expect('notes' in alone).toBe(false)
  })

  it('edit_page places it and returns warnings and notes; with none, neither key', async () => {
    const { deps, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [pane(both)] }, deps)
    expect(res.isError).toBeUndefined()
    expect(json(res)).toMatchObject({ warnings: expected().warnings, notes: expected().notes })
    expect(liveDoc(rooms).content[0]!.type).toBe('paneBlock')
    const alone = json(await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [pane(lone)] }, deps))
    expect('warnings' in alone).toBe(false)
    expect('notes' in alone).toBe(false)
  })

  it('create_page creates it and returns warnings and notes', async () => {
    const { deps } = makeDeps()
    const res = await createPageTool(ctxA, { team: A, locale: 'fr', title: 'X', slug: 'x', blocks: [pane(both)] }, deps)
    expect(res.isError).toBeUndefined()
    expect(json(res)).toMatchObject({ warnings: expected().warnings, notes: expected().notes })
    expect(deps.pages.createPageForMcp).toHaveBeenCalledTimes(1)
  })

  it('four calendars in one row are placed, not refused', async () => {
    const { deps, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [pane(split('calendar', 'calendar', 'calendar', 'calendar'))] }, deps)
    expect(res.isError).toBeUndefined()
    expect(json(res).notes).toHaveLength(3)
    expect(liveDoc(rooms).content[0]!.type).toBe('paneBlock')
  })
})
