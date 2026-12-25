/**
 * #4743 T2 + T3 — Throw away resets one locale's live room to the saved page,
 * and only for someone who may edit pages.
 *
 * T2 runs the real reset on a real Y.Doc that was first seeded the way the
 * editor and the MCP tools seed a room (`seedYFragment`) — the trap where a
 * re-seed leaves the page empty is covered. The handler runs for real with the
 * real `getStoredPageContentForMcp`; drizzle is a recorder that refuses writes,
 * `updateCollabRoomDoc` is captured and applies the mutation to a real doc.
 * `requireCan()` is the stand-in from ./stubs/team-auth (the real one is proven
 * in crouton-auth's tests). The real room writer is proven in crouton-collab's
 * collab-server-doc tests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as Y from 'yjs'
import { seedYFragment, tiptapToYFragment, yFragmentToTiptap } from '@fyit/crouton-collab/shared/tiptap-yjs'

const h = vi.hoisted(() => {
  const g = globalThis as any
  g.defineEventHandler = (fn: any) => fn
  g.getRouterParam = (event: any, name: string) => event?.__params?.[name]
  g.readBody = async (event: any) => event?.__body
  g.createError = (err: any) => Object.assign(new Error(err?.statusText || 'error'), err)
  const h: any = {
    role: 'admin' as string,
    outsider: false,
    rows: [] as any[],
    dbWrites: [] as string[],
    roomCalls: [] as any[],
    rooms: new Map<string, any>(),
    roomError: null as string | null,
    stub: null as null | { asked: string[] },
    ctx: () => {
      if (h.outsider) throw Object.assign(new Error('Not a member'), { status: 403 })
      return { team: { id: 'team_1' }, user: { id: 'u1' }, membership: { role: h.role } }
    }
  }
  return h
})

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...a: any[]) => ({ op: 'and', a })
}))
vi.mock('../collections/pages/server/database/schema', () => ({
  pagesPages: { id: 'id', teamId: 'teamId', translations: 'translations' }
}))
vi.mock('../collections/pages/server/database/queries', () => ({
  createPagesPage: async () => { h.dbWrites.push('create'); throw new Error('no writes') },
  reorderSiblingsPagesPages: async () => { h.dbWrites.push('reorder'); throw new Error('no writes') }
}))
vi.mock('@fyit/crouton-auth/server/utils/team-auth', async () => {
  const { teamAuthStub } = await import('./stubs/team-auth')
  const stub = teamAuthStub(h.ctx)
  h.stub = stub
  return stub.module
})
// Nitro auto-imports in the app (collab's server util + the one ./module.ts adds)
;(globalThis as any).updateCollabRoomDoc = async (ref: any, mutate: (doc: any) => void) => {
  h.roomCalls.push(ref)
  if (h.roomError) return { doc: null, error: h.roomError }
  const doc = h.rooms.get(`${ref.teamId}:${ref.roomId}`)
  doc.transact(() => mutate(doc))
  return { doc, error: null }
}
;(globalThis as any).tiptapToYFragment = tiptapToYFragment

import { resetLiveFragment } from '../server-collab/reset-live'
import handler from '../server-collab/discard-live.post'

const para = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const doc = (...content: unknown[]) => ({ type: 'doc', content })
const SAVED_EN = doc(para('Saved'))
const SAVED_NL = doc(para('Opgeslagen'))

/** A live room seeded from the saved page the way the editor does, then edited. */
function editedRoom(): Y.Doc {
  const ydoc = new Y.Doc()
  seedYFragment(ydoc, 'content-en', SAVED_EN)
  seedYFragment(ydoc, 'content-nl', SAVED_NL)
  // A typed edit plus a Claude-style added block
  tiptapToYFragment(doc(para('Unsaved paragraph')), ydoc.getXmlFragment('content-en'))
  tiptapToYFragment(doc(para('Niet opgeslagen')), ydoc.getXmlFragment('content-nl'))
  return ydoc
}

const json = (ydoc: Y.Doc, name: string) => yFragmentToTiptap(ydoc.getXmlFragment(name))

function installDb() {
  const matches = (row: any, c: any): boolean =>
    !c || (c.op === 'and' ? c.a.every((x: any) => matches(row, x)) : row[c.a] === c.b)
  ;(globalThis as any).useDB = () => ({
    select: () => {
      let cond: any
      const chain: any = {
        from: () => chain,
        where: (c: any) => { cond = c; return chain },
        limit: () => chain,
        then: (res: any, rej: any) => Promise.resolve(h.rows.filter((r: any) => matches(r, cond))).then(res, rej)
      }
      return chain
    },
    update: () => { h.dbWrites.push('update'); throw new Error('no writes') },
    insert: () => { h.dbWrites.push('insert'); throw new Error('no writes') },
    delete: () => { h.dbWrites.push('delete'); throw new Error('no writes') }
  })
}

const call = (pageId: string, locale: string) => (handler as any)({ __params: { id: 'team_1', pageId }, __body: { locale } })

let roomP: Y.Doc
let roomOther: Y.Doc

beforeEach(() => {
  h.role = 'admin'
  h.outsider = false
  h.roomError = null
  h.dbWrites = []
  h.roomCalls = []
  h.stub!.asked.length = 0
  h.rows = [
    { id: 'P', teamId: 'team_1', translations: { en: { content: JSON.stringify(SAVED_EN) }, nl: { content: JSON.stringify(SAVED_NL) } } },
    { id: 'Q', teamId: 'team_1', translations: { en: { content: JSON.stringify(doc(para('Q saved'))) } } },
    { id: 'X', teamId: 'team_2', translations: { en: { content: JSON.stringify(doc(para('Other team'))) } } }
  ]
  roomP = editedRoom()
  roomOther = editedRoom()
  h.rooms = new Map([['team_1:pagesPages-P', roomP], ['team_1:pagesPages-Q', roomOther]])
  installDb()
})

describe('resetLiveFragment (#4743 T2)', () => {
  it('a room seeded with the saved content and then edited ends exactly at the saved content', () => {
    const ydoc = editedRoom()
    expect(json(ydoc, 'content-en')).not.toEqual(SAVED_EN)
    ydoc.transact(() => resetLiveFragment('content-en', SAVED_EN)(ydoc))
    expect(json(ydoc, 'content-en')).toEqual(SAVED_EN)
  })

  it('leaves every other fragment alone', () => {
    const ydoc = editedRoom()
    const nlBefore = json(ydoc, 'content-nl')
    resetLiveFragment('content-en', SAVED_EN)(ydoc)
    expect(json(ydoc, 'content-nl')).toEqual(nlBefore)
  })

  it('no saved content → the fragment is emptied', () => {
    const ydoc = editedRoom()
    resetLiveFragment('content-en', null)(ydoc)
    expect(json(ydoc, 'content-en')).toEqual({ type: 'doc', content: [] })
  })

  it('reaches another peer of the room (the update a broadcast carries)', () => {
    const ydoc = editedRoom()
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc))
    const before = Y.encodeStateVector(ydoc)
    ydoc.transact(() => resetLiveFragment('content-en', SAVED_EN)(ydoc))
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc, before))
    expect(json(peer, 'content-en')).toEqual(SAVED_EN)
  })
})

describe('POST discard-live — throw away on page P, locale L (#4743 T2)', () => {
  it('resets only P/L of the caller\'s team to the saved content, never writes the record', async () => {
    const nlBefore = json(roomP, 'content-nl')
    const otherBefore = json(roomOther, 'content-en')

    await expect(call('P', 'en')).resolves.toEqual({ data: { pageId: 'P', locale: 'en' }, error: null })

    expect(json(roomP, 'content-en')).toEqual(SAVED_EN)
    expect(json(roomP, 'content-nl')).toEqual(nlBefore)
    expect(json(roomOther, 'content-en')).toEqual(otherBefore)
    expect(h.roomCalls).toEqual([{ teamId: 'team_1', roomType: 'pagesPages', roomId: 'pagesPages-P', actorId: 'user:u1' }])
    expect(h.dbWrites).toEqual([])
    expect(h.stub!.asked).toEqual(['pages:edit'])
  })

  it('the owner passes too, for another locale', async () => {
    h.role = 'owner'
    await expect(call('P', 'nl')).resolves.toMatchObject({ data: { locale: 'nl' } })
    expect(json(roomP, 'content-nl')).toEqual(SAVED_NL)
  })

  it('no locale → 400, nothing touched', async () => {
    await expect(call('P', '')).rejects.toMatchObject({ status: 400 })
    expect(h.roomCalls).toEqual([])
  })

  it('live editing not available → 503 with the room writer\'s message', async () => {
    h.roomError = 'live editing needs collab ("collab": true)'
    await expect(call('P', 'en')).rejects.toMatchObject({ status: 503, statusText: h.roomError })
    expect(h.dbWrites).toEqual([])
  })
})

describe('POST discard-live — a page stored as HTML (#5697 T1)', () => {
  it('refuses with 409 carrying the stored text; the live copy is left as it was', async () => {
    h.rows[0].translations.en.content = '<p>Old stored text</p>'
    const before = json(roomP, 'content-en')
    await expect(call('P', 'en')).rejects.toMatchObject({
      status: 409,
      data: { locale: 'en', content: '<p>Old stored text</p>' }
    })
    expect(json(roomP, 'content-en')).toEqual(before)
    expect(h.roomCalls).toEqual([])
    expect(h.dbWrites).toEqual([])
  })

  it('plain text is refused the same way', async () => {
    h.rows[0].translations.en.content = 'Just words'
    await expect(call('P', 'en')).rejects.toMatchObject({ status: 409, data: { content: 'Just words' } })
    expect(h.roomCalls).toEqual([])
  })

  it('no stored text still empties the live copy, as before', async () => {
    h.rows[0].translations.en.content = ''
    await expect(call('P', 'en')).resolves.toEqual({ data: { pageId: 'P', locale: 'en' }, error: null })
    expect(json(roomP, 'content-en')).toEqual({ type: 'doc', content: [] })
  })
})

describe('POST discard-live — refused without edit access, nothing changes (#4743 T3)', () => {
  it('a plain member (no pages:edit) → 403', async () => {
    h.role = 'member'
    const before = json(roomP, 'content-en')
    await expect(call('P', 'en')).rejects.toMatchObject({ status: 403 })
    expect(h.roomCalls).toEqual([])
    expect(h.dbWrites).toEqual([])
    expect(json(roomP, 'content-en')).toEqual(before)
  })

  it('someone outside the team → 403', async () => {
    h.outsider = true
    await expect(call('P', 'en')).rejects.toMatchObject({ status: 403 })
    expect(h.roomCalls).toEqual([])
    expect(h.dbWrites).toEqual([])
  })

  it('a page from another team → 404', async () => {
    await expect(call('X', 'en')).rejects.toMatchObject({ status: 404 })
    expect(h.roomCalls).toEqual([])
    expect(h.dbWrites).toEqual([])
  })
})
