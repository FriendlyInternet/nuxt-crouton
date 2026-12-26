// @vitest-environment node
/**
 * #5815 T4 — listCollabRoomStates: one signed POST to <worker>/_crouton/rooms,
 * decoded states on 200, `available:false` (never a throw, never an empty list)
 * for anything else; local dev reads collabRoomStore.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import * as Y from 'yjs'
import { listCollabRoomStates, COLLAB_NOT_LIVE_ERROR } from '../server/utils/collabServerDoc'
import { getOrCreateRoom, clearRoom } from '../server/utils/collabRoomStore'
import { verifyInternalRequest } from '../server/utils/internalSignature'

const SECRET = 'test-secret'
const ref = { teamId: 'team_A', roomType: 'pagesPages' }
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))

// covers: T4
describe('listCollabRoomStates — worker mode', () => {
  it('signs one POST to /_crouton/rooms and decodes the states', async () => {
    const seen: { url: string, init: RequestInit }[] = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return Response.json({ rooms: [{ roomId: 'pagesPages-p1', updatedAt: 42, state: b64(new Uint8Array([1, 2, 3])) }], truncated: true })
    })
    const out = await listCollabRoomStates(ref, { workerUrl: 'wss://collab.test/', secret: SECRET, fetch: fetchMock as never })

    expect(seen).toHaveLength(1)
    expect(seen[0].url).toBe('https://collab.test/_crouton/rooms')
    expect(seen[0].init.method).toBe('POST')
    const headers = seen[0].init.headers as Record<string, string>
    const body = seen[0].init.body as string
    expect(JSON.parse(body)).toEqual({ purpose: 'list-rooms', teamId: 'team_A', roomType: 'pagesPages' })
    expect(await verifyInternalRequest(SECRET, headers['x-crouton-timestamp'], headers['x-crouton-signature'], body)).toBe(true)

    expect(out.available).toBe(true)
    if (!out.available) return
    expect(out.truncated).toBe(true)
    expect(out.rooms).toHaveLength(1)
    expect(out.rooms[0].roomId).toBe('pagesPages-p1')
    expect(out.rooms[0].updatedAt).toBe(42)
    expect(out.rooms[0].state).toBeInstanceOf(Uint8Array)
    expect(Array.from(out.rooms[0].state)).toEqual([1, 2, 3])
  })

  for (const status of [400, 401, 500]) {
    it(`a ${status} answer is not available`, async () => {
      const fetchMock = vi.fn(async () => new Response('no', { status }))
      const out = await listCollabRoomStates(ref, { workerUrl: 'https://collab.test', secret: SECRET, fetch: fetchMock as never })
      expect(out).toEqual({ available: false, reason: `collab worker answered ${status}` })
    })
  }

  it('a thrown fetch is not available and does not throw', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('network down') })
    const out = await listCollabRoomStates(ref, { workerUrl: 'https://collab.test', secret: SECRET, fetch: fetchMock as never })
    expect(out).toEqual({ available: false, reason: 'network down' })
  })

  it('no worker URL and not local is not available', async () => {
    const out = await listCollabRoomStates(ref, { workerUrl: null, allowLocal: false })
    expect(out).toEqual({ available: false, reason: COLLAB_NOT_LIVE_ERROR })
  })
})

describe('listCollabRoomStates — local mode', () => {
  afterEach(() => {
    clearRoom('pagesPages', 'team_A:pagesPages-p1')
    clearRoom('pagesPages', 'team_AB:pagesPages-p2')
    clearRoom('sync', 'team_A:team:team_A:sync')
  })

  it('returns only team_A\'s pagesPages rooms', async () => {
    getOrCreateRoom('pagesPages', 'team_A:pagesPages-p1').doc.getMap('m').set('k', 'v')
    getOrCreateRoom('pagesPages', 'team_AB:pagesPages-p2')
    getOrCreateRoom('sync', 'team_A:team:team_A:sync')

    const out = await listCollabRoomStates(ref, { workerUrl: null, allowLocal: true })
    expect(out.available).toBe(true)
    if (!out.available) return
    expect(out.truncated).toBe(false)
    expect(out.rooms.map(r => r.roomId)).toEqual(['pagesPages-p1'])
    expect(out.rooms[0].updatedAt).toBeNull()
    const doc = new Y.Doc()
    Y.applyUpdate(doc, out.rooms[0].state)
    expect(doc.getMap('m').get('k')).toBe('v')
  })
})
