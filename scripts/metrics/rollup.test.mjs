import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rollup, expandCron, serialize, runRollup, isoWeek, loadData } from './rollup.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const LINES = { a: ['x.yml', 'ci.yml', 'e2e.yml', 'weekly.yml', 'hourly.yml', 'm.yml'] }
let id = 0
const run = (o) => ({ id: ++id, attempt: 1, workflow: 'x.yml', event: 'push', branch: 'main', sha: 's', prs: [], created: '2026-11-04T10:00:00Z', started: '2026-11-04T10:00:00Z', ended: '2026-11-04T10:05:00Z', status: 'completed', conclusion: 'success', ...o })
const R = (rows, extra = {}) => rollup({ runs: rows, jobs: [], lines: LINES, dataCommit: 'abc', ...extra })

test('cancelled and skipped runs are left out of the failure rate', () => {
  const rows = [
    ...['success', 'success', 'failure', 'timed_out', 'cancelled', 'cancelled', 'cancelled', 'skipped', 'skipped'].map(conclusion => run({ conclusion })),
  ]
  const w = R(rows).weeks['2026-W45'].workflows['x.yml']
  assert.deepEqual(w, { runs: 4, failed: 2, rate: 0.5 })
})

test('job failure rate keys by workflow/job', () => {
  const rows = [run({ workflow: 'ci.yml' }), run({ workflow: 'e2e.yml', conclusion: 'failure' })]
  const jobs = rows.map(r => ({ run_id: r.id, attempt: 1, jobs: [{ name: 'build', conclusion: r.conclusion }] }))
  const j = rollup({ runs: rows, jobs, lines: LINES }).weeks['2026-W45'].jobs
  assert.deepEqual(Object.keys(j), ['ci.yml/build', 'e2e.yml/build'])
  assert.equal(j['e2e.yml/build'].rate, 1)
  assert.equal(j['ci.yml/build'].rate, 0)
})

test('jobs_coverage shows a partly fetched week', () => {
  const rows = [run({}), run({}), run({}), run({ conclusion: 'failure' })]
  const jobs = rows.slice(0, 2).map(r => ({ run_id: r.id, attempt: 1, jobs: [] }))
  assert.deepEqual(rollup({ runs: rows, jobs, lines: LINES }).weeks['2026-W45'].jobs_coverage, { eligible_runs: 4, runs_with_jobs: 2 })
})

const snap = (map) => [{ date: '2026-01-01', map }]
// a Wednesday run proves the week has data past the Monday slot
const filler = (wf) => run({ workflow: wf, event: 'push', created: '2026-11-11T12:00:00Z', started: '2026-11-11T12:00:00Z' })

test('a missed cron slot is counted', () => {
  const rows = [run({ workflow: 'weekly.yml', created: '2026-11-02T00:00:00Z' }), filler('weekly.yml')]
  const s = R(rows, { schedules: snap({ 'weekly.yml': ['30 6 * * 1'] }) }).weeks['2026-W45'].schedules['weekly.yml']
  assert.equal(s.slots, 1); assert.equal(s.missed, 1)
})

test('a scheduled run within 2 hours of its slot is not missed', () => {
  const at = (t) => R([
    run({ workflow: 'weekly.yml', event: 'schedule', created: t, started: t }), filler('weekly.yml'),
  ], { schedules: snap({ 'weekly.yml': ['30 6 * * 1'] }) }).weeks['2026-W45'].schedules['weekly.yml'].missed
  assert.equal(at('2026-11-02T08:29:00Z'), 0)
  assert.equal(at('2026-11-02T08:31:00Z'), 1)
})

test('a late, non-success scheduled run counts as missed and failed', () => {
  const t = '2026-11-09T16:43:19Z'
  const rows = [run({ workflow: 'weekly.yml', event: 'schedule', created: t, started: t, conclusion: 'cancelled' }), filler('weekly.yml')]
  const s = R(rows, { schedules: snap({ 'weekly.yml': ['30 6 * * 1'] }) }).weeks['2026-W46'].schedules['weekly.yml']
  assert.deepEqual([s.missed, s.failed_runs, s.total], [1, 1, 2])
})

test('no slots before the workflow\'s first run', () => {
  // first run Wednesday 4 Nov 2026; hourly cron; as_of Thursday 00:00 → Wed's 24 hourly slots the last hour is not yet judgeable
  const rows = [run({ workflow: 'hourly.yml', event: 'schedule', created: '2026-11-04T00:05:00Z', started: '2026-11-04T00:05:00Z' }), run({ workflow: 'x.yml', created: '2026-11-05T00:00:00Z' })]
  const s = R(rows, { schedules: snap({ 'hourly.yml': ['0 * * * *'] }) }).weeks['2026-W45'].schedules['hourly.yml']
  assert.equal(s.slots, 23)
})

test('expandCron', () => {
  const day = Date.UTC(2026, 10, 4)
  assert.equal(expandCron('17 * * * *', day, day + 86400000).length, 24)
  assert.equal(expandCron('0 5 1 * *', Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)).length, 1)
  const mondays = expandCron('30 6 * * 1', Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1))
  assert.equal(mondays.length, 5)
  assert.ok(mondays.every(t => new Date(t).getUTCDay() === 1))
  assert.equal(isoWeek('2026-11-09T00:00:00Z'), '2026-W46')
})

test('rollup is byte-identical on the same data, whatever the input order', () => {
  const rows = [run({}), run({ conclusion: 'failure', workflow: 'ci.yml' }), run({ created: '2026-11-10T01:00:00Z' })]
  const jobs = rows.map(r => ({ run_id: r.id, attempt: 1, jobs: [{ name: 'b', conclusion: r.conclusion }] }))
  const a = serialize(rollup({ runs: rows, jobs, lines: LINES }))
  const b = serialize(rollup({ runs: [...rows].reverse(), jobs: [...jobs].reverse(), lines: LINES }))
  assert.equal(a, b)
})

// --- what happened after a failed job (#4270) ---
const prRun = (o) => run({ workflow: 'ci.yml', event: 'pull_request', branch: 'work-1', sha: 'A', ...o })
const jobLine = (r, conclusion, o = {}) => ({ run_id: r.id, attempt: r.attempt, jobs: [{ name: 'gate', conclusion, started: r.started, ...o }] })
const outcomes = (pairs, week = '2026-W45') => {
  const rows = pairs.map(([r]) => r)
  const jobs = pairs.map(([r, c, o]) => jobLine(r, c, o))
  return rollup({ runs: rows, jobs, lines: LINES }).weeks[week].jobs['ci.yml/gate']
}
const t = (h) => `2026-11-04T${String(h).padStart(2, '0')}:00:00Z`

// covers: T1
test('a failed job that later goes green on the same sha counts as green_same_sha', () => {
  const e = outcomes([[prRun({ created: t(10), conclusion: 'failure' }), 'failure'], [prRun({ created: t(11) }), 'success']])
  assert.equal(e.green_same_sha, 1); assert.equal(e.green_new_sha, 0); assert.equal(e.never_green, 0)
})

// covers: T2
test('a failed job that later goes green on a new sha counts as green_new_sha', () => {
  const e = outcomes([[prRun({ created: t(10) }), 'failure'], [prRun({ created: t(11), sha: 'B' }), 'success']])
  assert.equal(e.green_new_sha, 1); assert.equal(e.green_same_sha, 0)
})

// covers: T3
test('a later green on the same sha wins over one on a new sha', () => {
  const e = outcomes([[prRun({ created: t(10) }), 'failure'], [prRun({ created: t(11), sha: 'B' }), 'success'], [prRun({ created: t(12) }), 'success']])
  assert.equal(e.green_same_sha, 1); assert.equal(e.green_new_sha, 0)
})

// covers: T4
test('a failed job with no later success counts as never_green', () => {
  const e = outcomes([[prRun({ created: t(10) }), 'failure']])
  assert.equal(e.never_green, 1)
})

// covers: T5
test('an earlier success does not count', () => {
  const e = outcomes([[prRun({ created: t(9) }), 'success'], [prRun({ created: t(10) }), 'failure']])
  assert.equal(e.never_green, 1); assert.equal(e.green_same_sha, 0)
})

// covers: T6
test('a later success of another job or on another branch does not count', () => {
  const fail = prRun({ created: t(10) })
  const other = prRun({ created: t(11), branch: 'work-2' })
  const otherJob = prRun({ created: t(12) })
  const jobs = [jobLine(fail, 'failure'), jobLine(other, 'success'), { run_id: otherJob.id, attempt: 1, jobs: [{ name: 'lint', conclusion: 'success' }] }]
  const e = rollup({ runs: [fail, other, otherJob], jobs, lines: LINES }).weeks['2026-W45'].jobs['ci.yml/gate']
  assert.equal(e.never_green, 1); assert.equal(e.green_same_sha, 0); assert.equal(e.green_new_sha, 0)
})

// covers: T7
test('a job that succeeds in a re-run attempt counts as green_on_rerun', () => {
  const r = prRun({ attempt: 2, created: t(10), started: t(12) })
  const e = outcomes([[r, 'success', { started: '2026-11-04T12:01:00Z' }]])
  assert.equal(e.green_on_rerun, 1); assert.equal(e.failed, 0)
})

// covers: T8
test('a failed job of a run with no PR counts as failed_no_pr only', () => {
  const e = outcomes([[run({ workflow: 'ci.yml', event: 'schedule', created: t(10) }), 'failure'], [run({ workflow: 'ci.yml', event: 'schedule', created: t(11) }), 'success']])
  assert.deepEqual([e.failed_no_pr, e.green_same_sha, e.green_new_sha, e.never_green], [1, 0, 0, 0])
})

const mixed = () => {
  const pairs = [
    [prRun({ created: t(1) }), 'failure'], [prRun({ created: t(2) }), 'success'],
    [prRun({ created: t(3), branch: 'work-2' }), 'failure'], [prRun({ created: t(4), branch: 'work-2', sha: 'B' }), 'success'],
    [prRun({ created: t(5), branch: 'work-3' }), 'timed_out'],
    [run({ workflow: 'ci.yml', event: 'push', created: t(6) }), 'failure'],
    [prRun({ created: t(7), branch: 'work-4', attempt: 2, started: t(8) }), 'success', { started: t(9) }],
    [prRun({ created: '2026-11-10T01:00:00Z', branch: 'work-5' }), 'failure'],
  ]
  return { runs: pairs.map(([r]) => r), jobs: pairs.map(([r, c, o]) => jobLine(r, c, o)) }
}

// covers: T9
test('failed equals the sum of the four failure buckets on every job entry', () => {
  const { runs, jobs } = mixed()
  const out = rollup({ runs, jobs, lines: LINES })
  let n = 0
  for (const w of Object.values(out.weeks)) for (const e of Object.values(w.jobs)) {
    assert.equal(e.failed, e.green_same_sha + e.green_new_sha + e.never_green + e.failed_no_pr)
    n++
  }
  assert.ok(n >= 2)
})

// covers: T10
test('outcome keys are byte-identical whatever the input order', () => {
  const { runs, jobs } = mixed()
  const a = serialize(rollup({ runs, jobs, lines: LINES }))
  const b = serialize(rollup({ runs: [...runs].reverse(), jobs: [...jobs].reverse(), lines: LINES }))
  assert.equal(a, b)
  assert.match(a, /"green_new_sha": 1/)
})

// covers: T11
test('a success carried over from an earlier attempt is not green_on_rerun', () => {
  const r = prRun({ attempt: 2, created: t(10), started: t(12) })
  const e = outcomes([[r, 'success', { started: t(10) }]])
  assert.equal(e.green_on_rerun, 0)
})

// covers: T12
test('a pull_request run with no PR number is linked by branch', () => {
  const e = outcomes([[prRun({ created: t(10), prs: [] }), 'failure'], [prRun({ created: t(11), sha: 'B', prs: [] }), 'success']])
  assert.equal(e.green_new_sha, 1); assert.equal(e.failed_no_pr, 0)
})

// --- failed with other PRs, or alone (#4303) ---
const m = (min) => `2026-11-04T10:${String(min).padStart(2, '0')}:00Z`
const at = (iso, plusMin) => new Date(Date.parse(iso) + plusMin * 60000).toISOString().replace('.000Z', 'Z')

// covers: T13
test('the same job failing on three PRs within the window counts as failed_with_others', () => {
  const e = outcomes([
    [prRun({ created: m(0), branch: 'work-1' }), 'failure'],
    [prRun({ created: m(20), branch: 'work-2' }), 'failure'],
    [prRun({ created: m(40), branch: 'work-3' }), 'failure'],
  ])
  assert.equal(e.failed_with_others, 3); assert.equal(e.failed_alone, 0)
})

// covers: T14
test('a job failing on one PR only counts as failed_alone', () => {
  const e = outcomes([[prRun({ created: m(0) }), 'failure']])
  assert.equal(e.failed_alone, 1); assert.equal(e.failed_with_others, 0)
})

// covers: T15
test('two failures on the same PR are not others', () => {
  const e = outcomes([
    [prRun({ created: m(0), branch: 'work-1' }), 'failure'],
    [prRun({ created: m(10), branch: 'work-1', sha: 'B' }), 'failure'],
    [prRun({ created: m(20), branch: 'work-2' }), 'failure'],
  ])
  assert.equal(e.failed_alone, 3); assert.equal(e.failed_with_others, 0)
})

// covers: T16
test('failures of another job, or more than 60 minutes away, are not others', () => {
  const base = '2026-11-04T10:00:00Z'
  const fail = prRun({ created: base, branch: 'work-1' })
  const lintA = prRun({ created: at(base, 5), branch: 'work-2' })
  const lintB = prRun({ created: at(base, 10), branch: 'work-3' })
  const farA = prRun({ created: at(base, 61), branch: 'work-4' })
  const farB = prRun({ created: at(base, -61), branch: 'work-5' })
  const lint = (r) => ({ run_id: r.id, attempt: 1, jobs: [{ name: 'lint', conclusion: 'failure' }] })
  const jobs = [jobLine(fail, 'failure'), lint(lintA), lint(lintB), jobLine(farA, 'failure'), jobLine(farB, 'failure')]
  const out = rollup({ runs: [fail, lintA, lintB, farA, farB], jobs, lines: LINES }).weeks['2026-W45'].jobs['ci.yml/gate']
  assert.equal(out.failed_alone, 3); assert.equal(out.failed_with_others, 0)
})

// covers: T17
test('a run with no PR is tied to the PR run with the same sha', () => {
  const e = outcomes([
    [prRun({ created: t(9), branch: 'work-1', sha: 'A' }), 'success'],
    [run({ workflow: 'ci.yml', event: 'workflow_run', branch: 'main', sha: 'A', prs: [], created: t(10) }), 'failure'],
    [prRun({ created: t(11), branch: 'work-1', sha: 'B' }), 'success'],
  ])
  assert.equal(e.green_new_sha, 1); assert.equal(e.failed_no_pr, 0); assert.equal(e.failed_alone, 1)
})

// covers: T18
test('a run with no PR and an unshared sha is failed_no_pr and neither with others nor alone', () => {
  const e = outcomes([
    [prRun({ created: t(9), sha: 'A' }), 'success'],
    [run({ workflow: 'ci.yml', event: 'workflow_run', branch: 'main', sha: 'Z', prs: [], created: t(10) }), 'failure'],
  ])
  assert.equal(e.failed_no_pr, 1); assert.equal(e.failed_with_others, 0); assert.equal(e.failed_alone, 0)
})

const clusterMixed = () => {
  const { runs, jobs } = mixed()
  const pairs = [
    [prRun({ created: '2026-11-05T10:00:00Z', branch: 'work-7', sha: 'S' }), 'failure'],
    [prRun({ created: '2026-11-05T10:10:00Z', branch: 'work-6', sha: 'S' }), 'failure'],
    [prRun({ created: '2026-11-05T10:20:00Z', branch: 'work-8' }), 'failure'],
    [run({ workflow: 'ci.yml', event: 'workflow_run', branch: 'main', sha: 'S', prs: [], created: '2026-11-05T11:30:00Z' }), 'failure'],
    [run({ workflow: 'ci.yml', event: 'push', branch: 'main', sha: 'N', created: '2026-11-05T10:40:00Z' }), 'failure'],
  ]
  return { runs: [...runs, ...pairs.map(([r]) => r)], jobs: [...jobs, ...pairs.map(([r, c, o]) => jobLine(r, c, o))] }
}

// covers: T19
test('failed splits into with others + alone + no PR, and with others + alone match the green buckets', () => {
  const { runs, jobs } = clusterMixed()
  const out = rollup({ runs, jobs, lines: LINES })
  let n = 0
  for (const w of Object.values(out.weeks)) for (const e of Object.values(w.jobs)) {
    assert.equal(e.failed, e.failed_with_others + e.failed_alone + e.failed_no_pr)
    assert.equal(e.failed_with_others + e.failed_alone, e.green_same_sha + e.green_new_sha + e.never_green)
    n++
  }
  assert.ok(n >= 2)
})

// covers: T20
test('with others / alone are byte-identical whatever the input order', () => {
  const { runs, jobs } = clusterMixed()
  const a = serialize(rollup({ runs, jobs, lines: LINES }))
  const b = serialize(rollup({ runs: [...runs].reverse(), jobs: [...jobs].reverse(), lines: LINES }))
  assert.equal(a, b)
  assert.match(a, /"failed_with_others": 3/)
})

// covers: T21
test('the sha tie picks the smallest branch name whatever the input order', () => {
  const pairs = [
    [prRun({ created: t(8), branch: 'work-2', sha: 'A' }), 'success'],
    [prRun({ created: t(9), branch: 'work-1', sha: 'A' }), 'failure'],
    [run({ workflow: 'ci.yml', event: 'workflow_run', branch: 'main', sha: 'A', prs: [], created: t(10) }), 'failure'],
    [prRun({ created: t(11), branch: 'work-1', sha: 'B' }), 'success'],
  ]
  const runs = pairs.map(([r]) => r)
  const jobs = pairs.map(([r, c]) => jobLine(r, c))
  for (const [rs, js] of [[runs, jobs], [[...runs].reverse(), [...jobs].reverse()]]) {
    const e = rollup({ runs: rs, jobs: js, lines: LINES }).weeks['2026-W45'].jobs['ci.yml/gate']
    assert.equal(e.failed_no_pr, 0)
    assert.equal(e.green_new_sha, 2) // both failures are work-1's, green later on sha B
  }
})

// covers: T22
test('many other PRs passing in the window keep a failure alone (base rate)', () => {
  const pairs = []
  for (let i = 1; i <= 9; i++) pairs.push([prRun({ created: m(i * 5), branch: `work-${i}` }), i <= 3 ? 'failure' : 'success'])
  const e = outcomes(pairs)
  assert.equal(e.failed_alone, 3); assert.equal(e.failed_with_others, 0)
})

function fixtureDir() {
  const d = mkdtempSync(join(tmpdir(), 'metrics-'))
  cpSync(join(HERE, '__fixtures__', 'metrics'), join(d, 'metrics'), { recursive: true })
  return d
}

test('CLI run twice gives identical latest.json; data_commit and as_of come from the data, not the clock', () => {
  const d = fixtureDir()
  runRollup(d)
  const one = readFileSync(join(d, 'metrics', 'latest.json'), 'utf8')
  const out = runRollup(d)
  assert.equal(one, readFileSync(join(d, 'metrics', 'latest.json'), 'utf8'))
  assert.equal(out.as_of, '2026-11-10T10:51:07Z')
  assert.equal(out.data_commit, null) // fixture dir is not a git checkout
  assert.equal(out.weeks['2026-W46'].workflows['loop-station-refresh.yml'].rate, 1)
  assert.equal(out.weeks['2026-W46'].schedules['weekly.yml'].total, 2)
})

test('lines.json lists every workflow exactly once', () => {
  const lines = JSON.parse(readFileSync(join(HERE, 'lines.json'), 'utf8')).lines
  const mapped = Object.values(lines).flat()
  assert.equal(new Set(mapped).size, mapped.length, 'a workflow is listed twice')
  const dir = join(HERE, '..', '..', '.github', 'workflows')
  const files = readdirSync(dir).filter(f => f.endsWith('.yml')).sort()
  assert.deepEqual([...mapped].sort(), files)
})

test('in a git checkout, committing latest.json does not change data_commit or the bytes', async () => {
  const { execFileSync } = await import('node:child_process')
  const d = fixtureDir()
  const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
  g('init', '-q')
  g('add', '.')
  g('commit', '-q', '-m', 'data')
  runRollup(d)
  const one = readFileSync(join(d, 'metrics', 'latest.json'), 'utf8')
  g('add', '.')
  g('commit', '-q', '-m', 'rollup')
  const out = runRollup(d)
  assert.ok(out.data_commit)
  assert.equal(one, readFileSync(join(d, 'metrics', 'latest.json'), 'utf8'))
  assert.equal(g('status', '--porcelain').trim(), '')
})

test('data_commit needs full history: a --depth 1 clone reports the newest commit, a full clone the last data commit', async () => {
  const { execFileSync } = await import('node:child_process')
  const src = fixtureDir()
  const g = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim()
  g(src, 'init', '-q')
  g(src, 'add', '.')
  g(src, 'commit', '-q', '-m', 'data')
  writeFileSync(join(src, 'metrics', 'runs', 'extra.jsonl'), '')
  g(src, 'add', '.')
  g(src, 'commit', '-q', '-m', 'run record')
  const dataCommit = g(src, 'rev-parse', 'HEAD')
  runRollup(src)
  g(src, 'add', '.')
  g(src, 'commit', '-q', '-m', 'rollup')
  const newest = g(src, 'rev-parse', 'HEAD')
  assert.notEqual(dataCommit, newest)

  const shallow = mkdtempSync(join(tmpdir(), 'rollup-shallow-'))
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${src}`, shallow])
  // Expected: the shallow clone only has the newest (rollup) commit, so git log -1 returns it — the bug fetch-depth: 0 avoids.
  assert.equal(runRollup(shallow).data_commit, newest)

  const full = mkdtempSync(join(tmpdir(), 'rollup-full-'))
  execFileSync('git', ['clone', '-q', `file://${src}`, full])
  // Expected: the full clone skips the rollup commit and returns the last commit that touched metrics data.
  assert.equal(runRollup(full).data_commit, dataCommit)
})

// --- GitHub call counts (#4786) ---
const gh = (name, workflow, created, o = {}) => ({ name, run_id: 1, workflow, job: 'j', attempt: 1, created, core: 0, graphql: 0, search: 0, other: 0, paged: 0, refused: 0, w: 0, ...o })
const GH_ROWS = [
  gh('n1', 'ci', '2026-11-15T22:10:00Z', { core: 10, graphql: 2, paged: 3, w: 100 }), // Sun, W46
  gh('n2', 'pi-worker', '2026-11-15T22:40:00Z', { core: 5, search: 1, other: 4, refused: 1 }),
  gh('n3', 'ci', '2026-11-16T09:05:00Z', { core: 7, w: 50 }), // Mon, W47 (newest)
  gh('n4', 'ci', '2026-11-16T09:55:00Z', { graphql: 3 }),
  gh('n5', 'ci', '2026-11-08T12:00:00Z', { core: 1 }), // 8 days before the newest: by_week only
]

test('C11 gh_calls: exact by_week and by_hour; totals leave out w; old rows stay out of by_hour', () => {
  const { gh_calls } = R([run({})], { ghCalls: GH_ROWS })
  const e = (o) => ({ jobs: 0, core: 0, graphql: 0, search: 0, other: 0, paged: 0, refused: 0, w: 0, total: 0, ...o })
  assert.deepEqual(gh_calls.by_week, {
    '2026-W45': { ci: e({ jobs: 1, core: 1, total: 1 }) },
    '2026-W46': { ci: e({ jobs: 1, core: 10, graphql: 2, paged: 3, w: 100, total: 12 }), 'pi-worker': e({ jobs: 1, core: 5, search: 1, other: 4, refused: 1, total: 10 }) },
    '2026-W47': { ci: e({ jobs: 2, core: 7, graphql: 3, w: 50, total: 10 }) },
  })
  assert.deepEqual(gh_calls.by_hour, {
    '2026-11-15T22': { total: 22, core: 15, graphql: 2, search: 1, other: 4, by_workflow: { ci: 12, 'pi-worker': 10 } },
    '2026-11-16T09': { total: 10, core: 7, graphql: 3, search: 0, other: 0, by_workflow: { ci: 10 } },
  })
})

test('C11 gh_calls with no rows is empty; shuffled input gives the same bytes', () => {
  assert.deepEqual(R([run({})]).gh_calls, { by_hour: {}, by_week: {} })
  const a = serialize(R([run({})], { ghCalls: GH_ROWS }))
  const b = serialize(R([run({})], { ghCalls: [GH_ROWS[3], GH_ROWS[0], GH_ROWS[4], GH_ROWS[2], GH_ROWS[1]] }))
  assert.equal(a, b)
})

test('C11 loadData reads metrics/gh-calls/*.jsonl', () => {
  const d = mkdtempSync(join(tmpdir(), 'rollup-gh-'))
  mkdirSync(join(d, 'metrics', 'gh-calls'), { recursive: true })
  writeFileSync(join(d, 'metrics', 'gh-calls', '2026-11-15.jsonl'), GH_ROWS.slice(0, 2).map(r => `${JSON.stringify(r)}\n`).join(''))
  writeFileSync(join(d, 'metrics', 'gh-calls', '2026-11-16.jsonl'), GH_ROWS.slice(2, 4).map(r => `${JSON.stringify(r)}\n`).join(''))
  assert.deepEqual(loadData(d).ghCalls, GH_ROWS.slice(0, 4))
})
