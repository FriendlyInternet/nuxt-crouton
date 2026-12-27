/**
 * #5891 — usePagesUnsaved: which pages hold unsaved live text.
 *
 * Asks `GET /api/teams/:team/pages-unsaved` only with co-editing (`public.collabWorkerUrl`)
 * and a team; failures/`unavailable`/404 give an empty set, one console.warn and no toast;
 * a late answer never overwrites a newer one; a team change clears the set; Nuxt
 * composables are called only at setup (never inside `refresh`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { usePagesUnsaved } from '../app/composables/usePagesUnsaved'

let state: Map<string, Ref<unknown>>
let runtime: { public: Record<string, unknown> }
const team = ref<string | null>('T1')
const fetchMock = vi.fn()
const notify = vi.fn()
const useTeamContext = vi.fn(() => ({ getTeamId: () => team.value, teamId: computed(() => team.value) }))
const useRuntimeConfig = vi.fn(() => runtime)
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  state = new Map()
  runtime = { public: { collabWorkerUrl: 'https://collab.example' } }
  team.value = 'T1'
  fetchMock.mockReset()
  notify.mockReset()
  useTeamContext.mockClear()
  useRuntimeConfig.mockClear()
  useTeamContext.mockImplementation(() => ({ getTeamId: () => team.value, teamId: computed(() => team.value) }))
  useRuntimeConfig.mockImplementation(() => runtime)
  vi.stubGlobal('useState', (key: string, init: () => unknown) => {
    if (!state.has(key)) state.set(key, ref(init()))
    return state.get(key)
  })
  vi.stubGlobal('useRuntimeConfig', useRuntimeConfig)
  vi.stubGlobal('useTeamContext', useTeamContext)
  vi.stubGlobal('$fetch', fetchMock)
  vi.stubGlobal('useNotify', notify)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
})

const ids = (u: ReturnType<typeof usePagesUnsaved>) => [...u.unsavedIds.value].sort()

describe('#5891 usePagesUnsaved — when it asks', () => {
  // covers: T7
  it('no collabWorkerUrl key → no request', async () => {
    runtime = { public: {} }
    const u = usePagesUnsaved()
    await u.refresh()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // covers: T7
  it('an empty key outside dev → no request', async () => {
    runtime = { public: { collabWorkerUrl: '' } }
    const u = usePagesUnsaved()
    await u.refresh()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // covers: T7
  it('key set → one call to the team route, the ids land in the set', async () => {
    fetchMock.mockResolvedValue({ live: 'ok', pageIds: ['a', 'b'] })
    const u = usePagesUnsaved()
    await u.refresh()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/teams/T1/pages-unsaved')
    expect(ids(u)).toEqual(['a', 'b'])
  })

  // covers: T7
  it('no team → no request', async () => {
    team.value = null
    const u = usePagesUnsaved()
    await u.refresh()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('#5891 usePagesUnsaved — quiet failures', () => {
  // covers: T7
  it('unavailable → empty set, one warn, no toast', async () => {
    const u = usePagesUnsaved()
    fetchMock.mockResolvedValueOnce({ live: 'ok', pageIds: ['a'] })
    await u.refresh()
    fetchMock.mockResolvedValue({ live: 'unavailable', pageIds: [] })
    await u.refresh()
    await u.refresh()
    expect(ids(u)).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
  })

  // covers: T7
  it('a 404 (route not registered) → empty set, one warn over two calls, no toast', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('Not Found'), { statusCode: 404 }))
    const u = usePagesUnsaved()
    await u.refresh()
    await u.refresh()
    expect(ids(u)).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
  })

  // covers: T7
  it('a thrown error → empty set, one warn over two calls, no toast', async () => {
    const u = usePagesUnsaved()
    fetchMock.mockResolvedValueOnce({ live: 'ok', pageIds: ['a'] })
    await u.refresh()
    fetchMock.mockRejectedValue(new Error('network down'))
    await u.refresh()
    await u.refresh()
    expect(ids(u)).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
  })

  // covers: T7
  it('truncated: true → the ids are still used', async () => {
    fetchMock.mockResolvedValue({ live: 'ok', pageIds: ['a'], truncated: true })
    const u = usePagesUnsaved()
    await u.refresh()
    expect(ids(u)).toEqual(['a'])
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('#5891 usePagesUnsaved — order and team', () => {
  // covers: T7
  it('two overlapping refreshes, the first answering last → the second answer stays', async () => {
    let resolveFirst!: (v: unknown) => void
    fetchMock
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockResolvedValueOnce({ live: 'ok', pageIds: ['second'] })
    const u = usePagesUnsaved()
    const first = u.refresh()
    await u.refresh()
    resolveFirst({ live: 'ok', pageIds: ['first'] })
    await first
    expect(ids(u)).toEqual(['second'])
  })

  // covers: T7
  it('a team change after a refresh → the set is empty', async () => {
    fetchMock.mockResolvedValue({ live: 'ok', pageIds: ['a'] })
    const u = usePagesUnsaved()
    await u.refresh()
    expect(ids(u)).toEqual(['a'])
    team.value = 'T2'
    await nextTick()
    expect(ids(u)).toEqual([])
  })

  // covers: T7
  it('an answer from the old team arriving after the change is dropped', async () => {
    let resolveOld!: (v: unknown) => void
    fetchMock.mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
    const u = usePagesUnsaved()
    const pending = u.refresh()
    team.value = 'T2'
    await nextTick()
    resolveOld({ live: 'ok', pageIds: ['old'] })
    await pending
    expect(ids(u)).toEqual([])
  })

  // covers: T7
  it('bumpReset increments the shared reset tick', () => {
    const u = usePagesUnsaved()
    const other = usePagesUnsaved()
    u.bumpReset()
    expect(other.resetTick.value).toBe(1)
  })
})

describe('#5891 usePagesUnsaved — Nuxt composables only at setup', () => {
  // covers: T7
  it('useTeamContext and useRuntimeConfig are called once; refresh still works when they would throw', async () => {
    fetchMock.mockResolvedValue({ live: 'ok', pageIds: ['a'] })
    const u = usePagesUnsaved()
    await u.refresh()
    await u.refresh()
    await u.refresh()
    team.value = 'T2'
    await nextTick()
    expect(useTeamContext).toHaveBeenCalledTimes(1)
    expect(useRuntimeConfig).toHaveBeenCalledTimes(1)

    useTeamContext.mockImplementation(() => { throw new Error('nuxt instance unavailable') })
    useRuntimeConfig.mockImplementation(() => { throw new Error('nuxt instance unavailable') })
    await expect(u.refresh()).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/teams/T2/pages-unsaved')
  })
})
