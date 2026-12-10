/**
 * #2819 contract — when the owner's lgtm merges an epic PR into main.
 *
 *   node --test scripts/epic-merge-decision.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decideEpicMerge, redChecksOutsideGates, mainCheckRuns, readEpicChecks, readMainRuns, reportLine, epicRedReply } from './epic-merge-decision.mjs'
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

// #5008 (was #3306): a red NON-gate check now holds an epic → main merge too.
test('red non-gate check with green gates and owner lgtm is red', () => {
  const d = decide({ checkRuns: [...green, run('some-lint', 'completed', 'failure')] })
  assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['some-lint'])
})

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

// covers: T1, T16
test('T16: gates green + red non-gate check with green main → red', () => {
  const d = decide({ checkRuns: [...green, red('Packages edit declared')], mainRuns: { 'Packages edit declared': { redOnMain: false, stale: false } } })
  assert.equal(d.action, 'red')
  assert.deepEqual(d.failing, ['Packages edit declared'])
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
test('T3: a neutral or skipped check passes', () => {
  const d = decide({ checkRuns: [...green, red('a', { conclusion: 'neutral' }), red('b', { conclusion: 'skipped' })] })
  assert.equal(d.action, 'merge'); assert.deepEqual(d.redOnMain, [])
})

// covers: T4
test('T4: a check still running waits', () => {
  const d = decide({ checkRuns: [...green, red('a', { status: 'in_progress', conclusion: null, completed_at: null })] })
  assert.equal(d.action, 'wait'); assert.deepEqual(d.redOnMain, [])
})

// covers: T5
test('T5: a red CI Gate stays red even when main had it red too', () => {
  const d = decide({ checkRuns: [red('CI Gate'), run('E2E Gate')], mainRuns: { 'CI Gate': { redOnMain: true } } })
  assert.equal(d.action, 'red')
  assert.deepEqual(d.redOnMain, [])
  assert.deepEqual(d.failing, ['CI Gate'])
})

// covers: T6
test('T6: a red check re-run green later (same suite) passes', () => {
  const d = decide({ checkRuns: [...green, red('lint'), red('lint', { conclusion: 'success', started_at: '2026-12-03T12:00:00Z' })] })
  assert.equal(d.action, 'merge'); assert.deepEqual(d.redOnMain, [])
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
test('T8: a red check with no run on main at all holds', async () => {
  const { github } = stubGithub()
  const r = red('Packages edit declared')
  const mainRuns = await mainCheckRuns({ github, ...base, redRuns: [r], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }] })
  assert.deepEqual(mainRuns['Packages edit declared'], { redOnMain: false, stale: false })
  assert.ok(decide({ checkRuns: [...green, r], mainRuns }).failing.includes('Packages edit declared'))
})

// covers: T9
test('T9: a cancelled check from a superseded workflow run does not count', () => {
  const cancelled = red('deploy', { conclusion: 'cancelled', check_suite: { id: 10 } })
  const wfRuns = [
    { id: 100, check_suite_id: 10, workflow_id: 5, event: 'pull_request', run_started_at: '2026-12-03T10:00:00Z' },
    { id: 101, check_suite_id: 11, workflow_id: 5, event: 'pull_request', run_started_at: '2026-12-03T10:30:00Z' },
  ]
  const checkRuns = liveCheckRuns([...green, cancelled, red('deploy', { conclusion: 'success', check_suite: { id: 11 } })], wfRuns)
  const d = decide({ checkRuns })
  assert.equal(d.action, 'merge'); assert.deepEqual(d.redOnMain, [])
})

// covers: T20 (replaces T10)
test('T20: a pending status waits, a failure or error status is red, a success status passes', () => {
  const w = decide({ statuses: [{ context: 'ci/c', state: 'success' }, { context: 'ci/d', state: 'pending' }] })
  assert.equal(w.action, 'wait'); assert.deepEqual(w.pending, ['ci/d'])
  const r = decide({ statuses: [{ context: 'ci/a', state: 'error' }, { context: 'ci/b', state: 'failure' }, { context: 'ci/c', state: 'success' }, { context: 'ci/d', state: 'pending' }] })
  assert.equal(r.action, 'red'); assert.deepEqual(r.failing, ['ci/a', 'ci/b']); assert.deepEqual(r.redOnMain, [])
  assert.equal(decide({ statuses: [{ context: 'ci/c', state: 'success' }] }).action, 'merge')
})

// covers: T11
test('T11: a red check with no workflow run (Preview screenshot) makes no API call and holds', async () => {
  const { github, calls } = stubGithub()
  const r = red('Preview screenshot', { check_suite: { id: 999 } })
  const mainRuns = await mainCheckRuns({ github, ...base, redRuns: [r], wfRuns: [{ check_suite_id: 1, workflow_id: 3 }] })
  assert.equal(calls.list.length + calls.jobs.length, 0)
  assert.ok(decide({ checkRuns: [...green, r], mainRuns }).failing.includes('Preview screenshot'))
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
  assert.ok(decide({ checkRuns: [...green, red('d')], mainRuns }).failing.includes('d'))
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
  assert.equal(d.action, 'red')
  assert.deepEqual(d.failing, ['ci/x'])
  assert.equal(reportLine(d), 'Red on main too (not counted): `d`')
  assert.equal(reportLine({ redOnMain: [{ name: 'e', stale: true }] }), 'Red on main too (not counted): `e` (main fixed since)')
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

// ── #5008: every check counts on an epic → main PR ──

// covers: T15
test('T15: replaying the 35 recorded epic PRs holds only #4672', async () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/epic-replay/epics.json', import.meta.url), 'utf8'))
  assert.equal(fx.prs.length, 35)
  const fixed = fx.prs.flatMap(p => p.rawRuns.filter(r => r.fixedBy).map(r => [p.number, r.name, r.fixedBy]))
  assert.deepEqual(fixed.sort(), [[4280, 'Preview screenshot', 4911], [4477, 'Preview screenshot', 4911], [4530, 'Preview screenshot', 4911]])
  const results = {}
  for (const p of fx.prs) {
    const served = p.rawRuns.map(r => r.fixedBy ? { ...r, conclusion: 'success' } : r)
    const recorded = key => { if (!(key in p.main)) throw new Error(`unrecorded ${key}`); return p.main[key] }
    const github = {
      paginate: async (fn) => fn === github.rest.checks.listForRef ? served : p.wfRuns,
      rest: {
        checks: { listForRef: () => {} },
        actions: {
          listWorkflowRunsForRepo: () => {},
          listWorkflowRuns: async ({ workflow_id, created }) => ({ data: { workflow_runs: recorded(`runs:${workflow_id}:${created}`) } }),
          listJobsForWorkflowRun: async ({ run_id }) => ({ data: { jobs: recorded(`jobs:${run_id}`) } }),
        },
        repos: { getCombinedStatusForRef: async () => ({ data: { statuses: p.statuses } }) },
      },
    }
    const warned = []
    const r = await readEpicChecks({ github, owner: 'o', repo: 'r', sha: p.sha, asOf: p.mergedAt, warn: m => warned.push(m) })
    assert.deepEqual(warned, [], `#${p.number}: ${warned.join('; ')}`)
    results[p.number] = decideEpicMerge({ pr: { state: 'open', draft: false, head: { ref: 'epic/x' }, base: { ref: 'main' } }, go: { go: true, reason: '' }, ...r })
  }
  const held = Object.entries(results).filter(([, d]) => d.action !== 'merge').map(([n, d]) => [Number(n), d.action])
  assert.deepEqual(held, [[4672, 'red']])
  assert.ok(results[4672].failing.includes('Packages edit declared'))
  assert.ok(results[4890].redOnMain.some(x => /Deploy loop-station/.test(x.name)))
  assert.equal(results[4707].action, 'merge')
})

// covers: T17
test('T17: a failed non-gate check that main also had red merges, listed in redOnMain, no wouldHold key', () => {
  const d = decide({ checkRuns: [...green, red('lint')], mainRuns: { lint: { redOnMain: true, stale: false } } })
  assert.equal(d.action, 'merge')
  assert.deepEqual(d.redOnMain, [{ name: 'lint', stale: false }])
  assert.equal('wouldHold' in d, false)
})

// covers: T18
test('T18: a timed_out PR run that main had red too merges', () => {
  const d = decide({ checkRuns: [...green, red('lint', { conclusion: 'timed_out' })], mainRuns: { lint: { redOnMain: true, stale: true } } })
  assert.equal(d.action, 'merge')
  assert.deepEqual(d.redOnMain, [{ name: 'lint', stale: true }])
  assert.equal('wouldHold' in d, false)
})

// covers: T19
test('T19: a running non-gate check waits next to neutral/skipped ones; a red gate still wins', () => {
  const others = [red('a', { status: 'in_progress', conclusion: null, completed_at: null }), red('n', { conclusion: 'neutral' }), red('s', { conclusion: 'skipped' })]
  const w = decide({ checkRuns: [...green, ...others] })
  assert.equal(w.action, 'wait'); assert.deepEqual(w.pending, ['a'])
  const r = decide({ checkRuns: [red('CI Gate'), run('E2E Gate'), ...others] })
  assert.equal(r.action, 'red'); assert.deepEqual(r.failing, ['CI Gate'])
  assert.match(r.reason, /^red gate: CI Gate$/)
})

// covers: T21
test('T21: a non-superseded cancelled or stale check is red, even when main had it red', () => {
  for (const conclusion of ['cancelled', 'stale']) {
    const d = decide({ checkRuns: [...green, red('deploy', { conclusion })] })
    assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['deploy'])
  }
  const d = decide({ checkRuns: [...green, red('deploy', { conclusion: 'cancelled' })], mainRuns: { deploy: { redOnMain: true, stale: false } } })
  assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['deploy']); assert.deepEqual(d.redOnMain, [])
})

// covers: T22
test('T22: a red check whose main read failed holds', () => {
  for (const m of [{ redOnMain: false, stale: false, error: 'boom' }, { redOnMain: true, stale: false, error: 'boom' }]) {
    const d = decide({ checkRuns: [...green, red('lint')], mainRuns: { lint: m } })
    assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['lint']); assert.deepEqual(d.redOnMain, [])
  }
})

// covers: T23
test('T23: the Merge decision check itself is ignored, red or running', () => {
  for (const md of [red('Merge decision'), red('Merge decision', { status: 'in_progress', conclusion: null, completed_at: null })]) {
    assert.equal(decide({ checkRuns: [...green, md] }).action, 'merge')
    const d = decide({ checkRuns: [...green, md, red('lint')] })
    assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['lint'])
  }
})

// covers: T24
test('T24: a red detect in one suite is not hidden by a newer green detect in another suite', () => {
  const redOne = red('detect', { check_suite: { id: 1 } })
  const greenTwo = red('detect', { check_suite: { id: 2 }, conclusion: 'success', started_at: '2026-12-03T12:00:00Z' })
  const d = decide({ checkRuns: [...green, redOne, greenTwo] })
  assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['detect'])
  assert.deepEqual(redChecksOutsideGates([redOne, greenTwo]), [redOne])
})

// covers: T25
test('T25: two red detect runs in different suites, only one red on main → not excused, in either order', async () => {
  const T = '2026-12-03T11:34:05Z'
  const a = red('detect', { check_suite: { id: 1 }, completed_at: T })
  const b = red('detect', { check_suite: { id: 2 }, completed_at: T, started_at: '2026-12-03T11:10:00Z' })
  const wfRuns = [{ check_suite_id: 1, workflow_id: 71 }, { check_suite_id: 2, workflow_id: 72 }]
  // main: workflow 71's detect was red before T; workflow 72's was green.
  const github = { rest: { actions: {
    listWorkflowRuns: async ({ workflow_id, created }) => ({ data: { workflow_runs: created.startsWith('<=') ? [wfRun(workflow_id, '2026-12-03T07:00:00Z')] : [] } }),
    listJobsForWorkflowRun: async ({ run_id }) => ({ data: { jobs: [job('detect', run_id === 71 ? 'failure' : 'success', '2026-12-03T07:10:00Z')] } }),
  } } }
  for (const redRuns of [[a, b], [b, a]]) {
    const mainRuns = await mainCheckRuns({ github, ...base, redRuns, wfRuns })
    assert.equal(mainRuns.detect.redOnMain, false)
    const d = decide({ checkRuns: [...green, ...redRuns], mainRuns })
    assert.equal(d.action, 'red'); assert.deepEqual(d.failing, ['detect'])
  }
  // and with both red on main, both are excused
  const bothRed = { rest: { actions: { ...github.rest.actions,
    listJobsForWorkflowRun: async () => ({ data: { jobs: [job('detect', 'failure', '2026-12-03T07:10:00Z')] } }) } } }
  const both = await mainCheckRuns({ github: bothRed, ...base, redRuns: [a, b], wfRuns })
  assert.equal(both.detect.redOnMain, true)
  assert.equal(decide({ checkRuns: [...green, a, b], mainRuns: both }).action, 'merge')
})

// covers: T26
test('T26: epicRedReply starts the fix bot only for a red gate and names the other checks', () => {
  const only = epicRedReply(['Packages edit declared'])
  assert.equal(only.startFix, false)
  assert.equal(only.note, '🔴 **`Packages edit declared` red.** Fix it, or re-run it; this merges when green while your `ok` stands.')
  const both = epicRedReply(['CI Gate', 'lint'])
  assert.equal(both.startFix, true)
  assert.equal(both.note, '🔴 **`CI Gate` red — the CI fix is running.** Also red: `lint`. Fix it, or re-run it. This merges when green while your `ok` stands.')
  assert.equal(both.failedNote('x'), '🔴 **`CI Gate` red, and the CI fix could not be started** (x). Also red: `lint`. Fix it, or re-run it. Your `ok` stands; fix it and it merges when green.')
  assert.equal(epicRedReply(['E2E Gate']).note, '🔴 **`E2E Gate` red — the CI fix is running.** This merges when green while your `ok` stands.')
})

// covers: T27
test('T27: reportLine prints only the red-on-main list', () => {
  assert.equal(reportLine({ redOnMain: [{ name: 'd', stale: false }] }), 'Red on main too (not counted): `d`')
  assert.equal(reportLine({ redOnMain: [] }), 'Red on main too (not counted): none')
})
