/**
 * #2048 contract — an already-decomposed issue is never a leaf.
 *
 * The case that minted this: epic #515 had three open, ready children (#516/#517/#518)
 * and was classified as a single leaf, so the single-leaf worker spent eleven minutes
 * on an epic and produced nothing. The classification never looked at the sub-issues.
 *
 *   node --test scripts/resume-decomposed.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planResume } from './resume-decomposed.mjs'
import { parseBlockers } from './wave-gate.mjs'

const open = (number, body = '') => ({ number, state: 'open', body })
const closed = (number, body = '') => ({ number, state: 'closed', body })

test('the real #515 shape resumes instead of classifying', () => {
  const v = planResume([open(516), open(517), open(518)])
  assert.equal(v.resume, true)
  assert.deepEqual(v.dispatch.map(d => d.number), [516, 517, 518])
  assert.ok(v.dispatch.every(d => d.label === 'work-this'))
})

test('no sub-issues → classify normally (the common case must not regress)', () => {
  const v = planResume([])
  assert.equal(v.resume, false)
  assert.equal(v.dispatch.length, 0)
  assert.match(v.reason, /not decomposed/)
})

test('a FINISHED tree classifies normally — a closed tree is not a tree to resume', () => {
  // Otherwise an epic whose children all merged could never take new leaf work.
  const v = planResume([closed(516), closed(517)])
  assert.equal(v.resume, false)
  assert.match(v.reason, /closed/)
})

test('a partially-finished tree resumes only what is still open', () => {
  const v = planResume([closed(516), open(517), open(518)])
  assert.equal(v.resume, true)
  assert.deepEqual(v.dispatch.map(d => d.number), [517, 518])
})

test('a child blocked by an OPEN sibling waits (#1750 ordering is respected)', () => {
  const v = planResume([open(516), open(517, 'Blocked-by: #516')])
  assert.deepEqual(v.dispatch.map(d => d.number), [516])
  assert.deepEqual(v.waiting, [517])
})

test('a child whose blocker has CLOSED is dispatched', () => {
  const v = planResume([closed(516), open(517, 'Blocked-by: #516')])
  assert.deepEqual(v.dispatch.map(d => d.number), [517])
  assert.deepEqual(v.waiting, [])
})

test('a blocker OUTSIDE this tree does not wedge the child forever', () => {
  // Nothing in this tree can ever close #999, so treating it as live would park the
  // child permanently with no event able to release it.
  const v = planResume([open(517, 'Blocked-by: #999')])
  assert.deepEqual(v.dispatch.map(d => d.number), [517])
})

test('a child that is itself decomposed goes back to the DECOMPOSER, not a code worker', () => {
  const v = planResume([{ ...open(517), hasOpenChildren: true }, open(518)])
  assert.equal(v.dispatch.find(d => d.number === 517).label, 'delegate-pi')
  assert.equal(v.dispatch.find(d => d.number === 518).label, 'work-this')
})

test('an all-blocked tree still reports resume=true — it must not fall through to the LEAF TEST', () => {
  // This is the subtle one: "nothing to dispatch right now" is NOT "this is a leaf".
  // Falling through here would recreate the exact #515 bug on a cycle-free but fully
  // serialised tree.
  const v = planResume([open(516, 'Blocked-by: #517'), open(517, 'Blocked-by: #516')])
  assert.equal(v.resume, true)
  assert.equal(v.dispatch.length, 0)
  assert.deepEqual(v.waiting, [516, 517])
})

test('null/garbage entries are tolerated, not thrown on', () => {
  assert.equal(planResume([null, undefined, open(516)]).dispatch.length, 1)
  assert.equal(planResume(undefined).resume, false)
})

// #3846: a rolling-epic ticket (step=<k>) with no trigger label is waiting for ITS ticket review —
// resuming the epic must not start it unreviewed. Rule: nothing starts a rolling ticket but its review.
test('8. an open rolling ticket with no trigger label is in neither dispatch nor waiting — reported as awaiting review', () => {
  const rolling = { ...open(601, '<!-- pipeline: epic=600 depth=1 step=1 dispatch=work-this -->'), labels: ['type:feat'] }
  const started = { ...open(602, '<!-- pipeline: epic=600 depth=1 step=0 -->'), labels: [{ name: 'work-this' }] }
  const plain = open(603)
  const v = planResume([rolling, started, plain])
  assert.deepEqual(v.dispatch.map((d) => d.number), [602, 603])
  assert.deepEqual(v.waiting, [])
  assert.deepEqual(v.awaitingReview, [601])
  const only = planResume([rolling])
  assert.equal(only.resume, true)
  assert.deepEqual(only.dispatch, [])
  assert.match(only.reason, /waiting for their ticket review/)
})

// #5179: the restart reads `Blocked-by:` with the scheduler's reader (wave-gate.mjs parseBlockers),
// not a second, looser one. Each case goes through planResume — the code path the restart runs.
const dispatched = (v) => v.dispatch.map((d) => d.number)

test('T1. a `- Blocked-by: #N` bullet is read: waits while the blocker is open, dispatched once it closes', () => {
  const body = '- Blocked-by: #3929'
  assert.deepEqual(parseBlockers(body), [3929])
  const w = planResume([open(3929), open(5000, body)])
  assert.deepEqual(w.waiting, [5000])
  assert.deepEqual(dispatched(w), [3929])
  assert.deepEqual(dispatched(planResume([closed(3929), open(5000, body)])), [5000])
})

test('T2. a bullet with trailing prose is read: waits while open, dispatched once closed', () => {
  const body = '- Blocked-by: #4389 (only true after it lands).'
  assert.deepEqual(parseBlockers(body), [4389])
  assert.deepEqual(planResume([open(4389), open(5000, body)]).waiting, [5000])
  assert.deepEqual(dispatched(planResume([closed(4389), open(5000, body)])), [5000])
})

test('T3. a PR number later on the line is not a blocker', () => {
  const body = 'Blocked-by: #3650 (merged to main, PR #3876)'
  assert.deepEqual(parseBlockers(body), [3650])
  assert.deepEqual(planResume([open(3650), open(5000, body)]).waiting, [5000])
  const v = planResume([closed(3650), open(3876), open(5000, body)])
  assert.deepEqual(v.waiting, [])
  assert.ok(dispatched(v).includes(5000))
})

test('T4. a "via PR #N" note later on the line is not a blocker', () => {
  const body = 'Blocked-by: #4952 (done: step 0 on main via PR #4960)'
  assert.deepEqual(parseBlockers(body), [4952])
  assert.deepEqual(planResume([open(4952), open(5000, body)]).waiting, [5000])
  const v = planResume([closed(4952), open(4960), open(5000, body)])
  assert.deepEqual(v.waiting, [])
  assert.ok(dispatched(v).includes(5000))
})

test('T5. "Blocked by" (no hyphen) is not a blocker line', () => {
  const body = 'Blocked by: #12'
  assert.deepEqual(parseBlockers(body), [])
  const v = planResume([open(12), open(5000, body)])
  assert.deepEqual(v.waiting, [])
  assert.ok(dispatched(v).includes(5000))
})

test('T6. a Blocked-by line inside a code fence is ignored', () => {
  const body = 'Example:\n```\nBlocked-by: #3929\n```'
  assert.deepEqual(parseBlockers(body), [])
  const v = planResume([open(3929), open(5000, body)])
  assert.deepEqual(v.waiting, [])
  assert.ok(dispatched(v).includes(5000))
})

test('T7. a Blocked-by line under ## Steps is ignored', () => {
  const body = '## Steps\n1. first\nBlocked-by: #3929\n'
  assert.deepEqual(parseBlockers(body), [])
  const v = planResume([open(3929), open(5000, body)])
  assert.deepEqual(v.waiting, [])
  assert.ok(dispatched(v).includes(5000))
})

test('T8. "Blocked-by: step 2 (#77)" has no leading #N run, so it is not a blocker', () => {
  const body = 'Blocked-by: step 2 (#77)'
  assert.deepEqual(parseBlockers(body), [])
  const v = planResume([open(77), open(5000, body)])
  assert.deepEqual(v.waiting, [])
  assert.ok(dispatched(v).includes(5000))
})
