import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { fetchSpy, gh, resetGh } from './helpers/gh-routes'

// T5 (#6148): the Apps and To-test list writers. Drives the REAL writeApps / writeToTest and GitHub reader
// (github.ts, github-core.ts) against the shared fake GitHub (tests/helpers/gh-routes.ts) and a real
// in-memory unstorage. Only global fetch is stubbed — and `defineCachedFunction`, with a function that
// THROWS, so a read that skips `{ fresh: true }` (the 5-minute cache) fails the test.

const APPS = 'status-apps:team1'
const TOTEST = 'status-totest:team1'
const NOW = new Date('2027-01-02T10:00:00Z')
const EARLIER = '2027-01-02T09:30:00.000Z'
const DEPLOY = (app: string, pr: number) => `<!-- deploy-staging:${app} -->\n🚀 preview for this PR: https://${app}-pr${pr}.example.dev`
const HOW = '## 🧪 How to test\n1. Open https://velo.staging/admin/x'
let kv: Storage

async function writers() {
  vi.resetModules()
  vi.stubGlobal('defineCachedFunction', () => () => { throw new Error('the cache must not be used') })
  vi.stubGlobal('fetch', fetchSpy)
  return import('../server/utils/apps-write')
}
/** `null` → no store at all (a default parameter would turn `undefined` into `kv`). */
const storeOf = (s: Storage | null | undefined) => (s === null ? undefined : (s ?? kv))
const writeApps = async (store?: Storage | null) => (await writers()).writeApps({ gh: { token: 't' }, teamId: 'team1', store: storeOf(store), now: NOW })
const writeToTest = async (store?: Storage | null) => (await writers()).writeToTest({ gh: { token: 't' }, teamId: 'team1', store: storeOf(store), now: NOW })

/** Two apps on main (velo with staging + sign-in, kassa without), and a test build of velo on #10. */
function twoApps() {
  gh.tree = [
    { path: 'pocs/velo/deploy.config.json', type: 'blob' },
    { path: 'apps/kassa/deploy.config.json', type: 'blob' },
    { path: 'pocs/velo/README.md', type: 'blob' }
  ]
  gh.contents = {
    'pocs/velo/deploy.config.json': { stagingUrl: 'https://velo.staging' },
    'apps/kassa/deploy.config.json': { reviewLogin: false }
  }
  gh.comments[10] = [{ body: DEPLOY('velo', 10) }]
}
const merged = (n: number, files: string[]) => {
  gh.prFiles[n] = files.map(filename => ({ filename }))
  return { number: n, title: `PR ${n}`, body: `Does ${n}.\n\n${HOW}`, html_url: `https://github.com/o/r/pull/${n}`, merged_at: '2027-01-01T10:00:00Z' }
}

beforeEach(() => {
  resetGh()
  kv = createStorage({ driver: memory() })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('writeApps (#6148)', () => {
  // covers: T5
  it('stores every app with its own test builds, ok, all reads fresh', async () => {
    twoApps()
    await writeApps()
    const copy = await kv.getItem<any>(APPS)
    expect(copy.readAt).toEqual({ at: NOW.toISOString(), ok: true, problems: null, lastOkAt: NOW.toISOString() })
    expect(copy.rows).toEqual([
      { app: 'kassa', stagingUrl: null, hasSignIn: false, previews: [] },
      { app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true, previews: [
        { pr: 10, title: 'PR 10', updatedAt: '2026-11-01T00:00:00Z', url: 'https://velo-pr10.example.dev' }
      ] }
    ])
    // tree + 2 configs + open PRs + the comments of #10 and #12
    expect(fetchSpy).toHaveBeenCalledTimes(6)
  })

  // covers: T5
  it('one malformed config → the other apps and a new test build still replace the copy, ok, the file named', async () => {
    await kv.setItem(APPS, { rows: [{ app: 'old', stagingUrl: null, hasSignIn: true, previews: [] }], readAt: { at: EARLIER, ok: true, problems: null, lastOkAt: EARLIER } })
    twoApps()
    gh.contents['apps/kassa/deploy.config.json'] = btoa('{not json')
    gh.comments[12] = [{ body: DEPLOY('velo', 12) }]
    await writeApps()
    const copy = await kv.getItem<any>(APPS)
    expect(copy.readAt).toMatchObject({ ok: true, problems: 'apps/kassa/deploy.config.json: malformed JSON', lastOkAt: NOW.toISOString() })
    expect(copy.rows.map((r: any) => r.app)).toEqual(['velo'])
    expect(copy.rows[0].previews.map((p: any) => p.pr)).toEqual([10, 12])
  })

  // covers: T5
  it('a failed comments read of an open PR keeps the earlier rows, not ok with the error', async () => {
    const earlier = [{ app: 'velo', stagingUrl: 'https://velo.staging', hasSignIn: true, previews: [] }]
    await kv.setItem(APPS, { rows: earlier, readAt: { at: EARLIER, ok: true, problems: null, lastOkAt: EARLIER } })
    twoApps()
    delete gh.comments[10]
    gh.failComments = 10
    await writeApps()
    const copy = await kv.getItem<any>(APPS)
    expect(copy.rows).toEqual(earlier)
    expect(copy.readAt).toMatchObject({ at: NOW.toISOString(), ok: false, lastOkAt: EARLIER })
    expect(copy.readAt.problems).toContain('#10: GitHub 500')
  })

  // covers: T5
  it('a failed tree read keeps the earlier rows, not ok', async () => {
    await kv.setItem(APPS, { rows: [{ app: 'velo' }], readAt: { at: EARLIER, ok: true, problems: null, lastOkAt: EARLIER } })
    gh.failTree = true
    await writeApps()
    const copy = await kv.getItem<any>(APPS)
    expect(copy.rows).toEqual([{ app: 'velo' }])
    expect(copy.readAt).toMatchObject({ ok: false, lastOkAt: EARLIER })
  })

  // covers: T5
  it.each(['getItem', 'setItem'] as const)('a throwing %s does not throw', async (method) => {
    const broken = createStorage({ driver: memory() })
    ;(broken as any)[method] = async () => { throw new Error('KV down') }
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(writeApps(broken)).resolves.toBeUndefined()
    await expect(writeToTest(broken)).resolves.toBeUndefined()
    expect(err).toHaveBeenCalledWith('[apps-write]', expect.any(Error))
    err.mockRestore()
  })

  // covers: T5
  it('no store → no GitHub read', async () => {
    await writeApps(null)
    await writeToTest(null)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('writeToTest (#6148)', () => {
  // covers: T5
  it('stores the merged PRs waiting for a test, the staging address from the Apps copy', async () => {
    twoApps()
    await writeApps()
    gh.toTestPulls = [merged(5, ['pocs/velo/app/x.vue'])]
    fetchSpy.mockClear()
    await writeToTest()
    const copy = await kv.getItem<any>(TOTEST)
    expect(copy.readAt).toMatchObject({ ok: true, problems: null })
    expect(copy.rows).toEqual([expect.objectContaining({ kind: 'pr', number: 5, app: 'velo', stagingUrl: 'https://velo.staging', to: '/admin/x' })])
    // the closed PRs + #5's comments + #5's files — no contents read for the staging address
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(fetchSpy.mock.calls.some(c => String(c[0]).includes('/contents/'))).toBe(false)
  })

  // covers: T5
  it('no Apps copy → rows with stagingUrl null', async () => {
    gh.toTestPulls = [merged(5, ['pocs/velo/app/x.vue'])]
    await writeToTest()
    expect((await kv.getItem<any>(TOTEST)).rows[0]).toMatchObject({ app: 'velo', stagingUrl: null })
  })

  // covers: T5
  it('a failed read keeps the earlier rows, not ok with the error', async () => {
    const earlier = [{ kind: 'pr', number: 4 }]
    await kv.setItem(TOTEST, { rows: earlier, readAt: { at: EARLIER, ok: true, problems: null, lastOkAt: EARLIER } })
    gh.toTestPulls = [merged(5, ['pocs/velo/app/x.vue'])]
    gh.failComments = 5
    await writeToTest()
    const copy = await kv.getItem<any>(TOTEST)
    expect(copy.rows).toEqual(earlier)
    expect(copy.readAt).toMatchObject({ ok: false, problems: '#5: GitHub 500', lastOkAt: EARLIER })
  })

  // covers: T5
  it('a failed closed-PR list keeps the earlier rows, not ok', async () => {
    await kv.setItem(TOTEST, { rows: [{ number: 4 }], readAt: { at: EARLIER, ok: true, problems: null, lastOkAt: EARLIER } })
    gh.failToTestPulls = true
    await writeToTest()
    const copy = await kv.getItem<any>(TOTEST)
    expect(copy.rows).toEqual([{ number: 4 }])
    expect(copy.readAt).toMatchObject({ ok: false, problems: 'GitHub 500', lastOkAt: EARLIER })
  })
})
