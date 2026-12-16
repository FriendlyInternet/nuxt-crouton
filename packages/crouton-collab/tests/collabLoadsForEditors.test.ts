/**
 * #4429 — live-sync code is for signed-in users only. Runs the real
 * `collection-sync.client.ts` and `form-collab.client.ts` plugins, the real
 * `useCollectionSyncSignal` and the real `@vueuse/core`; only the WebSocket, the
 * token endpoint and the Nuxt globals are faked. `yjs` is wrapped so the test can
 * see whether the module was ever loaded.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, nextTick } from 'vue'

const probe = { yjsLoaded: false }

const WORKER = 'https://w.example'
const SETTLE = 300

let sockets: FakeWebSocket[] = []
let signedIn = ref(false)
let fetchSpy: ReturnType<typeof vi.fn>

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

async function flush() {
  await vi.dynamicImportSettled()
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise(r => setTimeout(r, 0))
  }
  await new Promise(r => setTimeout(r, SETTLE + 50))
  await vi.dynamicImportSettled()
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise(r => setTimeout(r, 0))
  }
}

/** Load both plugins fresh, run them as Nuxt does (setup, then `app:mounted`). */
async function bootApp() {
  ;(globalThis as any).defineNuxtPlugin = (fn: any) => fn
  const collectionSync = (await import('../app/plugins/collection-sync.client')).default
  const formCollab = (await import('../app/plugins/form-collab.client')).default
  const hooks: Record<string, Array<() => unknown>> = {}
  const nuxtApp = {
    hook: vi.fn((name: string, fn: () => unknown) => { (hooks[name] ||= []).push(fn) }),
    callHook: vi.fn(),
    payload: { data: {} },
    runWithContext: (fn: () => unknown) => fn()
  }
  ;(collectionSync as any)(nuxtApp)
  ;(formCollab as any)(nuxtApp)
  for (const fn of hooks['app:mounted'] ?? []) fn()
  await flush()
  return nuxtApp
}

function tokenCalls() {
  return fetchSpy.mock.calls.filter(c => c[0] === '/api/collab/token')
}

beforeEach(() => {
  vi.resetModules()
  probe.yjsLoaded = false
  // Re-registered per test so its factory runs on this test's first load of yjs
  vi.doMock('yjs', async (importOriginal) => {
    probe.yjsLoaded = true
    return await importOriginal()
  })
  sockets = []
  signedIn = ref(false)
  fetchSpy = vi.fn(async (_url: string, opts: { query: { teamId: string } }) => ({ token: 'tok', teamId: opts.query.teamId }))
  vi.stubEnv('DEV', false)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { collabWorkerUrl: WORKER } }))
  vi.stubGlobal('$fetch', fetchSpy)
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal('useTeamContext', () => ({ teamId: ref('T') }))
  vi.stubGlobal('useSession', () => ({ isAuthenticated: signedIn }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]) }))
  vi.stubGlobal('useRouter', () => ({ afterEach: vi.fn() }))
})

afterEach(() => {
  vi.doUnmock('yjs')
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('live sync loads for signed-in users only (#4429)', () => {
  // covers: T1a
  it('a visitor never loads Yjs, never asks for a token and opens no socket', async () => {
    await bootApp()
    expect(probe.yjsLoaded).toBe(false)
    expect(tokenCalls()).toHaveLength(0)
    expect(sockets).toHaveLength(0)
  })

  // covers: T1b
  it('a session that arrives after mount loads Yjs and joins the team room once', async () => {
    await bootApp()
    expect(probe.yjsLoaded).toBe(false)

    signedIn.value = true
    await flush()

    expect(probe.yjsLoaded).toBe(true)
    expect(sockets).toHaveLength(1)
    expect(roomKey(sockets[0]!)).toBe('T:sync:team:T:sync')
  })

  // covers: T1c
  it('signed in at mount connects as before', async () => {
    signedIn.value = true
    await bootApp()

    expect(probe.yjsLoaded).toBe(true)
    expect(sockets).toHaveLength(1)
    expect(roomKey(sockets[0]!)).toBe('T:sync:team:T:sync')
  })

  // covers: T1d
  it('signing out leaves the room after the settle time', async () => {
    signedIn.value = true
    await bootApp()
    expect(sockets).toHaveLength(1)
    sockets[0]!.readyState = FakeWebSocket.OPEN

    signedIn.value = false
    await flush()

    expect(sockets[0]!.closed).toBe(1)
    expect(sockets).toHaveLength(1)
  })
})
