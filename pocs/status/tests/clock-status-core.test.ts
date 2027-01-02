import { describe, expect, it } from 'vitest'
import { CLOCK_JOBS, dueJobs, type ClockJob } from '../server/utils/clock-jobs'
import {
  NOT_CHECKED, STALE_ANSWER, clockKey, clockRead, inDoubt, jobStatus, lastDue, nextDue, olderThanStored, readError, scheduleWords, settle,
  unknownStatus, unsureStatus, type GhRun, type JobStatus
} from '../server/utils/clock-status-core'

const job = (wf: string) => CLOCK_JOBS.find(j => j.workflow === wf) as ClockJob
const HOURLY = job('automerge-epic-subpr.yml') // :17 → slot :10
const DAILY = job('quality-digest.yml') // 06:30
const WEEKLY = job('weekly.yml') // Mon 06:30
const MONTHLY = job('skills-digest.yml') // 1st 05:00
const at = (iso: string) => new Date(iso)
const iso = (d: Date | null) => d?.toISOString()

describe('lastDue / nextDue', () => {
  // covers: T1
  it('hourly (:17) job: the :10 slot of this hour / the next hour', () => {
    expect(iso(lastDue(HOURLY, at('2026-11-19T10:25:00Z')))).toBe('2026-11-19T10:10:00.000Z')
    expect(iso(nextDue(HOURLY, at('2026-11-19T10:25:00Z')))).toBe('2026-11-19T11:10:00.000Z')
    expect(iso(lastDue(HOURLY, at('2026-11-19T10:12:00Z')))).toBe('2026-11-19T10:10:00.000Z') // inside the slot
    expect(iso(lastDue(HOURLY, at('2026-11-19T10:05:00Z')))).toBe('2026-11-19T09:10:00.000Z')
    expect(iso(nextDue(HOURLY, at('2026-11-19T10:05:00Z')))).toBe('2026-11-19T10:10:00.000Z')
  })

  // covers: T1
  it('daily (06:30) job', () => {
    expect(iso(lastDue(DAILY, at('2026-11-19T07:00:00Z')))).toBe('2026-11-19T06:30:00.000Z')
    expect(iso(nextDue(DAILY, at('2026-11-19T07:00:00Z')))).toBe('2026-11-20T06:30:00.000Z')
    expect(iso(lastDue(DAILY, at('2026-11-19T06:05:00Z')))).toBe('2026-11-18T06:30:00.000Z')
    expect(iso(nextDue(DAILY, at('2026-11-19T06:05:00Z')))).toBe('2026-11-19T06:30:00.000Z')
  })

  // covers: T1
  it('weekly (Mon 06:30) job', () => {
    // 2026-11-19 is a Thursday; Mondays are the 16th and 23rd.
    expect(iso(lastDue(WEEKLY, at('2026-11-19T12:00:00Z')))).toBe('2026-11-16T06:30:00.000Z')
    expect(iso(nextDue(WEEKLY, at('2026-11-19T12:00:00Z')))).toBe('2026-11-23T06:30:00.000Z')
    expect(iso(lastDue(WEEKLY, at('2026-11-16T06:35:00Z')))).toBe('2026-11-16T06:30:00.000Z')
  })

  // covers: T1
  it('monthly (1st 05:00) job looks back across a whole month', () => {
    expect(iso(lastDue(MONTHLY, at('2026-11-30T23:55:00Z')))).toBe('2026-11-01T05:00:00.000Z')
    expect(iso(nextDue(MONTHLY, at('2026-11-30T23:55:00Z')))).toBe('2026-12-01T05:00:00.000Z')
    expect(iso(lastDue(MONTHLY, at('2026-11-01T04:55:00Z')))).toBe('2026-10-01T05:00:00.000Z')
  })

  // covers: T1
  it('every job: lastDue and nextDue are slots dueJobs itself picks', () => {
    const now = at('2026-11-19T12:34:00Z')
    for (const j of CLOCK_JOBS) {
      const last = lastDue(j, now) as Date
      const next = nextDue(j, now) as Date
      expect(dueJobs(last)).toContain(j)
      expect(dueJobs(next)).toContain(j)
      expect(last.getTime()).toBeLessThanOrEqual(now.getTime())
      expect(next.getTime()).toBeGreaterThan(now.getTime())
    }
  })
})

describe('scheduleWords', () => {
  it('says the timing in plain words', () => {
    expect(scheduleWords(HOURLY)).toBe('every hour, :10–:20')
    expect(scheduleWords(DAILY)).toBe('daily 06:30 UTC')
    expect(scheduleWords(WEEKLY)).toBe('Mondays 06:30 UTC')
    expect(scheduleWords(MONTHLY)).toBe('1st of the month 05:00 UTC')
  })
})

describe('jobStatus', () => {
  const NAME = 'Automerge epic sub-PRs'
  let id = 0
  const run = (over: Partial<GhRun> & { created_at: string }): GhRun => ({
    id: ++id,
    html_url: `https://github.com/r/actions/runs/${id}`,
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    display_title: NAME,
    actor: { login: 'nuxt-harness[bot]' },
    ...over
  })
  const status = (now: string, runs: GhRun[]) => jobStatus(HOURLY, at(now), runs, NAME)

  // covers: T2
  it('clock run 3 min after the slot, success → ok (and it is the lastRun)', () => {
    const r = run({ created_at: '2026-11-19T10:13:00Z' })
    const s = status('2026-11-19T10:45:00Z', [r])
    expect(s.state).toBe('ok')
    expect(s.lastDue).toBe('2026-11-19T10:10:00.000Z')
    expect(s.lastRun?.url).toBe(r.html_url)
  })

  // covers: T2
  it('skipped counts as ok', () => {
    expect(status('2026-11-19T10:45:00Z', [run({ created_at: '2026-11-19T10:13:00Z', conclusion: 'skipped' })]).state).toBe('ok')
  })

  // covers: T2
  it('in progress → running', () => {
    expect(status('2026-11-19T10:15:00Z', [run({ created_at: '2026-11-19T10:13:00Z', status: 'in_progress', conclusion: null })]).state).toBe('running')
  })

  // covers: T2
  it('failure / cancelled / timed_out → failed', () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
      expect(status('2026-11-19T10:45:00Z', [run({ created_at: '2026-11-19T10:13:00Z', conclusion })]).state).toBe('failed')
    }
  })

  // covers: T2
  it('only a run started by someone else, or none, slot 30 min ago → missed', () => {
    expect(status('2026-11-19T10:40:00Z', [run({ created_at: '2026-11-19T10:13:00Z', actor: { login: 'pmcp' } })]).state).toBe('missed')
    expect(status('2026-11-19T10:40:00Z', []).state).toBe('missed')
  })

  // covers: T2
  it('a bot run titled "automerge #123" inside the slot → missed', () => {
    expect(status('2026-11-19T10:40:00Z', [run({ created_at: '2026-11-19T10:13:00Z', display_title: 'automerge #123' })]).state).toBe('missed')
  })

  // covers: T2
  it('five newer hand runs by the owner do not hide a clock run in the slot', () => {
    const hand = [1, 2, 3, 4, 5].map(i => run({ created_at: `2026-11-19T10:3${i}:00Z`, actor: { login: 'pmcp' }, conclusion: 'failure' }))
    const s = status('2026-11-19T10:40:00Z', [...hand, run({ created_at: '2026-11-19T10:12:00Z' })])
    expect(s.state).toBe('ok')
  })

  // covers: T2
  it('slot 5 min ago and no run → due', () => {
    expect(status('2026-11-19T10:15:00Z', []).state).toBe('due')
  })

  // covers: T2
  it('a run from an older slot does not count for the latest one', () => {
    const old = run({ created_at: '2026-11-19T09:12:00Z' })
    const s = status('2026-11-19T10:40:00Z', [old])
    expect(s.state).toBe('missed')
    expect(s.lastRun?.id).toBe(old.id) // still shown as the last run
  })

  // covers: T2
  it('a run created more than 20 min after the slot start is not the slot run', () => {
    expect(status('2026-11-19T10:50:00Z', [run({ created_at: '2026-11-19T10:31:00Z' })]).state).toBe('missed')
  })
})

describe('jobStatus before the job moved to the clock', () => {
  const LABEL_READY = job('label-ready-epics.yml') // daily 05:00, on the clock since 19 Nov 07:45 UTC
  const clockRun = (wf: string, created_at: string): GhRun => ({
    id: 1, html_url: 'u', event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
    created_at, display_title: wf, actor: { login: 'nuxt-harness[bot]' }
  })

  it('weekly, lastDue Mon 16 Nov 06:30 UTC (before its move) → before-clock, never missed', () => {
    const s = jobStatus(WEEKLY, at('2026-11-19T12:00:00Z'), [], 'Weekly')
    expect(s.lastDue).toBe('2026-11-16T06:30:00.000Z')
    expect(s.state).toBe('before-clock')
  })

  it('daily, lastDue 19 Nov 05:00 UTC (before its move) → before-clock', () => {
    const s = jobStatus(LABEL_READY, at('2026-11-19T12:00:00Z'), [], 'Label ready epics')
    expect(s.lastDue).toBe('2026-11-19T05:00:00.000Z')
    expect(s.state).toBe('before-clock')
  })

  it('the same daily job on 20 Nov 05:30 UTC with no clock run → missed', () => {
    expect(jobStatus(LABEL_READY, at('2026-11-20T05:30:00Z'), [], 'Label ready epics').state).toBe('missed')
  })

  it('a clock run since the move means an old slot is the clock\'s again → missed', () => {
    const runs = [clockRun('Weekly', '2026-11-19T08:00:00Z')]
    expect(jobStatus(WEEKLY, at('2026-11-19T12:00:00Z'), runs, 'Weekly').state).toBe('missed')
  })

  it('every job carries its about line and a valid since', () => {
    for (const j of CLOCK_JOBS) {
      expect(j.about.length).toBeGreaterThan(20)
      expect(Number.isNaN(Date.parse(j.since))).toBe(false)
      expect(jobStatus(j, at('2026-11-19T12:00:00Z'), [], 'x').about).toBe(j.about)
    }
  })
})

describe('jobStatus — a cancelled clock run replaced by a newer run (#4269)', () => {
  const NAME = 'Automerge epic sub-PRs'
  const NOW = '2026-11-19T10:45:00Z'
  const cancelled: GhRun = {
    id: 100, html_url: 'https://gh/runs/100', event: 'workflow_dispatch', status: 'completed', conclusion: 'cancelled',
    created_at: '2026-11-19T10:13:00Z', display_title: NAME, actor: { login: 'nuxt-harness[bot]' }
  }
  const later = (over: Partial<GhRun>): GhRun => ({
    id: 200, html_url: 'https://gh/runs/200', event: 'workflow_run', status: 'completed', conclusion: 'success',
    created_at: '2026-11-19T10:14:00Z', display_title: 'something else', actor: { login: 'pmcp' }, ...over
  })
  const status = (runs: GhRun[], replacedBy?: GhRun[]) => jobStatus(HOURLY, at(NOW), runs, NAME, replacedBy)

  // covers: T5
  it('1. a later success by another actor/event at 10:14 → ok, lastRun is that run', () => {
    const s = status([cancelled], [cancelled, later({})])
    expect(s.state).toBe('ok')
    expect(s.lastRun?.id).toBe(200)
    expect(s.lastRun?.url).toBe('https://gh/runs/200')
  })

  // covers: T5
  it('2. the later run still in progress → running', () => {
    const s = status([cancelled], [later({ status: 'in_progress', conclusion: null })])
    expect(s.state).toBe('running')
    expect(s.lastRun?.id).toBe(200)
  })

  // covers: T5
  it('3. the later run failed → failed', () => {
    const s = status([cancelled], [later({ conclusion: 'failure' })])
    expect(s.state).toBe('failed')
    expect(s.lastRun?.id).toBe(100)
  })

  // covers: T5
  it('4. the only later success is 21 min after → failed', () => {
    expect(status([cancelled], [later({ created_at: '2026-11-19T10:34:00Z' })]).state).toBe('failed')
  })

  // covers: T5
  it('5. no replacedBy (it started a job), a later success in runs → failed', () => {
    const clockSuccess = later({ event: 'workflow_dispatch', display_title: NAME, actor: { login: 'nuxt-harness[bot]' }, created_at: '2026-11-19T10:14:00Z' })
    // the cancelled run is the newer clock run in the slot here, so it is the slot run
    const s = status([{ ...cancelled, created_at: '2026-11-19T10:15:00Z' }, clockSuccess])
    expect(s.state).toBe('failed')
  })

  // covers: T5
  it('6. a clock run that failed (not cancelled) with a later success → still failed', () => {
    expect(status([{ ...cancelled, conclusion: 'failure' }], [later({})]).state).toBe('failed')
  })

  // covers: T5
  it('several later successes → the earliest one is the lastRun', () => {
    const s = status([cancelled], [later({ id: 300, created_at: '2026-11-19T10:20:00Z' }), later({})])
    expect(s.lastRun?.id).toBe(200)
  })
})

describe('readError', () => {
  it('a 403 means the token lacks Actions: read', () => {
    expect(readError('GitHub 403 Forbidden')).toBe('the status token needs Actions: read')
    expect(readError('GitHub 500 Internal Server Error')).toBe('GitHub 500 Internal Server Error')
  })
})

// T2 (#6132): the Clock list's stored copy — its KV key and when the writer's read counts as failed.
describe('clockRead / clockKey (#6132)', () => {
  const row = (workflow: string, over: Partial<JobStatus> = {}): JobStatus => ({
    workflow, schedule: 's', about: 'a', lastDue: null, nextDue: null, lastRun: null, state: 'ok', error: null, ...over
  })
  const unknown = (workflow: string, error: string) => row(workflow, { state: 'unknown', error })

  // covers: T2
  it('every row readable → a good read with those rows', () => {
    const rows = [row('a.yml'), row('b.yml', { state: 'missed' })]
    expect(clockRead(rows)).toEqual({ rows, error: null })
  })
  // covers: T2
  it('one row unknown with an error, the others readable → a good read that keeps that row', () => {
    const rows = [row('a.yml'), unknown('b.yml', 'GitHub 500')]
    expect(clockRead(rows)).toEqual({ rows, error: null })
  })
  // covers: T2
  it('every row unknown with an error → a failed read with the first error', () => {
    const rows = [unknown('a.yml', 'the status token needs Actions: read'), unknown('b.yml', 'GitHub 500')]
    expect(clockRead(rows)).toEqual({ rows: null, error: 'the status token needs Actions: read' })
  })
  // covers: T2
  it('clockKey is status-clock:<team>', () => {
    expect(clockKey('t1')).toBe('status-clock:t1')
  })
})

// T1 (#6140): GitHub's filtered run list sometimes answers with old data — the rules that stop the writer believing it.
describe('olderThanStored / unsureStatus / inDoubt / settle (#6140)', () => {
  const NOW = at('2027-01-01T21:41:00Z') // sighting 3: AM due 21:10
  const STORED = '2027-01-01T20:10:15Z'
  const withRun = (createdAt: string | null): Pick<JobStatus, 'lastRun'> => ({ lastRun: createdAt ? { id: 1, createdAt } : null })
  const prev = withRun(STORED)
  const row = (state: JobStatus['state'], createdAt: string | null): JobStatus => ({
    ...unknownStatus(HOURLY, NOW, 'x'), error: undefined, state, lastRun: createdAt ? { id: 9, createdAt } : null
  })

  // covers: T1
  it('olderThanStored: no predecessor → false', () => {
    expect(olderThanStored(null, withRun('2027-01-01T05:10:15Z'))).toBe(false)
    expect(olderThanStored(undefined, withRun(null))).toBe(false)
  })
  // covers: T1
  it('olderThanStored: predecessor without a run → false', () => {
    expect(olderThanStored(withRun(null), withRun('2027-01-01T05:10:15Z'))).toBe(false)
  })
  // covers: T1
  it('olderThanStored: the same run, or a newer one → false', () => {
    expect(olderThanStored(prev, withRun(STORED))).toBe(false)
    expect(olderThanStored(prev, withRun('2027-01-01T21:10:15Z'))).toBe(false)
  })
  // covers: T1
  it('olderThanStored: at most 20 min earlier → false; one hour earlier → true', () => {
    expect(olderThanStored(prev, withRun('2027-01-01T19:50:15Z'))).toBe(false)
    expect(olderThanStored(prev, withRun('2027-01-01T19:10:15Z'))).toBe(true)
  })
  // covers: T1
  it('olderThanStored: no run where the predecessor had one → true', () => {
    expect(olderThanStored(prev, withRun(null))).toBe(true)
  })
  // covers: T1
  it('unsureStatus: unknown, the reason, the predecessor\'s lastRun (or null), due times as unknownStatus', () => {
    const base = unknownStatus(HOURLY, NOW, STALE_ANSWER)
    const s = unsureStatus(HOURLY, NOW, STALE_ANSWER, prev)
    expect(s).toEqual({ ...base, lastRun: prev.lastRun })
    expect(s).toMatchObject({ state: 'unknown', error: STALE_ANSWER, lastDue: '2027-01-01T21:10:00.000Z' })
    expect(unsureStatus(HOURLY, NOW, 'GitHub 500', null).lastRun).toBeNull()
    expect(unsureStatus(HOURLY, NOW, 'GitHub 500', withRun(null)).lastRun).toBeNull()
  })
  // covers: T1
  it('inDoubt: a missed row, or one older than stored; otherwise not', () => {
    expect(inDoubt(row('missed', null), null)).toBe(true)
    expect(inDoubt(row('ok', '2027-01-01T05:10:15Z'), prev)).toBe(true)
    expect(inDoubt(row('ok', '2027-01-01T21:10:15Z'), prev)).toBe(false)
    expect(inDoubt(row('ok', '2027-01-01T21:10:15Z'), null)).toBe(false)
  })

  // covers: T1 — settle, table row 2
  it('settle: not in doubt (confirm null) → the first row', () => {
    const first = row('ok', '2027-01-01T21:10:15Z')
    expect(settle(first, null, prev, HOURLY, NOW)).toBe(first)
  })
  // covers: T1 — row 3
  it('settle: confirming read failed and the first row is older than stored → unknown STALE_ANSWER, stored lastRun', () => {
    const s = settle(row('missed', '2027-01-01T05:10:15Z'), { error: 'GitHub 500' }, prev, HOURLY, NOW)
    expect(s).toMatchObject({ state: 'unknown', error: STALE_ANSWER, lastRun: prev.lastRun })
  })
  // covers: T1 — row 4
  it('settle: confirming read failed, nothing older → unknown with the read\'s error', () => {
    expect(settle(row('missed', null), { error: 'GitHub 500' }, null, HOURLY, NOW)).toMatchObject({ state: 'unknown', error: 'GitHub 500', lastRun: null })
    expect(settle(row('missed', null), { error: 'GitHub 403 Forbidden' }, null, HOURLY, NOW).error).toBe('the status token needs Actions: read')
  })
  // covers: T1 — row 5
  it('settle: the confirming row is also older than stored → unknown STALE_ANSWER', () => {
    const s = settle(row('missed', '2027-01-01T05:10:15Z'), { row: row('missed', '2027-01-01T05:10:15Z'), reaches: true }, prev, HOURLY, NOW)
    expect(s).toMatchObject({ state: 'unknown', error: STALE_ANSWER, lastRun: prev.lastRun })
  })
  // covers: T1 — row 6
  it('settle: still missed but the unfiltered list did not reach the slot → unknown NOT_CHECKED', () => {
    const s = settle(row('missed', null), { row: row('missed', null), reaches: false }, null, HOURLY, NOW)
    expect(s).toMatchObject({ state: 'unknown', error: NOT_CHECKED })
  })
  // covers: T1 — row 7
  it('settle: otherwise the confirming row (a real miss, or the run the filtered list lacked)', () => {
    const miss = row('missed', '2027-01-01T20:10:15Z')
    expect(settle(row('missed', null), { row: miss, reaches: true }, prev, HOURLY, NOW)).toBe(miss)
    const found = row('ok', '2027-01-01T21:10:15Z')
    expect(settle(row('missed', '2027-01-01T05:10:15Z'), { row: found, reaches: false }, prev, HOURLY, NOW)).toBe(found)
  })
})

