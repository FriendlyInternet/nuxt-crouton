import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { toRaw } from 'vue'
import * as Y from 'yjs'

// #5619 — the REAL useCollabConnection survives being away: a fresh token on every
// connect, offline edits sent after the reconnect, one connection at a time, and an
// immediate reconnect when the tab comes back or the browser goes back online.
// Stand-ins: the browser WebSocket, Nuxt's runtime config and $fetch (no browser or
// Nuxt app in vitest). The room is a plain Y.Doc relaying like CollabRoom does.

class FakeSocket {
  static OPEN = 1
  static CONNECTING = 0
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeSocket[] = []
  readyState = FakeSocket.CONNECTING
  binaryType = ''
  sent: unknown[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  constructor(public url: string) { FakeSocket.instances.push(this) }
  send(data: unknown) { this.sent.push(data) }
  close() { this.readyState = FakeSocket.CLOSED }
  open() { this.readyState = FakeSocket.OPEN; this.onopen?.() }
  /** The server side went away (network drop) */
  drop() { this.readyState = FakeSocket.CLOSED; this.onclose?.() }
}

const toAB = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

let fetchCount = 0
let fetchImpl: () => Promise<unknown>
const fetchMock = vi.fn(() => fetchImpl())

beforeEach(() => {
  FakeSocket.instances = []
  fetchCount = 0
  fetchImpl = async () => ({ token: `tok${++fetchCount}`, teamId: 't1' })
  fetchMock.mockClear()
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { collabWorkerUrl: 'https://w.example' } }))
  vi.stubGlobal('$fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const { useCollabConnection } = await import('../app/composables/useCollabConnection')

const make = () => useCollabConnection({ roomId: 'p1', roomType: 'pagesPages', teamId: 't1', autoConnect: false })
const binaryFrames = (s: FakeSocket) => s.sent.filter((d): d is Uint8Array => d instanceof Uint8Array)
const tokenOf = (s: FakeSocket) => new URL(s.url).searchParams.get('token')
const live = () => FakeSocket.instances.filter(s => s.readyState !== FakeSocket.CLOSED)

/** Open the socket and deliver the room's full state, like CollabRoom on accept */
function joinRoom(socket: FakeSocket, room: Y.Doc) {
  socket.open()
  socket.onmessage?.({ data: toAB(Y.encodeStateAsUpdate(room)) })
}

describe('useCollabConnection reconnect (#5619)', () => {
  it('T1 — fetches a fresh token on every connect', async () => {
    const conn = make()
    await conn.connect()
    await conn.connect()
    await conn.connect()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(FakeSocket.instances.map(tokenOf)).toEqual(['tok1', 'tok2', 'tok3'])
    conn.disconnect()
  })

  it('T2 — after a reconnect, sends exactly the edits the room lacks (never on first connect)', async () => {
    const room = new Y.Doc()
    room.getText('text').insert(0, 'hello there')

    const conn = make()
    await conn.connect()
    const first = FakeSocket.instances[0]!
    joinRoom(first, room)
    expect(conn.ydoc.getText('text').toString()).toBe('hello there')
    expect(binaryFrames(first)).toHaveLength(0)

    first.drop()
    const text = conn.ydoc.getText('text')
    text.insert(text.length, ' world')
    text.delete(6, 5)
    expect(text.toString()).toBe('hello  world')

    await conn.connect()
    const second = FakeSocket.instances[1]!
    joinRoom(second, room)

    const frames = binaryFrames(second)
    expect(frames).toHaveLength(1)
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(room))
    Y.applyUpdate(copy, frames[0]!)
    expect(copy.getText('text').toString()).toBe('hello  world')
    conn.disconnect()
  })

  it('T2b — a reconnect with no offline edits writes nothing', async () => {
    const room = new Y.Doc()
    room.getText('text').insert(0, 'hello')
    const conn = make()
    await conn.connect()
    joinRoom(FakeSocket.instances[0]!, room)
    FakeSocket.instances[0]!.drop()
    await conn.connect()
    joinRoom(FakeSocket.instances[1]!, room)
    expect(binaryFrames(FakeSocket.instances[1]!)).toHaveLength(0)
    conn.disconnect()
  })

  it('T3 — offline edits reach the other client through the room, nothing doubled', async () => {
    const room = new Y.Doc()
    room.getText('text').insert(0, 'start')
    const peers = new Set<FakeSocket>()
    // Relay like CollabRoom: apply a client's update, broadcast to the other open sockets
    const broadcast = (from: FakeSocket, update: Uint8Array) => {
      Y.applyUpdate(room, update)
      const others = [...peers].filter(p => p !== from && p.readyState === FakeSocket.OPEN)
      others.forEach(p => p.onmessage!({ data: toAB(update) }))
    }
    const relay = (socket: FakeSocket) => {
      socket.send = (data: unknown) => {
        socket.sent.push(data)
        if (data instanceof Uint8Array) broadcast(socket, data)
      }
      peers.add(socket)
      joinRoom(socket, room)
    }

    const a = make()
    const b = make()
    await a.connect()
    const a1 = FakeSocket.instances.at(-1)!
    relay(a1)
    await b.connect()
    relay(FakeSocket.instances.at(-1)!)

    // A goes offline and edits; B edits meanwhile
    peers.delete(a1)
    a1.drop()
    a.ydoc.getText('text').insert(5, ' alpha')
    b.ydoc.getText('text').insert(0, 'beta ')
    expect(b.ydoc.getText('text').toString()).not.toContain('alpha')

    await a.connect()
    relay(FakeSocket.instances.at(-1)!)

    for (const doc of [a.ydoc, b.ydoc, room]) {
      const s = doc.getText('text').toString()
      expect(s.match(/alpha/g)).toHaveLength(1)
      expect(s.match(/beta/g)).toHaveLength(1)
    }
    a.disconnect()
    b.disconnect()
  })

  it('T4 — after giving up, coming back opens a socket; both events together open one', async () => {
    vi.useFakeTimers()
    const conn = make()
    await conn.connect()
    FakeSocket.instances[0]!.drop()
    // 10 retries, every one dropped at once
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(1000 * 2 ** i)
      FakeSocket.instances.at(-1)!.drop()
    }
    expect(FakeSocket.instances).toHaveLength(11)
    expect(conn.error.value?.message).toBe('Max reconnection attempts reached')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(FakeSocket.instances).toHaveLength(11)

    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(FakeSocket.instances).toHaveLength(12)
    expect(tokenOf(FakeSocket.instances[11]!)).toBe('tok12')

    // Both events together → exactly one socket
    FakeSocket.instances[11]!.drop()
    vi.clearAllTimers()
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
    await flush()
    expect(FakeSocket.instances).toHaveLength(13)

    // After disconnect() neither event opens anything, and the listeners are gone
    const docRemove = vi.spyOn(document, 'removeEventListener')
    const winRemove = vi.spyOn(window, 'removeEventListener')
    conn.disconnect()
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(winRemove).toHaveBeenCalledWith('online', expect.any(Function))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSocket.instances).toHaveLength(13)
  })

  it('T4b — a refused token (401) sets the error and schedules no retry; coming back tries again', async () => {
    vi.useFakeTimers()
    fetchImpl = async () => { throw Object.assign(new Error('Unauthorized'), { statusCode: 401 }) }
    const conn = make()
    await conn.connect()
    expect(conn.error.value?.message).toBe('Collab token refused (401)')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(FakeSocket.instances).toHaveLength(0)

    fetchImpl = async () => ({ token: `tok${++fetchCount}`, teamId: 't1' })
    window.dispatchEvent(new Event('online'))
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(FakeSocket.instances).toHaveLength(1)
    conn.disconnect()
  })

  it('T4c — a network failure on the token request retries with backoff', async () => {
    vi.useFakeTimers()
    fetchImpl = async () => { throw new Error('network') }
    const conn = make()
    await conn.connect()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    conn.disconnect()
  })

  it('T5 — disconnect() while the token request is pending opens no socket', async () => {
    let release!: (v: unknown) => void
    fetchImpl = () => new Promise(r => { release = r })
    const conn = make()
    const p = conn.connect()
    conn.disconnect()
    release({ token: 'late', teamId: 't1' })
    await p
    expect(FakeSocket.instances).toHaveLength(0)
  })

  it('T5 — two parallel connect() calls leave exactly one live socket', async () => {
    const conn = make()
    await Promise.all([conn.connect(), conn.connect()])
    expect(live()).toHaveLength(1)
    conn.disconnect()
  })

  it('T5 — a late onclose from the old socket does not wipe the new one or schedule a retry', async () => {
    vi.useFakeTimers()
    const conn = make()
    await conn.connect()
    const old = FakeSocket.instances[0]!
    old.open()
    await conn.connect()
    const fresh = FakeSocket.instances[1]!
    fresh.open()
    old.onclose?.()
    expect(toRaw(conn.ws.value)).toBe(fresh)
    expect(conn.connected.value).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSocket.instances).toHaveLength(2)
    conn.disconnect()
  })
})
