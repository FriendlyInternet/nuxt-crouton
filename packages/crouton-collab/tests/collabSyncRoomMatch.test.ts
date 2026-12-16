/**
 * #4746 T5–T7 — the rule: a server-side signal lands in EXACTLY the room an open
 * list of that team is listening in, and in no other team's room. The browser
 * side is the real `collection-sync.client.ts` plugin (fake WebSocket only); the
 * server side is the real `signalCollectionChange`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, nextTick } from 'vue'
import * as Y from 'yjs'
import { signalCollectionChange } from '../server/utils/collabServerDoc'
import { getOrCreateRoom, clearRoom } from '../server/utils/collabRoomStore'

// Plugins call defineNuxtPlugin at import time, so it must exist before they load
;(globalThis as any).defineNuxtPlugin = (fn: any) => fn
const { default: collectionSyncPlugin, COLLECTION_SYNC_SETTLE_MS } = await import('../app/plugins/collection-sync.client')

const WORKER = 'https://w.example'
const SECRET = 'test-secret'

let sockets: FakeWebSocket[] = []
let afterEachCallbacks: Array<() => void> = []
let teamRef = ref<string | null>(null)

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = 0
  binaryType = ''
  onopen: any = null
  onmessage: any = null
  onclose: any = null
  onerror: any = null
  closed = 0
  constructor(public url: string) {
    sockets.push(this)
  }

  send() {}
  close() {
    this.closed++
    this.readyState = FakeWebSocket.CLOSED
  }
}

/** The room key a browser socket joined: the first path segment of its URL. */
function socketRoomKey(socket: FakeWebSocket): string {
  return decodeURIComponent(new URL(socket.url).pathname.split('/')[1]!)
}

/** The room key the server posted its update to. */
function serverRoomKey(fetchSpy: ReturnType<typeof vi.fn>): string {
  const update = fetchSpy.mock.calls.map(c => c[0] as string).find(u => new URL(u).pathname.endsWith('/update'))!
  return decodeURIComponent(new URL(update).pathname.split('/')[1]!)
}

function fakeWorkerFetch() {
  return vi.fn(async (input: string, init?: RequestInit) => {
    if (new URL(input).pathname.endsWith('/state')) return new Response(new Uint8Array())
    if (init?.method === 'POST') return new Response('ok')
    return new Response('Not found', { status: 404 })
  })
}

async function flush() {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise(r => setTimeout(r, 0))
  }
  // The plugin acts once the team has held for the settle time (#4777)
  await new Promise(r => setTimeout(r, COLLECTION_SYNC_SETTLE_MS + 50))
}

/**
 * Run the plugin as Nuxt does: setup, then `app:mounted` (where it reads the session,
 * #4429), then wait for its dynamic import of the sync code.
 */
async function startPlugin() {
  const hooks: Record<string, Array<() => unknown>> = {}
  const nuxtApp = {
    hook: vi.fn((name: string, fn: () => unknown) => { (hooks[name] ||= []).push(fn) }),
    callHook: vi.fn(),
    payload: { data: {} },
    runWithContext: (fn: () => unknown) => fn()
  }
  ;(collectionSyncPlugin as any)(nuxtApp)
  for (const fn of hooks['app:mounted'] ?? []) fn()
  await vi.dynamicImportSettled()
  return nuxtApp
}

function navigate(teamId: string) {
  teamRef.value = teamId
  for (const cb of afterEachCallbacks) cb()
}

beforeEach(() => {
  sockets = []
  afterEachCallbacks = []
  teamRef = ref<string | null>(null)
  vi.stubEnv('DEV', false)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { collabWorkerUrl: WORKER } }))
  // The token endpoint answers with the canonical id it was asked about
  vi.stubGlobal('$fetch', vi.fn(async (_url: string, opts: { query: { teamId: string } }) => ({ token: 'tok', teamId: opts.query.teamId })))
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal('useTeamContext', () => ({ teamId: teamRef }))
  vi.stubGlobal('useSession', () => ({ isAuthenticated: ref(true) }))
  vi.stubGlobal('useRouter', () => ({ afterEach: (cb: () => void) => afterEachCallbacks.push(cb) }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('server signal ↔ browser sync room (#4746)', () => {
  // covers: T5
  it('the room the real plugin joins is the room the server signals', async () => {
    teamRef.value = 'seed:org:test1'
    await startPlugin()
    await flush()
    expect(sockets).toHaveLength(1)

    const fetchSpy = fakeWorkerFetch()
    const out = await signalCollectionChange('seed:org:test1', 'pagesPages', { workerUrl: WORKER, secret: SECRET, fetch: fetchSpy as never })
    expect(out).toEqual({ signalled: true, error: null })

    expect(serverRoomKey(fetchSpy)).toBe(socketRoomKey(sockets[0]!))
    expect(socketRoomKey(sockets[0]!)).toBe('seed:org:test1:sync:team:seed:org:test1:sync')
  })

  // covers: T6
  it('a signal for team B never reaches team A\'s room (worker mode)', async () => {
    teamRef.value = 'seed:org:test1'
    await startPlugin()
    await flush()

    const fetchSpy = fakeWorkerFetch()
    await signalCollectionChange('seed:org:test2', 'pagesPages', { workerUrl: WORKER, secret: SECRET, fetch: fetchSpy as never })
    const keys = fetchSpy.mock.calls.map(c => decodeURIComponent(new URL(c[0] as string).pathname.split('/')[1]!))
    expect(keys.every(k => k === 'seed:org:test2:sync:team:seed:org:test2:sync')).toBe(true)
    expect(keys).not.toContain(socketRoomKey(sockets[0]!))
  })

  // covers: T6
  it('a signal for team B leaves team A\'s in-process room alone (local mode)', async () => {
    clearRoom('sync', 'team_A:team:team_A:sync')
    const roomA = getOrCreateRoom('sync', 'team_A:team:team_A:sync')
    const send = vi.fn()
    roomA.peers.add({ send })

    await signalCollectionChange('team_B', 'pagesPages', { workerUrl: null, allowLocal: true })

    expect(roomA.doc.getMap<number>('versions').get('pagesPages') ?? 0).toBe(0)
    expect(send).not.toHaveBeenCalled()
    clearRoom('sync', 'team_B:team:team_B:sync')
  })

  // covers: T7
  it('the browser room follows the team: a wrong first id, then each team switch, moves it', async () => {
    teamRef.value = 'admin'
    await startPlugin()
    await flush()
    expect(sockets).toHaveLength(1)
    expect(socketRoomKey(sockets[0]!)).toBe('admin:sync:team:admin:sync')

    navigate('seed:org:test1')
    await flush()
    expect(sockets).toHaveLength(2)
    const fetch1 = fakeWorkerFetch()
    await signalCollectionChange('seed:org:test1', 'pagesPages', { workerUrl: WORKER, secret: SECRET, fetch: fetch1 as never })
    expect(socketRoomKey(sockets[1]!)).toBe(serverRoomKey(fetch1))

    navigate('seed:org:test2')
    await flush()
    expect(sockets).toHaveLength(3)
    expect(socketRoomKey(sockets[2]!)).toBe('seed:org:test2:sync:team:seed:org:test2:sync')
  })

  it('a navigation that keeps the same team opens no new socket', async () => {
    teamRef.value = 'seed:org:test1'
    await startPlugin()
    await flush()
    navigate('seed:org:test1')
    await flush()
    expect(sockets).toHaveLength(1)
  })

  it('a remote versions bump in the joined room fires crouton:remoteChange', async () => {
    teamRef.value = 'seed:org:test1'
    const nuxtApp = await startPlugin()
    await flush()
    const socket = sockets[0]!
    socket.readyState = FakeWebSocket.OPEN
    socket.onopen?.()

    const server = new Y.Doc()
    server.getMap<number>('versions').set('pagesPages', 1)
    const update = Y.encodeStateAsUpdate(server)
    socket.onmessage({ data: update.buffer.slice(update.byteOffset, update.byteOffset + update.byteLength) })
    await new Promise(r => setTimeout(r, 400))

    expect(nuxtApp.callHook).toHaveBeenCalledWith('crouton:remoteChange', { collection: 'pagesPages' })
  })
})
