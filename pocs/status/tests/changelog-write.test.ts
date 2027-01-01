import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { fetchSpy, gh, resetGh } from './helpers/gh-routes'

// T2 (#6124): writeChangelog reads GitHub with the REAL reader (github.ts + github-core.ts) against the
// shared fake GitHub (tests/helpers/gh-routes.ts) and stores the Changes list in a real memory unstorage.
// Only global fetch and `defineCachedFunction` are stubbed.

const KEY = 'status-changelog:team1'
const NOW = new Date('2026-12-20T12:00:00Z')
const merged = (n: number, at: string, extra: Record<string, unknown> = {}) => ({
  number: n, title: `feat: change ${n}`, html_url: `https://github.com/o/r/pull/${n}`, merged_at: at,
  head: { ref: `work-${n + 1000}` }, labels: [], body: '', ...extra
})
let kv: Storage

async function write(store: Storage | undefined) {
  vi.resetModules()
  vi.stubGlobal('defineCachedFunction', (fn: unknown) => fn)
  vi.stubGlobal('fetch', fetchSpy)
  const { writeChangelog } = await import('../server/utils/changelog-write')
  return writeChangelog({ gh: { token: 't' }, teamId: 'team1', store, now: NOW })
}
const paths = () => fetchSpy.mock.calls.map(c => new URL(String(c[0])))

beforeEach(() => {
  resetGh()
  kv = createStorage({ driver: memory() })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('writeChangelog (#6124)', () => {
  // covers: T2
  it('reads the closed PRs and one label search, and stores ok rows tagged from the linked issue', async () => {
    gh.closedPulls = [merged(1, '2026-12-19T10:00:00Z')]
    gh.closedIssues = [{ number: 1001, labels: [{ name: 'app:velo' }, { name: 'type:fix' }] }]
    await write(kv)
    const p = paths()
    expect(p).toHaveLength(2)
    expect(p[0]!.pathname).toMatch(/\/pulls$/)
    expect(p[0]!.searchParams.get('state')).toBe('closed')
    expect(p[1]!.pathname).toMatch(/\/search\/issues$/)
    const snap = await kv.getItem<any>(KEY)
    expect(snap.readAt).toEqual({ at: NOW.toISOString(), ok: true, problems: null, lastOkAt: NOW.toISOString() })
    expect(snap.rows).toHaveLength(1)
    expect(snap.rows[0]).toMatchObject({ number: 1, area: 'velo', kind: 'fix', title: 'Change 1' })
  })

  // covers: T2
  it('a failed PR read keeps the earlier rows, marked not ok with the error', async () => {
    const earlier = { rows: [{ number: 9 }], readAt: { at: 'x', ok: true, problems: null, lastOkAt: '2026-12-19T00:00:00.000Z' } }
    await kv.setItem(KEY, earlier)
    gh.failClosedPulls = true
    await write(kv)
    const snap = await kv.getItem<any>(KEY)
    expect(snap.rows).toEqual([{ number: 9 }])
    expect(snap.readAt.ok).toBe(false)
    expect(snap.readAt.problems).toContain('GitHub 500')
    expect(snap.readAt.lastOkAt).toBe('2026-12-19T00:00:00.000Z')
  })

  // covers: T2
  it('a failed label search still stores ok rows, tagged from the PR\'s own labels', async () => {
    gh.closedPulls = [merged(1, '2026-12-19T10:00:00Z', { labels: [{ name: 'app:kassa' }] })]
    gh.failClosedSearch = true
    await write(kv)
    const snap = await kv.getItem<any>(KEY)
    expect(snap.readAt).toMatchObject({ ok: true, problems: null })
    expect(snap.rows[0].area).toBe('kassa')
  })

  // covers: T2
  it('a full first search page (100 items) → the second page is read too', async () => {
    gh.closedPulls = [merged(1, '2026-12-19T10:00:00Z')]
    gh.closedIssues = [
      ...Array.from({ length: 100 }, (_, k) => ({ number: 5000 + k, labels: [] })),
      { number: 1001, labels: [{ name: 'app:crate' }] }
    ]
    await write(kv)
    const searches = paths().filter(u => u.pathname.endsWith('/search/issues'))
    expect(searches.map(u => u.searchParams.get('page'))).toEqual(['1', '2'])
    expect((await kv.getItem<any>(KEY)).rows[0].area).toBe('crate')
  })

  // covers: T2
  it.each(['getItem', 'setItem'] as const)('a throwing %s does not throw', async (method) => {
    gh.closedPulls = [merged(1, '2026-12-19T10:00:00Z')]
    const broken = createStorage({ driver: memory() })
    ;(broken as any)[method] = async () => { throw new Error('KV down') }
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(write(broken)).resolves.toBeUndefined()
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  // covers: T2
  it('no store → no GitHub read, nothing stored', async () => {
    await write(undefined)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
