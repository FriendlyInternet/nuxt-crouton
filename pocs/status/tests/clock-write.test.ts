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
    // the cache stub throws, so every one of them was fresh. + 6: one unfiltered read each for the six missed rows
    // (label-ready-epics, skills-digest, housekeeping, quality-digest, weekly, pipeline-review) — #6140.
    expect(fetchSpy).toHaveBeenCalledTimes(2 * N + 6)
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

// T2 (#6140): GitHub's filtered run list answered with old data (sighting 3, 1 Jan 21:41): the only clock run it
// listed for AM was 05:10:15, though the stored row already had the 20:10:15 run. The writer checks before it believes.
describe('writeClock — a filtered answer older than the stored row (#6140)', () => {
  const NOW3 = '2027-01-01T21:41:00Z' // AM due 21:10
  const STORED_AT = '2027-01-01T20:10:15Z'
  const OLD_RUN = run(AM, { id: 2, created_at: '2027-01-01T05:10:15Z' })
  const STORED_RUN = run(AM, { id: 1, created_at: STORED_AT })
  const FRESH_RUN = run(AM, { id: 3, created_at: '2027-01-01T21:10:15Z' })
  const storedLastRun = { id: 1, url: `https://gh/${AM}`, createdAt: STORED_AT, status: 'completed', conclusion: 'success' }
  const amRow = (copy: any) => copy.rows.find((r: any) => r.workflow === AM)
  const allReads = () => paths().filter(p => p.includes(`${AM}/runs?per_page=100`))

  async function storeEarlier() {
    await kv.setItem(KEY, {
      rows: [{ workflow: AM, schedule: 's', about: 'a', lastDue: '2027-01-01T20:10:00.000Z', nextDue: null, lastRun: storedLastRun, state: 'ok' }],
      readAt: { at: '2027-01-01T20:41:00.000Z', ok: true, problems: null, lastOkAt: '2027-01-01T20:41:00.000Z' }
    })
  }
  beforeEach(async () => {
    gh.workflowRuns[AM] = [OLD_RUN]
    await storeEarlier()
  })
  /** `n` non-clock runs, newest first, all created after the 21:10 slot. */
  const laterThanSlot = (n: number) => Array.from({ length: n }, (_, k) => run(AM, {
    id: 1000 + k, event: 'push', display_title: 'other', actor: { login: 'pmcp' },
    created_at: new Date(Date.parse('2027-01-01T21:40:00Z') - k * 5_000).toISOString()
  }))

  // covers: T2
  it('the bug: the unfiltered list has the 21:10:15 clock run → ok with that run (main wrote missed)', async () => {
    gh.allRuns[AM] = [FRESH_RUN, OLD_RUN]
    const row = amRow(await write({ now: NOW3 }))
    expect(row.state).toBe('ok')
    expect(row.lastRun).toMatchObject({ id: 3, createdAt: '2027-01-01T21:10:15Z' })
    expect(allReads()).toEqual([`${REPO}/actions/workflows/${AM}/runs?per_page=100`])
  })

  // covers: T2
  it('stale, and no clock run in the slot in either list → unknown STALE_ANSWER, stored lastRun kept, copy ok', async () => {
    const copy = await write({ now: NOW3 })
    expect(amRow(copy)).toMatchObject({ state: 'unknown', error: 'GitHub\'s answer for this job was out of date', lastRun: storedLastRun })
    expect(copy.readAt.ok).toBe(true)
  })

  // covers: T2
  it('stale, and the unfiltered read fails → unknown STALE_ANSWER', async () => {
    gh.failAll[AM] = true
    expect(amRow(await write({ now: NOW3 }))).toMatchObject({ state: 'unknown', error: 'GitHub\'s answer for this job was out of date', lastRun: storedLastRun })
  })

  // covers: T2
  it('a real miss: both lists end at the stored 20:10:15 run and reach past the slot → missed', async () => {
    gh.workflowRuns[AM] = [STORED_RUN, OLD_RUN]
    const row = amRow(await write({ now: NOW3 }))
    expect(row.state).toBe('missed')
    expect(row.lastRun.id).toBe(1)
  })

  // covers: T2
  it('missed, the unfiltered read fails, nothing older → unknown with "GitHub 500"', async () => {
    gh.workflowRuns[AM] = [STORED_RUN]
    gh.failAll[AM] = true
    expect(amRow(await write({ now: NOW3 }))).toMatchObject({ state: 'unknown', error: 'GitHub 500', lastRun: storedLastRun })
  })

  // covers: T2
  it('three full pages all after the slot → unknown NOT_CHECKED, pages 2 and 3 asked, no page 4', async () => {
    gh.workflowRuns[AM] = [STORED_RUN]
    gh.allRuns[AM] = laterThanSlot(350)
    const row = amRow(await write({ now: NOW3 }))
    expect(row).toMatchObject({ state: 'unknown', error: 'GitHub\'s list did not go back far enough to check this job', lastRun: storedLastRun })
    expect(allReads()).toEqual([
      `${REPO}/actions/workflows/${AM}/runs?per_page=100`,
      `${REPO}/actions/workflows/${AM}/runs?per_page=100&page=2`,
      `${REPO}/actions/workflows/${AM}/runs?per_page=100&page=3`
    ])
  })

  // covers: T2
  it('a full page whose oldest run is before the slot → no page 2, the miss stands', async () => {
    gh.workflowRuns[AM] = [STORED_RUN]
    gh.allRuns[AM] = [...laterThanSlot(99), STORED_RUN]
    expect(amRow(await write({ now: NOW3 })).state).toBe('missed')
    expect(allReads()).toEqual([`${REPO}/actions/workflows/${AM}/runs?per_page=100`])
  })

  // covers: T2
  it('no stored copy + an old filtered list → the unfiltered run decides', async () => {
    await kv.removeItem(KEY)
    gh.allRuns[AM] = [FRESH_RUN, OLD_RUN]
    const row = amRow(await write({ now: NOW3 }))
    expect(row.state).toBe('ok')
    expect(row.lastRun.id).toBe(3)
  })

  // covers: T2 — table row 1
  it('the first read fails → unknown with the reason, the stored lastRun kept', async () => {
    gh.failWorkflow[AM] = 500
    expect(amRow(await write({ now: NOW3 }))).toMatchObject({ state: 'unknown', error: 'GitHub 500', lastRun: storedLastRun })
  })

  // covers: T2
  it('#4269: a cancelled clock run seen only in the unfiltered list, replaced by a success → ok with the success', async () => {
    const cancelledAt = '2027-01-01T21:13:00Z'
    gh.allRuns[AM] = [run(AM, { id: CANCELLED_ID, conclusion: 'cancelled', created_at: cancelledAt }), OLD_RUN]
    gh.jobsCount[CANCELLED_ID] = 0
    gh.laterRuns = [run(AM, { id: 88, event: 'workflow_run', created_at: '2027-01-01T21:13:20Z', display_title: 'other', actor: { login: 'pmcp' } })]
    const row = amRow(await write({ now: NOW3 }))
    expect(row.state).toBe('ok')
    expect(row.lastRun.id).toBe(88)
    expect(paths()).toContain(`${REPO}/actions/workflows/${AM}/runs?per_page=20&created=${cancelledAt}..2027-01-01T21:33:00.000Z`)
  })

  // covers: T2
  it('no row in doubt → only the 2 reads per job, no unfiltered read', async () => {
    await kv.removeItem(KEY)
    const { lastDue } = await import('../server/utils/clock-status-core')
    const now = new Date(NOW3)
    for (const j of CLOCK_JOBS) {
      const due = lastDue(j, now)!.getTime()
      gh.workflowRuns[j.workflow] = [run(j.workflow, { created_at: new Date(due + 60_000).toISOString() })]
    }
    const copy = await write({ now: NOW3 })
    expect(copy.rows.some((r: any) => r.state === 'missed' || r.state === 'unknown')).toBe(false)
    expect(paths().filter(p => p.includes('runs?per_page=100'))).toEqual([])
    expect(fetchSpy).toHaveBeenCalledTimes(2 * N)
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
