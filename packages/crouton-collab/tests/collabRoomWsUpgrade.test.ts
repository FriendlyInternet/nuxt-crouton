// @vitest-environment node
/**
 * #4907 — the /ws upgrade splits the WebSocketPair: the room keeps pair[1]
 * (handed to handleSession) and the 101 response hands pair[0] to the client.
 *
 * Runs the real CollabRoom fetch handler. Node has no WebSocketPair, and its
 * Response rejects status 101, so both are stubbed as globals.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { CollabRoom } from '../server/durable-objects/CollabRoom'
import { signCollabToken } from '../server/utils/collabToken'

const SECRET = 'test-secret'
const ROOM_KEY = 'team_A:pagesPages:pagesPages-p1'

function makeRoom() {
  const store = new Map<string, unknown>()
  const state = {
    storage: {
      get: async (k: string) => store.get(k),
      put: async (k: string, v: unknown) => { store.set(k, v) }
    },
    blockConcurrencyWhile: (fn: () => Promise<void>) => fn()
  }
  const env = {
    COLLAB_TOKEN_SECRET: SECRET,
    DB: { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) }
  }
  return new CollabRoom(state as never, env as never)
}

class FakeSocket {
  readyState = 1
  sent: unknown[] = []
  listeners: Record<string, ((e: any) => void)[]> = {}
  accept() {}
  send(data: unknown) { this.sent.push(data) }
  addEventListener(type: string, cb: (e: any) => void) { (this.listeners[type] ??= []).push(cb) }
  emit(type: string, e: unknown = {}) { for (const cb of this.listeners[type] ?? []) cb(e) }
}

async function url(path: string) {
  const params = new URLSearchParams({ roomKey: ROOM_KEY })
  params.set('token', await signCollabToken({ userId: 'mcp:tok1', teamId: 'team_A', room: ROOM_KEY }, SECRET))
  return `https://collab.test${path}?${params}`
}

describe('CollabRoom /ws upgrade', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  // covers: T4
  it('keeps pair[1] for the room and hands pair[0] to the client in a 101 response', async () => {
    let last: any
    vi.stubGlobal('WebSocketPair', class {
      0 = new FakeSocket()
      1 = new FakeSocket()
      constructor() { last = this }
    })

    const room = makeRoom()
    const spy = vi.spyOn(room as any, 'handleSession')
    const request = new Request(await url('/ws'))

    vi.stubGlobal('Response', class {
      constructor(public body: unknown, public init: any) {}
    })

    const res: any = await room.fetch(request)

    expect(last).toBeDefined()
    expect(last[0]).not.toBe(last[1])
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]![0]).toBe(last[1])
    expect(res.init.status).toBe(101)
    expect(res.init.webSocket).toBe(last[0])
  })
})
