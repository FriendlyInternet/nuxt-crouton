/**
 * #2819 contract — when the owner's lgtm merges an epic PR into main.
 *
 *   node --test scripts/epic-merge-decision.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideEpicMerge, redChecksOutsideGates, mainCheckRuns, readEpicChecks, readMainRuns, reportLine } from './epic-merge-decision.mjs'
import { ownerMergeGo } from './lib/owner-merge-go.mjs'
import { liveCheckRuns } from './lib/required-check-state.mjs'

const run = (name, status = 'completed', conclusion = 'success', started_at = '2026-01-01T00:00:00Z') =>
  ({ name, status, conclusion, started_at })
const green = [run('CI Gate'), run('E2E Gate')]
const pr = (o = {}) => ({ state: 'open', draft: false, head: { ref: 'epic/1-x' }, base: { ref: 'main' }, ...o })
const owner = (body = 'lgtm') => ({ body, author_association: 'OWNER', user: { type: 'User' } })
const decide = (o = {}) => decideEpicMerge({ comment: owner(), pr: pr(), checkRuns: green, ...o })

test('green gates + owner lgtm merges', () => assert.equal(decide().action, 'merge'))
test('✅ also merges', () => assert.equal(decide({ comment: owner('✅') }).action, 'merge'))
test('red CI Gate does not merge and names the check', () => {
  const d = decide({ checkRuns: [run('CI Gate', 'completed', 'failure'), run('E2E Gate')] })
  assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['CI Gate'])
})
test('red wins over pending', () => {
  const d = decide({ checkRuns: [run('CI Gate', 'completed', 'failure')] })
  assert.equal(d.action, 'red')
})
test('missing gate waits, never merges', () => {
  const d = decide({ checkRuns: [run('CI Gate')] })
  assert.equal(d.action, 'wait'); assert.deepEqual(d.pending, ['E2E Gate'])
})
test('in-progress gate waits', () =>
  assert.equal(decide({ checkRuns: [run('CI Gate'), run('E2E Gate', 'in_progress', null)] }).action, 'wait'))
test('a later green re-run supersedes an earlier red', () =>
  assert.equal(decide({ checkRuns: [run('CI Gate', 'completed', 'failure', '2026-01-01T00:00:00Z'),
    run('CI Gate', 'completed', 'success', '2026-01-01T01:00:00Z'), run('E2E Gate')] }).action, 'merge'))
test('cancelled counts as red', () =>
  assert.equal(decide({ checkRuns: [run('CI Gate', 'completed', 'cancelled'), run('E2E Gate')] }).action, 'red'))
test('non-owner is ignored', () =>
  assert.equal(decide({ comment: { ...owner(), author_association: 'CONTRIBUTOR' } }).action, 'ignore'))
test('bot is ignored', () =>
  assert.equal(decide({ comment: { ...owner(), user: { type: 'Bot' } } }).action, 'ignore'))
test('discussing lgtm is not approval', () =>
  assert.equal(decide({ comment: owner('I would not lgtm this yet') }).action, 'ignore'))
test('non-epic head, non-main base, draft, closed are ignored', () => {
  assert.equal(decide({ pr: pr({ head: { ref: 'work-1' } }) }).action, 'ignore')
  assert.equal(decide({ pr: pr({ base: { ref: 'epic/1-x' } }) }).action, 'ignore')
  assert.equal(decide({ pr: pr({ draft: true }) }).action, 'ignore')
  assert.equal(decide({ pr: pr({ state: 'closed' }) }).action, 'ignore')
})

// #3105 — the decision driven by ownerMergeGo (the owner's standing `ok`), not by one comment.
const ME = 'pmcp'
const cm = (body, created_at) => ({ user: { login: ME, type: 'User' }, body, created_at })
const commit = (date, o = {}) => ({ parents: [{}], files: ['a.ts'], commit: { committer: { date, name: 'someone' } }, ...o })
const goOf = (comments, commits = []) => ownerMergeGo({ comments, commits, owner: ME })
const withGo = (go, checkRuns = green) => decideEpicMerge({ pr: pr(), checkRuns, go })
const OK = cm('ok', '2026-01-02T00:00:00Z')

test('go: green + standing ok merges', () => assert.equal(withGo(goOf([OK])).action, 'merge'))
test('go: ok then a worker-revision commit does not merge', () =>
  assert.notEqual(withGo(goOf([OK], [commit('2026-01-03T00:00:00Z')])).action, 'merge'))
test('go: ok then a CI-Fix commit by claude[bot] still merges', () => {
  const fix = commit('2026-01-03T00:00:00Z', { commit: { message: 'fix\n\nCI-Fix: true', committer: { date: '2026-01-03T00:00:00Z', name: 'claude[bot]' } } })
  assert.equal(withGo(goOf([OK], [fix])).action, 'merge')
})
test('go: red gate with ok reports red', () =>
  assert.equal(withGo(goOf([OK]), [run('CI Gate', 'completed', 'failure'), run('E2E Gate')]).action, 'red'))
test('go: pending or missing gate waits', () =>
  assert.equal(withGo(goOf([OK]), [run('CI Gate')]).action, 'wait'))
test('go: a later not ok does not merge', () =>
  assert.notEqual(withGo(goOf([OK, cm('not ok: rename it', '2026-01-03T00:00:00Z')])).action, 'merge'))
test('go: no approval ignores with the reason', () => {
  const d = withGo(goOf([]))
  assert.equal(d.action, 'ignore'); assert.match(d.reason, /no owner approval/)
})
test('go: still ignores a draft / non-epic head', () => {
  assert.equal(decideEpicMerge({ pr: pr({ draft: true }), checkRuns: green, go: { go: true, reason: '' } }).action, 'ignore')
  assert.equal(decideEpicMerge({ pr: pr({ head: { ref: 'work-1' } }), checkRuns: green, go: { go: true, reason: '' } }).action, 'ignore')
})

// #3306: a red NON-gate check never blocks — documents why the workflow must not skip fetching
// comments/commits just because isRed() is true on an epic → main PR.
test('red non-gate check with green gates and owner lgtm still merges', () =>
  assert.equal(decide({ checkRuns: [...green, run('some-lint', 'completed', 'failure')] }).action, 'merge'))

test('gates left in_progress but carrying a conclusion still merge (#3429)', () => {
  const stuck = n => ({ ...run(n, 'in_progress', 'success'), completed_at: '2026-01-01T00:01:00Z' })
  assert.equal(decide({ checkRuns: [stuck('CI Gate'), stuck('E2E Gate')] }).action, 'merge')
})

// #4946 — report only: other red checks are listed as "would hold" or "red on main too".
const red = (name, o = {}) => ({ ...run(name, 'completed', 'failure', '2026-12-03T11:00:00Z'), completed_at: '2026-12-03T11:34:05Z', check_suite: { id: 1 }, ...o })

/** Stub github: `runsFor(created)` returns main runs for a query, `jobs[run_id]` its jobs. Records every call. */
function stubGithub({ runsFor = () => [], jobs = {} } = {}) {
  const calls = { list: [], jobs: [] }
  const github = { rest: { actions: {
    listWorkflowRuns: async (p) => { calls.list.push(p); return { data: { workflow_runs: runsFor(p.created) } } },
    listJobsForWorkflowRun: async (p) => { calls.jobs.push(p); return { data: { jobs: jobs[p.run_id] || [] } } },
  } } }
  return { github, calls }
}
const wfRun = (id, created_at, conclusion = 'success', event = 'push') => ({ id, created_at, status: 'completed', conclusion, event })
const job = (name, conclusion, completed_at) => ({ name, status: 'completed', conclusion, completed_at })
const base = { owner: 'o', repo: 'r', asOf: '2026-12-08T09:00:00Z' }

// covers: T1
test('T1: gates green + red non-gate check with green main → merges, listed as would hold', () => {
  const d = decide({ checkRuns: [...green, red('Packages edit declared')], mainRuns: { 'Packages edit declared': { redOnMain: false, stale: false } } })
  assert.equal(d.action, 'merge')
  assert.deepEqual(d.wouldHold, ['Packages edit declared'])
  assert.deepEqual(d.redOnMain, [])
})

// covers: T2
test('T2: #4890 — loop-station deploy red on main when the PR ran, fixed since → red on main (stale)', async () => {
  const NAME = 'deploy (loop-station, staging, https://loop-station.pmcp.dev, @fyit/crouton-themes, false) / Deploy loop-station (staging)'
  const T = '2026-12-03T11:34:05Z'
  const pr4890 = red(NAME, { check_suite: { id: 127370596292 }, completed_at: T })
  const wfRuns = [{ id: 47096768682, check_suite_id: 127370596292, workflow_id: 299302416 }]
  const { github } = stubGithub({
    runsFor: (c) => c === `<=${T}`
      ? [wfRun(47065966205, '2026-12-03T08:22:41Z'), wfRun(47062153443, '2026-12-03T07:56:47Z', 'failure', 'workflow_dispatch')]
      : [wfRun(47200000000, '2026-12-07T16:50:00Z')],
    jobs: {
      47065966205: [job('deploy (velo, staging) / Deploy velo (staging)', 'success', '2026-12-03T08:30:00Z')],
      47062153443: [job(NAME + ' ', 'success', '2026-12-03T07:58:00Z'), job(NAME, 'failure', '2026-12-03T07:58:54Z')],
      47200000000: [job(NAME, 'success', '2026-12-07T17:05:19Z')],
    },
  })
  const mainRuns = await mainCheckRuns({ github, ...base, redRuns: [pr4890], wfRuns })
  assert.deepEqual(mainRuns[NAME], { redOnMain: true, stale: true })
  const d = decide({ checkRuns: [...green, pr4890], mainRuns })
  assert.equal(d.action, 'merge')
  assert.deepEqual(d.wouldHold, [])
  assert.deepEqual(d.redOnMain, [{ name: NAME, stale: true }])
})

// covers: T2
test('T2: a job with a slightly different name does not match', async () => {
  const T = '2026-12-03T11:34:05Z'
  const { github } = stubGithub({ runsFor: () => [wfRun(5, '2026-12-03T07:00:00Z', 'failure')], jobs: { 5: [job('deploy x (staging) ', 'failure', '2026-12-03T07:10:00Z')] } })
  const m = await mainCheckRuns({ github, ...base, redRuns: [red('deploy x (staging)', { completed_at: T })], wfRuns: [{ check_suite_id: 1, workflow_id: 9 }] })
  assert.deepEqual(m['deploy x (staging)'], { redOnMain: false, stale: false })
})

// covers: T3
test('T3: a neutral or skipped check is in neither list', () => {
  const d = decide({ checkRuns: [...green, red('a', { conclusion: 'neutral' }), red('b', { conclusion: 'skipped' })] })
  assert.deepEqual(d.wouldHold, []); assert.deepEqual(d.redOnMain, [])
})

// covers: T4
test('T4: a check still running is in neither list', () => {
  const d = decide({ checkRuns: [...green, red('a', { status: 'in_progress', conclusion: null, completed_at: null })] })
  assert.deepEqual(d.wouldHold, []); assert.deepEqual(d.redOnMain, [])
})

// covers: T5
test('T5: a red CI Gate stays red even when main had it red too', () => {
  const d = decide({ checkRuns: [red('CI Gate'), run('E2E Gate')], mainRuns: { 'CI Gate': { redOnMain: true } } })
  assert.equal(d.action, 'red')
  assert.deepEqual(d.redOnMain, [])
  assert.deepEqual(d.wouldHold, [])
})

// covers: T6
test('T6: a red check re-run green later is in neither list', () => {
  const d = decide({ checkRuns: [...green, red('lint'), red('lint', { conclusion: 'success', started_at: '2026-12-03T12:00:00Z' })] })
  assert.deepEqual(d.wouldHold, []); assert.deepEqual(d.redOnMain, [])
  assert.deepEqual(redChecksOutsideGates([red('lint'), red('lint', { conclusion: 'success', started_at: '2026-12-03T12:00:00Z' })]), [])
})

// covers: T7
test('T7: the reader asks <=T for the excuse read and T..asOf for the fixed-since read', async () => {
  const T = '2026-12-03T11:34:05Z'
  const { github, calls } = stubGithub({
    runsFor: (c) => c.startsWith('<=') ? [wfRun(1, '2026-12-03T07:00:00Z', 'failure')] : [wfRun(2, '2026-12-05T00:00:00Z', 'failure')],
    jobs: { 1: [job('d', 'failure', '2026-12-03T07:10:00Z')], 2: [job('d', 'failure', '2026-12-05T00:10:00Z')] },
  })
  const m = await mainCheckRuns({ github, ...base, redRuns: [red('d', { completed_at: T })], wfRuns: [{ check_suite_id: 1, workflow_id: 77 }] })
  assert.deepEqual(m.d, { redOnMain: true, stale: false })
  assert.deepEqual(calls.list.map(p => p.created), [`<=${T}`, `${T}..${base.asOf}`])
  assert.ok(calls.list.every(p => p.branch === 'main' && p.workflow_id === 77 && !('event' in p)))
})

// covers: T8
test('T8: a red check with no run on main at all is listed as would hold', async () => {
  const { github } = stubGithub()
  const r = red('Packages edit declared')
  const mainRuns = await mainCheckRuns({ github, ...base, redRuns: [r], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }] })
  assert.deepEqual(mainRuns['Packages edit declared'], { redOnMain: false, stale: false })
  assert.deepEqual(decide({ checkRuns: [...green, r], mainRuns }).wouldHold, ['Packages edit declared'])
})

// covers: T9
test('T9: a cancelled check from a superseded workflow run is in neither list', () => {
  const cancelled = red('deploy', { conclusion: 'cancelled', check_suite: { id: 10 } })
  const wfRuns = [
    { id: 100, check_suite_id: 10, workflow_id: 5, event: 'pull_request', run_started_at: '2026-12-03T10:00:00Z' },
    { id: 101, check_suite_id: 11, workflow_id: 5, event: 'pull_request', run_started_at: '2026-12-03T10:30:00Z' },
  ]
  const checkRuns = liveCheckRuns([...green, cancelled, red('deploy', { conclusion: 'success', check_suite: { id: 11 } })], wfRuns)
  const d = decide({ checkRuns })
  assert.deepEqual(d.wouldHold, []); assert.deepEqual(d.redOnMain, [])
})

// covers: T10
test('T10: failed / errored statuses are listed as would hold; success and pending are not', () => {
  const statuses = [{ context: 'ci/a', state: 'error' }, { context: 'ci/b', state: 'failure' }, { context: 'ci/c', state: 'success' }, { context: 'ci/d', state: 'pending' }]
  const d = decide({ statuses })
  assert.equal(d.action, 'merge')
  assert.deepEqual(d.wouldHold, ['ci/a', 'ci/b']); assert.deepEqual(d.redOnMain, [])
})

// covers: T11
test('T11: a red check with no workflow run (Preview screenshot) makes no API call and is would hold', async () => {
  const { github, calls } = stubGithub()
  const r = red('Preview screenshot', { check_suite: { id: 999 } })
  const mainRuns = await mainCheckRuns({ github, ...base, redRuns: [r], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }] })
  assert.equal(calls.list.length + calls.jobs.length, 0)
  assert.deepEqual(decide({ checkRuns: [...green, r], mainRuns }).wouldHold, ['Preview screenshot'])
})

// covers: T12
test('T12: a cancelled newest main run is skipped; only cancelled runs before T excuse nothing', async () => {
  const wf = [{ check_suite_id: 1, workflow_id: 3 }]
  const a = stubGithub({
    runsFor: (c) => c.startsWith('<=') ? [wfRun(2, '2026-12-03T09:00:00Z', 'cancelled'), wfRun(1, '2026-12-03T08:00:00Z', 'failure')] : [],
    jobs: { 2: [job('d', 'cancelled', '2026-12-03T09:05:00Z')], 1: [job('d', 'failure', '2026-12-03T08:05:00Z')] },
  })
  assert.deepEqual((await mainCheckRuns({ github: a.github, ...base, redRuns: [red('d')], wfRuns: wf })).d, { redOnMain: true, stale: false })
  const b = stubGithub({
    runsFor: () => [wfRun(2, '2026-12-03T09:00:00Z', 'cancelled')],
    jobs: { 2: [job('d', 'cancelled', '2026-12-03T09:05:00Z')] },
  })
  const mainRuns = await mainCheckRuns({ github: b.github, ...base, redRuns: [red('d')], wfRuns: wf })
  assert.deepEqual(mainRuns.d, { redOnMain: false, stale: false })
  assert.deepEqual(decide({ checkRuns: [...green, red('d')], mainRuns }).wouldHold, ['d'])
})

// covers: T13
test('T13: 35 main runs after T do not hide the red one before it, and no second page is read', async () => {
  const T = '2026-12-03T11:34:05Z'
  const after = Array.from({ length: 35 }, (_, i) => wfRun(1000 + i, `2026-12-04T${String(i % 24).padStart(2, '0')}:00:00Z`))
  const { github, calls } = stubGithub({
    runsFor: (c) => c === `<=${T}` ? [wfRun(1, '2026-12-03T07:00:00Z', 'failure')] : after,
    jobs: { 1: [job('d', 'failure', '2026-12-03T07:10:00Z')] },
  })
  const m = await mainCheckRuns({ github, ...base, redRuns: [red('d', { completed_at: T })], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }] })
  assert.equal(m.d.redOnMain, true)
  assert.ok(calls.list.every(p => !p.page || p.page === 1))
  assert.ok(calls.jobs.length <= 1 + 10)
})

test('a failing read for one check is reported as an error, not thrown', async () => {
  const github = { rest: { actions: { listWorkflowRuns: async () => { throw new Error('boom') } } } }
  const m = await mainCheckRuns({ github, ...base, redRuns: [red('d')], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }] })
  assert.deepEqual(m.d, { redOnMain: false, stale: false, error: 'boom' })
})

// covers: T14
test('readEpicChecks (approve-epic): drops superseded runs, reads statuses and main, reports it', async () => {
  const T = '2026-12-03T11:34:05Z'
  const rawRuns = [...green, red('old', { conclusion: 'cancelled', check_suite: { id: 10 } }), red('d', { check_suite: { id: 11 }, completed_at: T })]
  const wfRuns = [
    { id: 100, check_suite_id: 10, workflow_id: 5, event: 'pull_request', run_started_at: '2026-12-03T10:00:00Z' },
    { id: 101, check_suite_id: 12, workflow_id: 5, event: 'pull_request', run_started_at: '2026-12-03T10:30:00Z' },
    { id: 102, check_suite_id: 11, workflow_id: 6, event: 'pull_request', run_started_at: '2026-12-03T10:30:00Z' },
  ]
  const { github } = stubGithub({ runsFor: (c) => c.startsWith('<=') ? [wfRun(1, '2026-12-03T07:00:00Z', 'failure')] : [],
    jobs: { 1: [job('d', 'failure', '2026-12-03T07:10:00Z')] } })
  const seen = []
  github.paginate = async (fn, p) => { seen.push(p); return fn === github.rest.checks.listForRef ? rawRuns : wfRuns }
  github.rest.checks = { listForRef: () => {} }
  github.rest.actions.listWorkflowRunsForRepo = () => {}
  github.rest.repos = { getCombinedStatusForRef: async () => ({ data: { statuses: [{ context: 'ci/x', state: 'error' }] } }) }
  const r = await readEpicChecks({ github, owner: 'o', repo: 'r', sha: 'abcdef123', asOf: base.asOf })
  assert.equal(r.checkRuns.some(c => c.name === 'old'), false)
  assert.deepEqual(r.statuses, [{ context: 'ci/x', state: 'error' }])
  assert.deepEqual(r.mainRuns, { d: { redOnMain: true, stale: false } })
  const d = decideEpicMerge({ pr: pr(), checkRuns: r.checkRuns, go: { go: true, reason: '' }, mainRuns: r.mainRuns, statuses: r.statuses })
  assert.equal(d.action, 'merge')
  assert.equal(reportLine(d), 'Would hold under the every-check rule: `ci/x` · Red on main too (not counted): `d`')
  assert.equal(reportLine({ wouldHold: [], redOnMain: [{ name: 'e', stale: true }] }), 'Would hold under the every-check rule: none · Red on main too (not counted): `e` (main fixed since)')
})

test('readMainRuns makes no call without a red non-gate check and warns on a read error', async () => {
  const { github, calls } = stubGithub()
  assert.deepEqual(await readMainRuns({ github, owner: 'o', repo: 'r', checkRuns: green, wfRuns: [] }), {})
  assert.equal(calls.list.length, 0)
  const warned = []
  const bad = { rest: { actions: { listWorkflowRuns: async () => { throw new Error('403') } } } }
  await readMainRuns({ github: bad, owner: 'o', repo: 'r', checkRuns: [...green, red('d')], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }], warn: m => warned.push(m) })
  assert.deepEqual(warned, ["main runs for 'd': 403"])
})
