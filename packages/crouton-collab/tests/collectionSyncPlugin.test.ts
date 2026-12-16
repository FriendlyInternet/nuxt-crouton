/**
 * #4777 — the collection-sync plugin follows the team context and only acts once
 * the team has settled. Runs the real `collection-sync.client.ts` plugin, the real
 * `useCollectionSyncSignal` and the real `@vueuse/core`; only the WebSocket, the
 * token endpoint and the Nuxt globals are faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, nextTick } from 'vue'

// Plugins call defineNuxtPlugin at import time, so it must exist before they load
;(globalThis as any).defineNuxtPlugin = (fn: any) => fn
const { default: collectionSyncPlugin, COLLECTION_SYNC_SETTLE_MS } = await import('../app/plugins/collection-sync.client')

const WORKER = 'https://w.example'

let sockets: FakeWebSocket[] = []
let teamRef = ref<string | null | undefined>(undefined)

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

function roomKey(socket: FakeWebSocket): string {
  return decodeURIComponent(new URL(socket.url).pathname.split('/')[1]!)
}

/** Let promises (token fetch → socket) resolve without moving the clock much. */
async function tick() {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await vi.advanceTimersByTimeAsync(0)
  }
}

/** Wait past the settle time, then let the connect finish. */
async function settle() {
  await vi.advanceTimersByTimeAsync(COLLECTION_SYNC_SETTLE_MS + 50)
  await tick()
}

/** Change the team and let reactivity run, staying well inside the settle time. */
async function setTeam(id: string | undefined) {
  teamRef.value = id
  await nextTick()
  await vi.advanceTimersByTimeAsync(50)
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

beforeEach(() => {
  vi.useFakeTimers()
  sockets = []
  teamRef = ref<string | null | undefined>(undefined)
  vi.stubEnv('DEV', false)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { collabWorkerUrl: WORKER } }))
  vi.stubGlobal('$fetch', vi.fn(async (_url: string, opts: { query: { teamId: string } }) => ({ token: 'tok', teamId: opts.query.teamId })))
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal('useTeamContext', () => ({ teamId: teamRef }))
  vi.stubGlobal('useSession', () => ({ isAuthenticated: ref(true) }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('collection-sync plugin follows a settled team (#4777)', () => {
  // covers: T1
  it('a team that appears after load with no navigation joins its room once', async () => {
    await startPlugin()
    await settle()
    expect(sockets).toHaveLength(0)

    teamRef.value = 'T'
    await settle()
    expect(sockets).toHaveLength(1)
    expect(roomKey(sockets[0]!)).toBe('T:sync:team:T:sync')
    expect(sockets[0]!.closed).toBe(0)
  })

  // covers: T2
  it('T → undefined → T within the settle time stays connected', async () => {
    teamRef.value = 'T'
    await startPlugin()
    await settle()
    expect(sockets).toHaveLength(1)
    sockets[0]!.readyState = FakeWebSocket.OPEN

    await setTeam(undefined)
    await setTeam('T')
    await settle()

    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.closed).toBe(0)
  })

  // covers: T3
  it('a real switch T1 → T2 leaves T1\'s room and joins T2\'s', async () => {
    teamRef.value = 'T1'
    await startPlugin()
    await settle()
    expect(sockets).toHaveLength(1)
    sockets[0]!.readyState = FakeWebSocket.OPEN

    teamRef.value = 'T2'
    await settle()

    expect(sockets[0]!.closed).toBe(1)
    expect(sockets).toHaveLength(2)
    expect(roomKey(sockets[1]!)).toBe('T2:sync:team:T2:sync')
  })

  // covers: T4
  it('the load flicker T → X → T keeps the single T socket and never joins X', async () => {
    teamRef.value = 'T'
    await startPlugin()
    await setTeam('X')
    await setTeam('T')
    await settle()

    expect(sockets).toHaveLength(1)
    expect(roomKey(sockets[0]!)).toBe('T:sync:team:T:sync')
    expect(sockets.some(s => roomKey(s).startsWith('X:'))).toBe(false)
  })

  // covers: T7
  it('sign-out: a team that stays empty past the settle time leaves the room', async () => {
    teamRef.value = 'T'
    await startPlugin()
    await settle()
    expect(sockets).toHaveLength(1)
    sockets[0]!.readyState = FakeWebSocket.OPEN

    teamRef.value = undefined
    await settle()

    expect(sockets[0]!.closed).toBe(1)
    expect(sockets).toHaveLength(1)
  })
})
