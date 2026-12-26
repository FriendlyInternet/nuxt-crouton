/**
 * #3982 / #4097 — Rule A + B, tool side. The team lookups, the page source and the
 * room are fakes with the real contracts (team by id or slug; `canEditPages` =
 * admin/owner; team-scoped page lookup; a room doc that `mutate` edits); the real
 * converter (crouton-collab shared/tiptap-yjs) runs inside them. The real team
 * wiring is covered by mcpPagesTeamLookup.test.ts and crouton-auth's
 * team-utils.test.ts, the real room helper by crouton-collab's
 * collabServerDoc.test.ts and the real page source by crouton-pages'
 * page-live-source.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as Y from 'yjs'
import { tiptapToYFragment, yFragmentToTiptap } from '@fyit/crouton-collab/shared/tiptap-yjs'
import { checkLayoutForPlacement } from '@fyit/crouton-layout/app/utils/layout-placement-check'
import {
  listTeamsTool,
  listPagesTool,
  readPageTool,
  editPageTool,
  addLayoutTool,
  listLayoutBlocksTool,
  UNREADABLE_PAGE_NOTE,
  type PagesToolDeps
} from '../server/mcp-pages/lib/tools'

/** The signed-in user (no team: the team is a tool argument). */
const ctxA = { userId: 'user_1', tokenId: 'tok1' }
const A = 'team-a'
const heading = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] })
const storedHome = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Video here' }] }] }

const pages = [
  { id: 'pA', teamId: 'team_A', content: JSON.stringify(storedHome) },
  { id: 'pB', teamId: 'team_B', content: JSON.stringify(storedHome) },
  { id: 'pZ', teamId: 'team_Z', content: JSON.stringify(storedHome) }
]

/** #5729: stored HTML, stored plain text that parses to a number, and a truly empty page (readable by id, not listed, so list_pages stays as above). */
const oddPages = [
  { id: 'pH', teamId: 'team_A', content: '<p>Old</p>' },
  { id: 'pN', teamId: 'team_A', content: '2024' },
  { id: 'pE', teamId: 'team_A', content: '' }
]

/** Mirrors crouton-pages' storedContent (#5697): '' → null; non-JSON → null + unreadable; JSON that is not a doc object → value + unreadable. */
const NOT_JSON = Symbol('not json')
function parseOrNotJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return NOT_JSON
  }
}
const isDocObject = (v: unknown) => (v as { type?: unknown } | null)?.type === 'doc'
function storedFor(id: string, locale: string, raw: string) {
  if (raw === '') return { id, locale, content: null }
  const parsed = parseOrNotJson(raw)
  if (isDocObject(parsed)) return { id, locale, content: parsed }
  return { id, locale, content: parsed === NOT_JSON ? null : parsed, unreadable: true as const }
}

/** team_A: user_1 is admin · team_B: not a member · team_Z: plain member. */
const teams = [
  { id: 'team_A', slug: 'team-a', name: 'Team A' },
  { id: 'team_B', slug: 'team-b', name: 'Team B' },
  { id: 'team_Z', slug: 'team-z', name: 'Team Z' }
]
const roles: Record<string, Record<string, string>> = {
  user_1: { team_A: 'admin', team_Z: 'member' }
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
  const deps: PagesToolDeps = {
    teams: {
      findTeam: vi.fn(async (x: string) => teams.find(t => t.id === x) ?? teams.find(t => t.slug === x) ?? null),
      canEditPages: vi.fn(async (teamId: string, userId: string) => ['admin', 'owner'].includes(roles[userId]?.[teamId] ?? '')),
      listUserTeams: vi.fn(async (userId: string) => teams
        .filter(t => roles[userId]?.[t.id])
        .map(t => ({ ...t, role: roles[userId]![t.id]! })))
    },
    pages: {
      listTeamPagesForMcp: vi.fn(async (teamId: string) => pages.filter(p => p.teamId === teamId).map(p => ({ id: p.id }))),
      getStoredPageContentForMcp: vi.fn(async (teamId: string, pageId: string, locale: string) => {
        const p = [...pages, ...oddPages].find(x => x.id === pageId && x.teamId === teamId)
        return p ? storedFor(p.id, locale, p.content) : null
      }),
      // create_page has its own suite (mcpPagesCreate.test.ts); unused here
      createPageForMcp: vi.fn(async () => ({ data: null, error: null }))
    },
    room,
    registry: {
      'calendar': { id: 'calendar', name: 'Calendar', minWidth: 500 },
      'bookings-list': { id: 'bookings-list', name: 'Bookings', minWidth: 320, configSchema: [{ name: 'limit' }] }
    },
    checkLayout: checkLayoutForPlacement,
    defaultLocale: 'fr',
    pageTypes: ['pages:regular']
  }
  return { deps, room, rooms }
}

const json = (res: any) => JSON.parse(res.content[0].text)
const calendarBesideBookings = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [
    { type: 'leaf', blockId: 'calendar', defaultSize: 50 },
    { type: 'leaf', blockId: 'bookings-list', defaultSize: 50 }
  ] }
}

// Rule B witnesses: nothing may call $fetch or write through useDB
const fetchSpy = vi.fn()
const writes = { update: vi.fn(), insert: vi.fn(), delete: vi.fn() }

beforeEach(() => {
  vi.stubGlobal('$fetch', fetchSpy)
  vi.stubGlobal('useDB', () => ({ ...writes, select: vi.fn() }))
  fetchSpy.mockClear()
  writes.update.mockClear()
  writes.insert.mockClear()
  writes.delete.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

function expectNoRecordWrites() {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(writes.update).not.toHaveBeenCalled()
  expect(writes.insert).not.toHaveBeenCalled()
  expect(writes.delete).not.toHaveBeenCalled()
}

function expectNoPageOrRoom(deps: PagesToolDeps, room: ReturnType<typeof makeDeps>['room']) {
  expect(deps.pages.listTeamPagesForMcp).not.toHaveBeenCalled()
  expect(deps.pages.getStoredPageContentForMcp).not.toHaveBeenCalled()
  expect(room.readCollabRoomDoc).not.toHaveBeenCalled()
  expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
}

describe('Rule A — the team is a tool argument, checked with canEditPages', () => {
  // covers: T2
  it('list_teams lists exactly the user\'s teams, each with canEditPages', async () => {
    const { deps, room } = makeDeps()
    expect(json(await listTeamsTool(ctxA, deps))).toEqual([
      { id: 'team_A', slug: 'team-a', name: 'Team A', role: 'admin', canEditPages: true },
      { id: 'team_Z', slug: 'team-z', name: 'Team Z', role: 'member', canEditPages: false }
    ])
    expect(deps.teams.listUserTeams).toHaveBeenCalledWith('user_1')
    expectNoPageOrRoom(deps, room)
  })

  // covers: T2
  it('list_pages { team } (admin) lists only that team\'s pages, by slug or id', async () => {
    const { deps } = makeDeps()
    expect(json(await listPagesTool(ctxA, { team: 'team-a' }, deps))).toEqual([{ id: 'pA' }])
    expect(json(await listPagesTool(ctxA, { team: 'team_A' }, deps))).toEqual([{ id: 'pA' }])
    expect(deps.teams.canEditPages).toHaveBeenCalledWith('team_A', 'user_1')
  })

  // covers: T3
  it('a team the user is not in, or only a plain member of, is refused before any page or room dep', async () => {
    for (const team of ['team-b', 'team-z', 'team_B', 'team_Z', 'unknown-team', '']) {
      const { deps, room } = makeDeps()
      for (const res of [
        await listPagesTool(ctxA, { team }, deps),
        await readPageTool(ctxA, { team, pageId: 'pB', locale: 'fr' }, deps),
        await editPageTool(ctxA, { team, pageId: 'pZ', locale: 'fr', action: 'insert', index: 0, blocks: [heading('x')] }, deps),
        await addLayoutTool(ctxA, { team, pageId: 'pZ', locale: 'fr', index: 0, layout: calendarBesideBookings }, deps)
      ]) {
        expect(res.isError, team).toBe(true)
        expect(res.content[0]!.text, team).toBe('pas accès aux pages de cette équipe')
      }
      expectNoPageOrRoom(deps, room)
    }
  })

  // covers: T3
  it('another team\'s page under the user\'s own team is "page not found" and no room is touched', async () => {
    const { deps, room } = makeDeps()
    for (const res of [
      await readPageTool(ctxA, { team: A, pageId: 'pB', locale: 'fr' }, deps),
      await editPageTool(ctxA, { team: A, pageId: 'pB', locale: 'fr', action: 'insert', index: 0, blocks: [heading('x')] }, deps),
      await addLayoutTool(ctxA, { team: A, pageId: 'pB', locale: 'fr', index: 0, layout: calendarBesideBookings }, deps)
    ]) {
      expect(res.isError).toBe(true)
      expect(res.content[0]!.text).toBe('page not found')
    }
    expect(room.readCollabRoomDoc).not.toHaveBeenCalled()
    expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
  })

  // covers: T3
  it('a stray teamId argument is ignored: the room call carries the checked team\'s id', async () => {
    const { deps, room } = makeDeps()
    const args = { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 1, blocks: [heading('x')], teamId: 'team_B' } as any
    const res = await editPageTool(ctxA, args, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.pages.getStoredPageContentForMcp).toHaveBeenCalledWith('team_A', 'pA', 'fr')
    expect(room.updateCollabRoomDoc.mock.calls[0]![0]).toMatchObject({ teamId: 'team_A', roomId: 'pagesPages-pA' })
  })

  // covers: T3
  it('no ctx → error and no deps called', async () => {
    const { deps, room } = makeDeps()
    for (const res of [
      await listTeamsTool(undefined, deps),
      await listPagesTool(undefined, { team: A }, deps),
      await readPageTool(undefined, { team: A, pageId: 'pA', locale: 'fr' }, deps),
      await editPageTool(undefined, { team: A, pageId: 'pA', locale: 'fr', action: 'delete', index: 0 }, deps),
      await addLayoutTool(undefined, { team: A, pageId: 'pA', locale: 'fr', index: 0, layout: calendarBesideBookings }, deps),
      listLayoutBlocksTool(undefined, deps)
    ]) {
      expect(res.isError).toBe(true)
      expect(res.content[0]!.text).toBe('Pas accès : connectez-vous via <origin>/mcp')
    }
    expect(deps.teams.findTeam).not.toHaveBeenCalled()
    expect(deps.teams.listUserTeams).not.toHaveBeenCalled()
    expectNoPageOrRoom(deps, room)
  })
})

// covers: T2
describe('Rule B — edits go into the live room only', () => {
  it('edit_page seeds an empty room from the stored page, inserts, and writes no record', async () => {
    const { deps, room, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 1, blocks: [heading('Under the video')] }, deps)
    expect(res.isError).toBeUndefined()
    expect(room.updateCollabRoomDoc).toHaveBeenCalledTimes(1)
    expect(room.updateCollabRoomDoc.mock.calls[0]![0]).toEqual({ teamId: 'team_A', roomType: 'pagesPages', roomId: 'pagesPages-pA', actorId: 'mcp:tok1' })
    const live = yFragmentToTiptap(rooms.get('team_A:pagesPages:pagesPages-pA')!.getXmlFragment('content-fr'))
    expect(live.content).toEqual([storedHome.content[0], heading('Under the video')])
    expect(json(res).blocks.map((b: any) => b.text)).toEqual(['Video here', 'Under the video'])
    expectNoRecordWrites()
  })

  it('edit_page on a room that already has content does not re-seed', async () => {
    const { deps, rooms } = makeDeps()
    const doc = new Y.Doc()
    tiptapToYFragment({ type: 'doc', content: [heading('Typed live')] }, doc.getXmlFragment('content-fr'))
    rooms.set('team_A:pagesPages:pagesPages-pA', doc)
    await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 1, blocks: [heading('Added')] }, deps)
    expect(yFragmentToTiptap(doc.getXmlFragment('content-fr')).content).toEqual([heading('Typed live'), heading('Added')])
  })

  // #4613 T3
  it('edit_page with markdown inserts the converted blocks into the live doc', async () => {
    const { deps, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 1, markdown: '## Under the video\n\n- one\n  - two' }, deps)
    expect(res.isError).toBeUndefined()
    const live = yFragmentToTiptap(rooms.get('team_A:pagesPages:pagesPages-pA')!.getXmlFragment('content-fr'))
    expect(live.content).toEqual([
      storedHome.content[0],
      heading('Under the video'),
      { type: 'bulletList', content: [{ type: 'listItem', content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'one' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] }] }
      ] }] }
    ])
    expect(json(res).blocks.map((b: any) => b.type)).toEqual(['paragraph', 'heading', 'bulletList'])
    expectNoRecordWrites()
  })

  // #4613 T3
  it('edit_page with blocks and markdown together is refused before any room write', async () => {
    const { deps, room } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [heading('x')], markdown: '# x' }, deps)
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toBe('give blocks or markdown, not both')
    expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
  })

  it('edit_page refuses a block that is not a TipTap node, without touching the room', async () => {
    const { deps, room } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [{ type: 'doc' }] }, deps)
    expect(res.isError).toBe(true)
    expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()
  })

  it('add_layout inserts a paneBlock with the checked tree and returns its notes (warnings always present) (#5821)', async () => {
    const { deps, room, rooms } = makeDeps()
    const res = await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 1, layout: calendarBesideBookings }, deps)
    expect(res.isError).toBeUndefined()
    expect(room.updateCollabRoomDoc.mock.calls[0]![0]).toMatchObject({ roomId: 'pagesPages-pA' })
    const live = yFragmentToTiptap(rooms.get('team_A:pagesPages:pagesPages-pA')!.getXmlFragment('content-fr'))
    expect(live.content[1]).toMatchObject({ type: 'paneBlock', attrs: { height: 480, layout: { root: { type: 'split' } } } })
    expect(json(res).warnings).toEqual([])
    expect(json(res).notes).toEqual(checkLayoutForPlacement(calendarBesideBookings, deps.registry as any).notes)
    expect(json(res).notes).toHaveLength(2)
    expectNoRecordWrites()
  })

  it('add_layout refuses an unknown block without touching the room; four calendars in a row are placed with notes (#5821)', async () => {
    const { deps, room } = makeDeps()
    const bad = await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 0, layout: { renderer: 'panes', root: { type: 'leaf', blockId: 'nope' } } }, deps)
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('nope')
    expect(room.updateCollabRoomDoc).not.toHaveBeenCalled()

    const four = { renderer: 'panes', root: { type: 'split', direction: 'horizontal', children: [0, 1, 2, 3].map(() => ({ type: 'leaf', blockId: 'calendar' })) } }
    const placed = await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 0, layout: four }, deps)
    expect(placed.isError).toBeUndefined()
    expect(json(placed).notes).toHaveLength(3)
    expect(room.updateCollabRoomDoc).toHaveBeenCalledTimes(1)
  })

  it('read_page reads stored content until the room has some, then live', async () => {
    const { deps } = makeDeps()
    expect(json(await readPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr' }, deps)).source).toBe('stored')
    await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [heading('Top')] }, deps)
    const res = json(await readPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr' }, deps))
    expect(res.source).toBe('live')
    expect(res.blocks.map((b: any) => b.index)).toEqual([0, 1])
    expectNoRecordWrites()
  })

  it('list_layout_blocks lists the registry with sizing and config names', () => {
    const { deps } = makeDeps()
    expect(json(listLayoutBlocksTool(ctxA, deps))).toContainEqual(expect.objectContaining({ id: 'bookings-list', minWidth: 320, config: ['limit'] }))
  })
})

/** The presence the tool handed the room for its latest edit, built on that room doc. */
function lastPresence(room: ReturnType<typeof makeDeps>['room'], rooms: Map<string, Y.Doc>) {
  const call = room.updateCollabRoomDoc.mock.calls.at(-1)! as any[]
  const doc = rooms.get(`${call[0].teamId}:${call[0].roomType}:${call[0].roomId}`)!
  return { presence: call[2]?.presence?.(doc), doc }
}

/** Which top-level block of `fragmentName` a caret JSON resolves inside. */
function blockIndexOf(doc: Y.Doc, fragmentName: string, pos: unknown): number {
  const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(pos), doc)!
  const fragment = doc.getXmlFragment(fragmentName)
  let type: any = abs.type
  while (type.parent && type.parent !== fragment) type = type.parent
  return fragment.toArray().indexOf(type)
}

// covers: T2
describe('Claude presence sent with an edit (#4094)', () => {
  it('edit_page insert at index 2 sends a presence whose caret resolves inside block 2 of that locale', async () => {
    const { deps, room, rooms } = makeDeps()
    await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 1, blocks: [heading('one')] }, deps)
    await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 2, blocks: [heading('From Claude')] }, deps)

    const { presence, doc } = lastPresence(room, rooms)
    expect(presence).toMatchObject({
      user: { id: 'mcp:tok1', name: 'Claude', color: '#d97757' },
      fragment: 'content-fr',
      block: { index: 2, type: 'heading' }
    })
    expect(blockIndexOf(doc, 'content-fr', presence.caret.anchor)).toBe(2)
    expect(blockIndexOf(doc, 'content-fr', presence.caret.head)).toBe(2)
    // Not the other locale's fragment
    expect(doc.getXmlFragment('content-en').length).toBe(0)
    expectNoRecordWrites()
  })

  it('the clientId is stable per pages token and differs between tokens', async () => {
    const { deps, room, rooms } = makeDeps()
    await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [heading('a')] }, deps)
    const first = lastPresence(room, rooms).presence.clientId
    await editPageTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', action: 'delete', index: 0 }, deps)
    expect(lastPresence(room, rooms).presence.clientId).toBe(first)
    await editPageTool({ userId: 'user_1', tokenId: 'tok2' }, { team: A, pageId: 'pA', locale: 'fr', action: 'insert', index: 0, blocks: [heading('b')] }, deps)
    expect(lastPresence(room, rooms).presence.clientId).not.toBe(first)
    expect(Number.isSafeInteger(first)).toBe(true)
  })

  it('add_layout puts the caret at the inserted pane block', async () => {
    const { deps, room, rooms } = makeDeps()
    await addLayoutTool(ctxA, { team: A, pageId: 'pA', locale: 'fr', index: 1, layout: calendarBesideBookings }, deps)
    expect(lastPresence(room, rooms).presence.block).toEqual({ index: 1, type: 'paneBlock' })
  })
})

describe('A page stored as HTML (#5729)', () => {
  const roomKey = (pageId: string) => `team_A:pagesPages:pagesPages-${pageId}`
  const liveBlocks = (rooms: Map<string, Y.Doc>, pageId: string) => {
    const doc = rooms.get(roomKey(pageId))
    return doc ? yFragmentToTiptap(doc.getXmlFragment('content-fr')).content ?? [] : []
  }
  /** The room helper threw inside mutate: it answered { doc: null, error }, so nothing was sent (no update, no presence). */
  async function expectRefusedWithoutSending(room: ReturnType<typeof makeDeps>['room']) {
    const result = await room.updateCollabRoomDoc.mock.results.at(-1)!.value
    expect(result).toEqual({ doc: null, error: UNREADABLE_PAGE_NOTE })
  }

  // covers: T1
  it('edit_page insert, replace and delete on stored HTML with an empty live copy are refused with the note', async () => {
    const { deps, room, rooms } = makeDeps()
    const ops = [
      { action: 'insert' as const, index: 0, blocks: [heading('New')] },
      { action: 'replace' as const, index: 0, blocks: [heading('New')] },
      { action: 'delete' as const, index: 0 }
    ]
    for (const op of ops) {
      const res = await editPageTool(ctxA, { team: A, pageId: 'pH', locale: 'fr', ...op }, deps)
      expect(res.isError).toBe(true)
      expect(res.content[0]!.text).toBe(UNREADABLE_PAGE_NOTE)
      await expectRefusedWithoutSending(room)
      expect(liveBlocks(rooms, 'pH')).toEqual([])
    }
    expect(room.updateCollabRoomDoc).toHaveBeenCalledTimes(3)
    expectNoRecordWrites()
  })

  // covers: T1
  it('stored HTML with a live copy that has content reads and edits the live copy as before', async () => {
    const { deps, rooms } = makeDeps()
    const doc = new Y.Doc()
    tiptapToYFragment({ type: 'doc', content: [heading('Typed live')] }, doc.getXmlFragment('content-fr'))
    rooms.set(roomKey('pH'), doc)
    const read = json(await readPageTool(ctxA, { team: A, pageId: 'pH', locale: 'fr' }, deps))
    expect(read.source).toBe('live')
    expect(read.note).toBeUndefined()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pH', locale: 'fr', action: 'insert', index: 1, blocks: [heading('Added')] }, deps)
    expect(res.isError).toBeUndefined()
    expect(liveBlocks(rooms, 'pH')).toEqual([heading('Typed live'), heading('Added')])
  })

  // covers: T1
  it('a truly empty page (no saved text, no flag) still accepts an edit_page insert', async () => {
    const { deps, rooms } = makeDeps()
    const res = await editPageTool(ctxA, { team: A, pageId: 'pE', locale: 'fr', action: 'insert', index: 0, blocks: [heading('First')] }, deps)
    expect(res.isError).toBeUndefined()
    expect(liveBlocks(rooms, 'pE')).toEqual([heading('First')])
  })

  // covers: T2
  it('add_layout on stored HTML with an empty live copy is refused with the note', async () => {
    const { deps, room, rooms } = makeDeps()
    const res = await addLayoutTool(ctxA, { team: A, pageId: 'pH', locale: 'fr', index: 0, layout: calendarBesideBookings }, deps)
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toBe(UNREADABLE_PAGE_NOTE)
    await expectRefusedWithoutSending(room)
    expect(liveBlocks(rooms, 'pH')).toEqual([])
  })

  // covers: T3
  it('read_page on stored HTML or stored plain text "2024" gives no blocks and the note', async () => {
    const { deps } = makeDeps()
    for (const pageId of ['pH', 'pN']) {
      const res = await readPageTool(ctxA, { team: A, pageId, locale: 'fr' }, deps)
      expect(res.isError).toBeUndefined()
      const body = json(res)
      expect(body.source).toBe('stored')
      expect(body.blocks).toEqual([])
      expect(body.doc).toEqual({ type: 'doc', content: [] })
      expect(body.note).toBe(UNREADABLE_PAGE_NOTE)
    }
  })
})
