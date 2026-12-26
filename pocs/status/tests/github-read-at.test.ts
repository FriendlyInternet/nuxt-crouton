import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// #5781: the REAL ghFetch + ghReadAt (server/utils/github.ts). Stubbed: `fetch` (GitHub) and Nitro's
// `defineCachedFunction`, with a stub that REMEMBERS each answer by key like Nitro does (a throw is
// not stored) — the pass-through stub other tests use would never serve a cached answer.

let failing: Set<string>
let calls: string[]

function rememberingCache(fn: (...a: any[]) => Promise<unknown>, o: { getKey: (...a: any[]) => string }) {
  const m = new Map<string, unknown>()
  return async (...a: any[]) => {
    const k = o.getKey(...a)
    if (!m.has(k)) m.set(k, await fn(...a))
    return m.get(k)
  }
}

async function load() {
  vi.resetModules()
  vi.stubGlobal('defineCachedFunction', rememberingCache)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url)
    if ([...failing].some(p => url.endsWith(p))) return { ok: false, status: 500, statusText: 'Internal Server Error' }
    return { ok: true, json: async () => ({ url }) }
  }))
  return await import('../server/utils/github')
}

const request = () => ({ headers: new Headers(), context: { cloudflare: { env: { GITHUB_TOKEN: 't' } } } }) as any

beforeEach(() => {
  failing = new Set()
  calls = []
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-26T12:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ghFetch fetchedAt (#5781)', () => {
  // covers: T2
  it('a cached answer keeps the time GitHub was first asked; fresh: true is now', async () => {
    const { ghFetch } = await load()
    const first = await ghFetch(request(), '/repos/o/r/issues')
    expect(first.fetchedAt).toBe('2026-12-26T12:00:00.000Z')

    vi.setSystemTime(new Date('2026-12-26T12:03:00.000Z'))
    const second = await ghFetch(request(), '/repos/o/r/issues')
    expect(second.fetchedAt).toBe('2026-12-26T12:00:00.000Z')
    expect(calls).toHaveLength(1) // served from the cache

    const live = await ghFetch(request(), '/repos/o/r/issues', { fresh: true })
    expect(live.fetchedAt).toBe('2026-12-26T12:03:00.000Z')
    expect(calls).toHaveLength(2)
  })
})

describe('ghReadAt end to end (#5781)', () => {
  // covers: T3
  it('one ok read and one failing read → ok, at the ok read\'s fetchedAt', async () => {
    const { ghFetch, ghReadAt } = await load()
    failing.add('/bad')
    const event = request()
    const ok = await ghFetch(event, '/repos/o/r/good')
    vi.setSystemTime(new Date('2026-12-26T12:02:00.000Z'))
    const bad = await ghFetch(event, '/repos/o/r/bad')
    expect(bad.error).toBe('GitHub 500 Internal Server Error')
    expect(event.context.ghReads).toHaveLength(2)
    expect(ghReadAt(event, bad.error)).toEqual({
      at: ok.fetchedAt, ok: true, problems: 'GitHub 500 Internal Server Error', lastOkAt: ok.fetchedAt
    })
  })

  // covers: T3
  it('reads through a { token } source note nothing on the request', async () => {
    const { ghFetch, ghReadAt } = await load()
    const event = request()
    const r = await ghFetch({ token: 't' }, '/repos/o/r/good')
    expect(r.error).toBeNull()
    expect(event.context.ghReads).toBeUndefined()
    expect(ghReadAt(event, null)).toEqual({ at: '2026-12-26T12:00:00.000Z', ok: false, problems: null, lastOkAt: null })
  })
})
