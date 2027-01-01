import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStorage, type Storage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import { CLOCK_JOBS } from '../server/utils/clock-jobs'
import { fetchSpy, gh, resetGh } from './helpers/gh-routes'

// T3 (#6132): the Clock list writer. Drives the REAL writeClock and GitHub reader (github.ts,
// github-core.ts) against the shared fake GitHub (tests/helpers/gh-routes.ts) and a real in-memory
// unstorage. Only global fetch is stubbed — and `defineCachedFunction`, with a function that THROWS,
// so a read that skips `{ fresh: true }` (the 5-minute cache) fails the test.
// The GitHub cases here moved from the old clock-endpoint.test.ts, when the endpoint stopped reading GitHub.

const KEY = 'status-clock:team1'
const NOW = '2026-11-19T10:45:00Z' // automerge (:10 slot) ran at 10:13; pipeline-metrics (:20 slot) ran at 10:22
const AM = 'automerge-epic-subpr.yml'
const N = CLOCK_JOBS.length
const CANCELLED_ID = 77
const REPO = '/repos/FriendlyInternet/nuxt-crouton'
let kv: Storage

const run = (wf: string, over: Record<string, unknown> = {}) => ({
  id: 1, html_url: `https://gh/${wf}`, event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
  created_at: '2026-11-19T10:22:00Z', display_title: `name of ${wf}`, actor: { login: 'nuxt-harness[bot]' }, ...over
})

/** Every job's last clock run as the old endpoint test had it; e2e was never run by the clock yet. */
function defaultRuns() {
  for (const j of CLOCK_JOBS) {
    if (j.workflow === 'e2e.yml') continue
    gh.workflowRuns[j.workflow] = [run(j.workflow, j.workflow === AM ? { created_at: '2026-11-19T10:13:00Z' } : {})]
  }
}
/** #4269: AM's clock run (id 77) ended cancelled; a later non-clock success (88) is what the created= read finds. */
function cancelledAm() {
  gh.workflowRuns[AM] = [run(AM, { id: CANCELLED_ID, conclusion: 'cancelled', created_at: '2026-11-19T10:13:00Z', html_url: `https://gh/${AM}/77` })]
  gh.jobsCount[CANCELLED_ID] = 0
  gh.laterRuns = [run(AM, { id: 88, event: 'workflow_run', created_at: '2026-11-19T10:13:20Z', display_title: 'other', actor: { login: 'pmcp' }, html_url: `https://gh/${AM}/88` })]
}

const paths = () => fetchSpy.mock.calls.map(([u]) => String(u).replace('https://api.github.com', ''))

async function write(opts: { store?: Storage | null, now?: string } = {}) {
  vi.resetModules()
  vi.stubGlobal('defineCachedFunction', () => () => { throw new Error('cache used') })
  vi.stubGlobal('fetch', fetchSpy)
  const { writeClock } = await import('../server/utils/clock-write')
  await writeClock({ gh: { token: 't' }, teamId: 'team1', store: opts.store === null ? undefined : (opts.store ?? kv), now: new Date(opts.now ?? NOW) })
  return kv.getItem<any>(KEY)
}

beforeEach(() => {
  resetGh()
  gh.workflows = true
  defaultRuns()
  kv = createStorage({ driver: memory() })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('writeClock — the stored Clock list (#6132)', () => {
  // covers: T3
  it('a run stores one row per clock job in CLOCK_JOBS order, ok, readAt = the read time — fresh reads only', async () => {
    const copy = await write()
    expect(copy.rows).toHaveLength(N)
    expect(copy.rows.map((r: any) => r.workflow)).toEqual(CLOCK_JOBS.map(j => j.workflow))
    expect(copy.readAt).toEqual({ at: '2026-11-19T10:45:00.000Z', ok: true, problems: null, lastOkAt: '2026-11-19T10:45:00.000Z' })
    const by = (wf: string) => copy.rows.find((r: any) => r.workflow === wf)
    expect(by(AM).state).toBe('ok')
    expect(by('pipeline-metrics.yml').state).toBe('ok')
    // e2e was last due 04:00, before it moved to the clock at 07:45, and has no clock run — not a miss.
    expect(by('e2e.yml').state).toBe('before-clock')
    expect(by('e2e.yml').about).toBe(CLOCK_JOBS.find(j => j.workflow === 'e2e.yml')?.about)
    expect(paths()).toContain(`${REPO}/actions/workflows/e2e.yml/runs?event=workflow_dispatch&actor=nuxt-harness%5Bbot%5D&per_page=10`)
    expect(fetchSpy).toHaveBeenCalledTimes(2 * N) // the cache stub throws, so every one of them was fresh
  })

  // covers: T3
  it('one workflow failing to read → only that row unknown with the reason, the copy still ok', async () => {
    gh.failWorkflow[AM] = 500
    const copy = await write()
    expect(copy.rows).toHaveLength(N)
    const bad = copy.rows.find((r: any) => r.workflow === AM)
    expect(bad.state).toBe('unknown')
    expect(bad.error).toBe('GitHub 500')
    expect(copy.rows.find((r: any) => r.workflow === 'pipeline-metrics.yml').state).toBe('ok')
    expect(copy.rows.filter((r: any) => r.state === 'unknown')).toHaveLength(1)
    expect(copy.readAt.ok).toBe(true)
  })

  // covers: T3
  it('a 403 on every read, no earlier copy → every row unknown, not ok, "the status token needs Actions: read"', async () => {
    for (const j of CLOCK_JOBS) gh.failWorkflow[j.workflow] = 403
    const copy = await write()
    expect(copy.rows).toEqual([])
    expect(copy.readAt).toMatchObject({ ok: false, problems: 'the status token needs Actions: read', lastOkAt: null })
  })

  // covers: T3
  it('every workflow failing after a good copy → the earlier rows kept, ok false with the error, lastOkAt kept', async () => {
    const good = await write()
    for (const j of CLOCK_JOBS) gh.failWorkflow[j.workflow] = 403
    const copy = await write({ now: '2026-11-19T11:15:00Z' })
    expect(copy.rows).toEqual(good.rows)
    expect(copy.readAt).toEqual({ at: '2026-11-19T11:15:00.000Z', ok: false, problems: 'the status token needs Actions: read', lastOkAt: good.readAt.at })
  })

  // covers: T3
  it('the rule: written at 10:05, a job due in the 10:10 slot is stored as of 10:05 (its earlier slot)', async () => {
    gh.workflowRuns[AM] = [run(AM, { created_at: '2026-11-19T09:13:00Z' })]
    const copy = await write({ now: '2026-11-19T10:05:00Z' })
    const row = copy.rows.find((r: any) => r.workflow === AM)
    expect(row).toMatchObject({ lastDue: '2026-11-19T09:10:00.000Z', nextDue: '2026-11-19T10:10:00.000Z', state: 'ok' })
    expect(copy.readAt.at).toBe('2026-11-19T10:05:00.000Z')
  })

  // covers: T3
  it('a store whose getItem throws → writeClock does not throw, logs it', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = createStorage({ driver: memory() })
    broken.getItem = (async () => { throw new Error('KV down') }) as typeof broken.getItem
    await expect(write({ store: broken })).resolves.toBeNull() // the read-back is of the untouched test KV
    expect(err).toHaveBeenCalledWith('[clock-write]', expect.any(Error))
    err.mockRestore()
  })

  // covers: T3
  it('a store whose setItem throws → writeClock does not throw, logs it', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    kv.setItem = (async () => { throw new Error('KV full') }) as typeof kv.setItem
    expect(await write()).toBeNull()
    expect(err).toHaveBeenCalledWith('[clock-write]', expect.any(Error))
    err.mockRestore()
  })

  // covers: T3
  it('no store → no GitHub read', async () => {
    await write({ store: null })
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('writeClock — a cancelled clock run replaced by a newer run (#4269)', () => {
  const jobsReads = () => paths().filter(p => p.includes('/jobs'))
  const createdReads = () => paths().filter(p => p.includes('created='))

  // covers: T3
  it('7. never started a job + a later success → that row ok, one /jobs read and one created= read, for it only', async () => {
    cancelledAm()
    const copy = await write()
    const row = copy.rows.find((r: any) => r.workflow === AM)
    expect(row.state).toBe('ok')
    expect(row.lastRun.id).toBe(88)
    expect(jobsReads()).toEqual([`${REPO}/actions/runs/${CANCELLED_ID}/jobs?per_page=1`])
    expect(createdReads()).toEqual([
      `${REPO}/actions/workflows/${AM}/runs?per_page=20&created=2026-11-19T10:13:00Z..2026-11-19T10:33:00.000Z`
    ])
    expect(copy.readAt.ok).toBe(true)
    expect(copy.rows.every((r: any) => !r.error)).toBe(true)
  })

  // covers: T3
  it('8. never started a job, the created= read errors → that row failed, the copy still ok', async () => {
    cancelledAm()
    gh.failLater = true
    const copy = await write()
    const row = copy.rows.find((r: any) => r.workflow === AM)
    expect(row.state).toBe('failed')
    expect(row.lastRun.id).toBe(CANCELLED_ID)
    expect(copy.readAt).toMatchObject({ ok: true, problems: null })
    expect(copy.rows.every((r: any) => !r.error)).toBe(true)
  })

  // covers: T3
  it('9. it started a job (total_count 1) → that row failed, no created= read', async () => {
    cancelledAm()
    gh.jobsCount[CANCELLED_ID] = 1
    const copy = await write()
    expect(copy.rows.find((r: any) => r.workflow === AM).state).toBe('failed')
    expect(jobsReads()).toHaveLength(1)
    expect(createdReads()).toHaveLength(0)
  })
})
