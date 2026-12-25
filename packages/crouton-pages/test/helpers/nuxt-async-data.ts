/**
 * A fake `useAsyncData` that copies Nuxt 4.7.1's rules
 * (nuxt/dist/app/composables/asyncData.js), as collection-block-server-load.test.ts
 * does for `useFetch` (#5723):
 * - one shared entry (data + status + in-flight promise) per `toValue(key)`
 *   (`nuxtApp._asyncData[key]`, asyncData.js:66, :95-100);
 * - a new entry asks `getCachedData(key, nuxtApp, { cause: 'initial' })` and starts
 *   with that value, else `default()` (asyncData.js:98, :345);
 * - `execute` with `dedupe: 'defer'` returns the running promise (asyncData.js:355-357);
 *   otherwise it asks `getCachedData` (granularCachedData is on by default) and a hit
 *   is used with NO handler call (asyncData.js:358-372); a miss runs the handler and
 *   stores the result in `payload.data[key]`;
 * - server: EVERY call runs an initial execute (asyncData.js:114) — an entry that
 *   already finished passes no cachedData, so `getCachedData` is asked again;
 * - browser hydrating: an entry with data from the payload is used as is
 *   (asyncData.js:139-141); browser not hydrating: skipped once `success`
 *   (asyncData.js:147); a reactive key that changes runs an initial execute
 *   (asyncData.js:163-182, browser only);
 * - `refresh()` executes with `cause: 'refresh:manual'` (asyncData.js:359).
 * Nuxt's default `getCachedData` (asyncData.js:488-491) reads `static.data`, not
 * `payload.data`, for an initial load that is not hydrating.
 * Every handler call and every `getCachedData` call is recorded.
 */
import { computed, isRef, ref, toValue, watch, type Ref } from 'vue'

export interface FakeNuxtApp {
  isHydrating: boolean
  payload: { data: Record<string, unknown> }
  static: { data: Record<string, unknown> }
}

interface Entry {
  data: Ref<unknown>
  status: Ref<string>
  promise?: Promise<unknown>
  initialCachedData?: unknown
}

type GetCachedData = (key: string, nuxtApp: FakeNuxtApp, ctx: { cause: string }) => unknown

interface Options {
  default?: () => unknown
  dedupe?: 'cancel' | 'defer'
  getCachedData?: GetCachedData
}

/** One execute: its cause and, when the caller already asked the cache, that answer. */
interface Run {
  cause: string
  known?: { value: unknown }
}

function readStore(store: Record<string, unknown> | undefined, key: string): unknown {
  return store && Object.hasOwn(store, key) ? store[key] : undefined
}

function defaultStore(nuxtApp: FakeNuxtApp, cause: string): Record<string, unknown> | undefined {
  if (nuxtApp.isHydrating) return nuxtApp.payload.data
  return cause === 'initial' ? nuxtApp.static.data : undefined
}

const defaultGetCachedData: GetCachedData = (key, nuxtApp, ctx) => readStore(defaultStore(nuxtApp, ctx.cause), key)

function isReactiveKey(keyArg: unknown): boolean {
  return isRef(keyArg) || typeof keyArg === 'function'
}

export function createFakeAsyncData(opts: { server?: boolean, hydrating?: boolean, payload?: Record<string, unknown> } = {}) {
  const server = !!opts.server
  const nuxtApp: FakeNuxtApp = {
    isHydrating: !!opts.hydrating,
    payload: { data: { ...opts.payload } },
    static: { data: {} }
  }
  const entries = new Map<string, Entry>()
  const handlerCalls: Array<{ key: string }> = []
  const cachedDataCalls: Array<{ key: string, cause: string, hit: boolean }> = []
  const calls: Array<{ key: string, options: Options }> = []
  const running = new Set<Promise<unknown>>()

  function askCache(getCachedData: GetCachedData, key: string, cause: string) {
    const value = getCachedData(key, nuxtApp, { cause })
    cachedDataCalls.push({ key, cause, hit: value !== undefined })
    return value
  }

  function createEntry(key: string, o: Required<Options>): Entry {
    const cached = askCache(o.getCachedData, key, 'initial')
    const entry: Entry = { data: ref(cached ?? o.default()), status: ref('idle'), initialCachedData: cached }
    entries.set(key, entry)
    return entry
  }

  function settleEntry(key: string, entry: Entry, value: unknown) {
    nuxtApp.payload.data[key] = value
    entry.data.value = value
    entry.status.value = 'success'
  }

  function runHandler(key: string, entry: Entry, handler: (...args: any[]) => unknown) {
    entry.status.value = 'pending'
    handlerCalls.push({ key })
    const promise: Promise<unknown> = Promise.resolve()
      .then(() => handler(nuxtApp, { signal: new AbortController().signal }))
      .then(
        result => entry.promise === promise && settleEntry(key, entry, result),
        () => entry.promise === promise && (entry.status.value = 'error')
      )
      .finally(() => {
        if (entry.promise === promise) entry.promise = undefined
        running.delete(promise)
      })
    entry.promise = promise
    running.add(promise)
    return promise
  }

  function joinsRunning(entry: Entry, o: Required<Options>): boolean {
    return !!entry.promise && o.dedupe === 'defer'
  }

  function cachedFor(key: string, o: Required<Options>, run: Run): unknown {
    return run.known ? run.known.value : askCache(o.getCachedData, key, run.cause)
  }

  function execute(key: string, handler: (...args: any[]) => unknown, o: Required<Options>, run: Run) {
    const entry = entries.get(key)!
    if (joinsRunning(entry, o)) return entry.promise!
    const cached = cachedFor(key, o, run)
    if (cached === undefined) return runHandler(key, entry, handler)
    settleEntry(key, entry, cached)
    return Promise.resolve(cached)
  }

  /** The initial run for `key` (asyncData.js:91-104): a new or running entry passes what it already asked. */
  function initialRun(key: string, o: Required<Options>): Run {
    const existing = entries.get(key)
    if (!existing) return { cause: 'initial', known: { value: createEntry(key, o).initialCachedData } }
    return existing.promise ? { cause: 'initial', known: { value: existing.initialCachedData } } : { cause: 'initial' }
  }

  /** Browser: payload data while hydrating is used as is; otherwise skip a finished entry. */
  function hasServerCopy(key: string, entry: Entry): boolean {
    return Object.hasOwn(nuxtApp.payload.data, key) || entry.initialCachedData !== undefined
  }

  function usesPayload(key: string, entry: Entry): boolean {
    return nuxtApp.isHydrating && entry.data.value !== undefined && hasServerCopy(key, entry)
  }

  function browserNeedsFetch(key: string, entry: Entry): boolean {
    if (!usesPayload(key, entry)) return entry.status.value !== 'success'
    entry.status.value = 'success'
    return false
  }

  /** Server: every call runs it (asyncData.js:114). Browser: see browserNeedsFetch. */
  function startInitial(key: string, handler: (...args: any[]) => unknown, o: Required<Options>) {
    const run = initialRun(key, o)
    if (server || browserNeedsFetch(key, entries.get(key)!)) execute(key, handler, o, run)
  }

  /** Browser only: a reactive key that changes runs an initial execute. */
  function watchKey(keyArg: unknown, keyOf: () => string, handler: (...args: any[]) => unknown, o: Required<Options>) {
    if (server || !isReactiveKey(keyArg)) return
    watch(keyOf, (newKey) => {
      const next = entries.get(newKey) ?? createEntry(newKey, o)
      execute(newKey, handler, o, { cause: 'initial', known: { value: next.initialCachedData } })
    }, { flush: 'sync' })
  }

  function useAsyncData(keyArg: unknown, handler: (...args: any[]) => unknown, options: Options = {}) {
    const o: Required<Options> = {
      default: () => undefined,
      dedupe: 'cancel',
      getCachedData: defaultGetCachedData,
      ...options
    }
    const keyOf = () => String(toValue(keyArg as any))
    calls.push({ key: keyOf(), options })

    startInitial(keyOf(), handler, o)
    watchKey(keyArg, keyOf, handler, o)

    const current = () => entries.get(keyOf())!
    return {
      data: computed({ get: () => current().data.value, set: (v) => { current().data.value = v } }),
      status: computed(() => current().status.value),
      pending: computed(() => current().status.value === 'pending'),
      refresh: () => execute(keyOf(), handler, o, { cause: 'refresh:manual' })
    }
  }

  /** Waits for every running handler, as the server waits on `onServerPrefetch`. */
  async function settle() {
    while (running.size) await Promise.all([...running])
  }

  return { useAsyncData, nuxtApp, handlerCalls, cachedDataCalls, calls, settle }
}
