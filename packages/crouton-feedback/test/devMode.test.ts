import { describe, it, expect, vi } from 'vitest'
import { nextTick } from 'vue'
import { DEV_MODE_KEY, REVIEWER_ENDPOINT, createDevModeState, fetchReviewer, readDevMode, reviewGate, writeDevMode } from '../src/runtime/overlay/devMode'

// Agreed case T1 on #5307.
function memStorage() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v) },
    removeItem: (k: string) => { m.delete(k) },
    map: m
  }
}
const okFetch = (reviewer: unknown) => vi.fn(async () => ({ ok: true, json: async () => ({ reviewer }) }))

describe('dev mode storage (#5307)', () => {
  // covers: T1
  it('is off by default and persists on/off under crouton-dev-mode', () => {
    const s = memStorage()
    expect(readDevMode(() => s)).toBe(false)
    writeDevMode(() => s, true)
    expect(s.map.get(DEV_MODE_KEY)).toBe('1')
    expect(readDevMode(() => s)).toBe(true)
    writeDevMode(() => s, false)
    expect(s.map.has(DEV_MODE_KEY)).toBe(false)
    expect(readDevMode(() => s)).toBe(false)
  })

  // covers: T1
  it('storage that throws (getter, getItem or setItem) → off, no crash', () => {
    const boom = () => { throw new Error('private mode') }
    expect(readDevMode(boom)).toBe(false)
    expect(() => writeDevMode(boom, true)).not.toThrow()
    const bad = { getItem: boom, setItem: boom, removeItem: boom }
    expect(readDevMode(() => bad)).toBe(false)
    expect(() => writeDevMode(() => bad, true)).not.toThrow()
    expect(() => writeDevMode(() => bad, false)).not.toThrow()
    const st = createDevModeState({ stagingReview: true, getStorage: () => bad })
    expect(st.devMode.value).toBe(false)
    st.setDevMode(true)
    expect(st.devMode.value).toBe(true)
  })
})

describe('reviewGate (#5307)', () => {
  // covers: T1
  it('truth table', () => {
    for (const devMode of [true, false]) {
      for (const reviewer of [true, false]) {
        expect(reviewGate({ stagingReview: false, devMode, reviewer })).toBe(true)
      }
    }
    expect(reviewGate({ stagingReview: true, devMode: false, reviewer: true })).toBe(false)
    expect(reviewGate({ stagingReview: true, devMode: true, reviewer: false })).toBe(false)
    expect(reviewGate({ stagingReview: true, devMode: false, reviewer: false })).toBe(false)
    expect(reviewGate({ stagingReview: true, devMode: true, reviewer: true })).toBe(true)
  })
})

describe('fetchReviewer (#5307)', () => {
  // covers: T1
  it('true only for an ok response with reviewer === true', async () => {
    const f = okFetch(true)
    expect(await fetchReviewer(f)).toBe(true)
    expect(f).toHaveBeenCalledWith(REVIEWER_ENDPOINT, { credentials: 'same-origin' })
    expect(await fetchReviewer(okFetch('yes'))).toBe(false)
    expect(await fetchReviewer(async () => ({ ok: false, json: async () => ({ reviewer: true }) }))).toBe(false)
    expect(await fetchReviewer(async () => { throw new Error('offline') })).toBe(false)
    expect(await fetchReviewer(async () => ({ ok: true, json: async () => { throw new Error('bad json') } }))).toBe(false)
  })
})

describe('createDevModeState (#5307)', () => {
  // covers: T1
  it('allowed follows the rule; dev mode read at load and written on set', async () => {
    const s = memStorage()
    s.setItem(DEV_MODE_KEY, '1')
    const st = createDevModeState({ stagingReview: true, getStorage: () => s, fetchFn: okFetch(true) })
    expect(st.devModeAtLoad).toBe(true)
    expect(st.allowed.value).toBe(false)
    await st.refreshReviewer()
    expect(st.reviewer.value).toBe(true)
    expect(st.allowed.value).toBe(true)
    st.setDevMode(false)
    expect(st.allowed.value).toBe(false)
    expect(s.map.has(DEV_MODE_KEY)).toBe(false)
  })

  // covers: T1
  it('a slow older answer never overwrites a newer one', async () => {
    const resolvers: Array<(v: boolean) => void> = []
    const fetchFn = vi.fn(() => new Promise<{ ok: boolean, json: () => Promise<unknown> }>((resolve) => {
      resolvers.push(v => resolve({ ok: true, json: async () => ({ reviewer: v }) }))
    }))
    const st = createDevModeState({ stagingReview: true, getStorage: () => null, fetchFn })
    const first = st.refreshReviewer()
    const second = st.refreshReviewer()
    resolvers[1]!(false) // newer: signed out
    await second
    resolvers[0]!(true) // older, slow: still a reviewer
    await first
    await nextTick()
    expect(st.reviewer.value).toBe(false)
  })

  // covers: T1
  it('no request when the staging flag is off; allowed is always true', async () => {
    const fetchFn = okFetch(true)
    const st = createDevModeState({ stagingReview: false, getStorage: () => null, fetchFn })
    await st.refreshReviewer()
    expect(fetchFn).not.toHaveBeenCalled()
    expect(st.allowed.value).toBe(true)
  })
})
