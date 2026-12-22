import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDone, requiredCheckState, liveCheckRuns, needsLiveFilter, settleGateState, runningGateRun } from './required-check-state.mjs'

const R = (o) => ({ name: 'CI Gate', started_at: '2026-11-05T16:00:00Z', ...o })

test('completed/success', () =>
  assert.equal(requiredCheckState([R({ status: 'completed', conclusion: 'success' })], 'CI Gate'), 'success'))
test('stuck in_progress with conclusion + completed_at counts as done', () =>
  assert.equal(requiredCheckState([R({ status: 'in_progress', conclusion: 'success', completed_at: '2026-11-05T16:41:46Z' })], 'CI Gate'), 'success'))
test('genuinely in progress is pending', () =>
  assert.equal(requiredCheckState([R({ status: 'in_progress', conclusion: null, completed_at: null })], 'CI Gate'), 'pending'))
test('newest attempt wins regardless of order', () => {
  const old = R({ status: 'completed', conclusion: 'failure', started_at: '2026-11-05T15:00:00Z' })
  const neu = R({ status: 'completed', conclusion: 'success', started_at: '2026-11-05T16:00:00Z' })
  assert.equal(requiredCheckState([old, neu], 'CI Gate'), 'success')
  assert.equal(requiredCheckState([neu, old], 'CI Gate'), 'success')
})
test('missing when no run has that name', () =>
  assert.equal(requiredCheckState([R({ name: 'Other', status: 'completed', conclusion: 'success' })], 'CI Gate'), 'missing'))
test('isDone catches a stuck failed run', () =>
  assert.equal(isDone({ status: 'in_progress', conclusion: 'failure', completed_at: '2026-11-05T16:41:46Z' }), true))
test('completed/failure stays pending', () =>
  assert.equal(requiredCheckState([R({ status: 'completed', conclusion: 'failure' })], 'CI Gate'), 'pending'))

// ---- liveCheckRuns (#2950) ----
const RED = ['failure', 'cancelled', 'timed_out', 'action_required', 'stale']
const red = out => out.some(r => isDone(r) && RED.includes(r.conclusion))
const C = (name, conclusion, suite, started = '2026-10-28T10:00:00Z') =>
  ({ name, status: 'completed', conclusion, started_at: started, check_suite: { id: suite } })
const W = (id, workflow_id, suite, started, event = 'pull_request') =>
  ({ id, workflow_id, event, check_suite_id: suite, run_started_at: started })
const wfA = W(1, 1, 1, '2026-10-28T10:33:00Z')
const wfB = W(2, 1, 2, '2026-10-28T10:50:00Z')
const fixture = () => [
  C('CI Gate', 'failure', 1), C('Test Suite', 'cancelled', 1), C('E2E (${{ matrix.fixture }})', 'cancelled', 1),
  C('CI Gate', 'success', 2), C('Test Suite', 'success', 2),
]

test('live: superseded cancelled/failed run does not count', () => {
  const out = liveCheckRuns(fixture(), [wfA, wfB])
  assert.deepEqual(out.map(r => r.check_suite.id), [2, 2])
  assert.equal(red(out), false)
})
test('live: orphan placeholder name from superseded run is dropped', () =>
  assert.ok(!liveCheckRuns(fixture(), [wfA, wfB]).some(r => r.name.includes('matrix'))))
test('live: real failure in newest run still counts', () => {
  const runs = [C('CI Gate', 'failure', 2)]
  assert.equal(red(liveCheckRuns(runs, [wfA, wfB])), true)
})
test('live: cancelled run never replaced still counts', () =>
  assert.equal(red(liveCheckRuns([C('Test Suite', 'cancelled', 1)], [wfA])), true))
test('live: a re-run makes the older run newest again', () => {
  const out = liveCheckRuns(fixture(), [W(1, 1, 1, '2026-10-28T13:08:00Z'), wfB])
  assert.ok(out.every(r => r.check_suite.id === 1))
})
test('live: non-Actions check-runs are kept', () => {
  const ext = C('external', 'success', 999)
  assert.ok(liveCheckRuns([ext], [wfA, wfB]).includes(ext))
})
test('live: no workflow runs → identity', () => {
  const runs = [C('CI Gate', 'failure', 1), C('CI Gate', 'success', 2)]
  for (const w of [[], undefined]) {
    const out = liveCheckRuns(runs, w)
    assert.deepEqual(out, runs)
    assert.equal(red(out), true)
  }
})
test('live: requiredCheckState on the #2922 fixture is success', () =>
  assert.equal(requiredCheckState(liveCheckRuns(fixture(), [wfA, wfB]), 'CI Gate'), 'success'))
test('live: same job name in two workflows does not hide a failure', () => {
  const runs = [C('detect', 'failure', 10), C('detect', 'success', 20)]
  const out = liveCheckRuns(runs, [W(10, 10, 10, '2026-10-28T10:34:00Z'), W(20, 20, 20, '2026-10-28T10:40:00Z')])
  assert.equal(out.length, 2)
  assert.equal(red(out), true)
})
test('live: a push run does not replace a pull_request run', () => {
  const runs = [C('CI Gate', 'failure', 1), C('CI Gate', 'success', 2)]
  const out = liveCheckRuns(runs, [W(1, 1, 1, '2026-10-28T10:00:00Z'), W(2, 1, 2, '2026-10-28T11:00:00Z', 'push')])
  assert.equal(out.length, 2)
  assert.equal(red(out), true)
})

// ---- needsLiveFilter (#3453) ----
test('needsLiveFilter: all green → false', () =>
  assert.equal(needsLiveFilter([C('a', 'success', 1), C('b', 'neutral', 1), C('c', 'skipped', 1)]), false))
test('needsLiveFilter: only pending → false', () =>
  assert.equal(needsLiveFilter([{ name: 'a', status: 'in_progress', conclusion: null, completed_at: null }]), false))
test('needsLiveFilter: any red conclusion → true', () => {
  for (const c of ['failure', 'cancelled', 'timed_out', 'action_required', 'stale'])
    assert.equal(needsLiveFilter([C('a', 'success', 1), C('b', c, 1)]), true, c)
})
test('needsLiveFilter: #3429 stuck in_progress with cancelled verdict → true', () =>
  assert.equal(needsLiveFilter([{ name: 'a', status: 'in_progress', conclusion: 'cancelled', completed_at: '2026-11-05T16:41:46Z' }]), true))
test('needsLiveFilter: empty / non-array → false', () => {
  assert.equal(needsLiveFilter([]), false)
  assert.equal(needsLiveFilter(null), false)
})
test('needsLiveFilter: #2950 fixture still takes the read path and merges', () => {
  assert.equal(needsLiveFilter(fixture()), true)
  const live = liveCheckRuns(fixture(), [wfA, wfB])
  assert.equal(requiredCheckState(live, 'CI Gate'), 'success')
  assert.equal(red(live), false)
})

// #5506 T1: CI Gate `needs:` every other CI job, so "no CI Gate check-run" is normal while CI runs.
const CIW = (o) => ({ name: 'CI', status: 'completed', created_at: '2026-12-21T20:41:02Z', ...o })
test('#5506 T1 settleGateState: missing + an unfinished CI run → pending', () => {
  assert.equal(settleGateState('missing', [CIW({ status: 'queued' })]), 'pending')
  assert.equal(settleGateState('missing', [CIW({ status: 'in_progress' })]), 'pending')
})
test('#5506 T1 settleGateState: missing + no runs / only finished runs → missing', () => {
  assert.equal(settleGateState('missing', []), 'missing')
  assert.equal(settleGateState('missing', undefined), 'missing')
  assert.equal(settleGateState('missing', [CIW({}), CIW({ created_at: '2026-12-21T20:50:00Z' })]), 'missing')
})
test('#5506 T1 settleGateState: an unfinished run of another workflow (E2E) does not count', () =>
  assert.equal(settleGateState('missing', [CIW({ name: 'E2E', status: 'in_progress' })]), 'missing'))
test('#5506 T1 settleGateState: success and pending pass through unchanged', () => {
  assert.equal(settleGateState('success', [CIW({ status: 'in_progress' })]), 'success')
  assert.equal(settleGateState('pending', []), 'pending')
})
test('#5506 T1 runningGateRun: only the newest CI run decides', () => {
  const old = CIW({ status: 'in_progress', run_started_at: '2026-12-21T20:00:00Z' })
  const neu = CIW({ status: 'completed', run_started_at: '2026-12-21T21:00:00Z' })
  assert.equal(runningGateRun([old, neu], 'CI'), null)
  assert.equal(runningGateRun([neu, CIW({ status: 'queued', run_started_at: '2026-12-21T22:00:00Z' })], 'CI').status, 'queued')
})
