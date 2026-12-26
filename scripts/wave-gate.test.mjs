/**
 * #1688 contract — the wave scheduler's green-branch gate.
 *
 * The incident it encodes: on epic #1652, #1655 merged a deliberately FAILING test contract
 * (correct — that is the test-first gate), its implementation run then died on a provider
 * quota, and the wave scheduler released wave 2 onto a branch with 35 red tests and a
 * throwing parser.
 *
 *   node --test scripts/wave-gate.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseBlockers,
  isDispatched,
  summarizeChecks,
  shouldRelease,
  formatHoldComment,
  formatReleaseComment,
  releaseLabel,
  HOLD_MARKER,
} from './wave-gate.mjs'

// #5203: shouldRelease takes blocker objects ({ number, state, stateReason }), not bare states.
const bs = (...states) => states.map((state, i) => ({ number: i + 1, state }))

test('parseBlockers reads one and many blockers', () => {
  assert.deepEqual(parseBlockers('Blocked-by: #454'), [454])
  assert.deepEqual(parseBlockers('Blocked-by: #275, #276'), [275, 276])
  assert.deepEqual(parseBlockers('body\n\nBlocked-by: #1655, #1656\n'), [1655, 1656])
})

test('parseBlockers dedupes and tolerates no line', () => {
  assert.deepEqual(parseBlockers('Blocked-by: #5, #5'), [5])
  assert.deepEqual(parseBlockers('no dependency line here'), [])
  assert.deepEqual(parseBlockers(''), [])
  assert.deepEqual(parseBlockers(undefined), [])
})

// ── #4662: only a line-start Blocked-by: outside ## Steps and code fences counts ──
const STEP_4626 = '3. Claims need a confirmed color and carry it; the claim guard refuses a chat with no color. Blocked-by: #4625 (the Pipeline faults chat\'s ticket that moves `claim.mjs` to REST).'

test('W1 the #4626 step-list line does not read as blocked', () => {
  assert.deepEqual(parseBlockers(`## Steps\n1. a\n${STEP_4626}\n4. b`), [])
})

test('W2 a mid-sentence Blocked-by outside a Steps list does not block', () => {
  assert.deepEqual(parseBlockers('Some text. Blocked-by: #12 here'), [])
})

test('W3 a line-start Blocked-by inside ## Steps is ignored; under a later ## heading it counts', () => {
  assert.deepEqual(parseBlockers('## Steps\nBlocked-by: #7\n'), [])
  assert.deepEqual(parseBlockers('## Steps\n1. a\n## Notes\nBlocked-by: #7\n'), [7])
})

test('W4 a line-start Blocked-by outside the list still blocks', () => {
  assert.deepEqual(parseBlockers('Blocked-by: #454'), [454])
})

test('W5 a bullet before Blocked-by is allowed', () => {
  assert.deepEqual(parseBlockers('- Blocked-by: #3929'), [3929])
  assert.deepEqual(parseBlockers('* Blocked-by: #1'), [1])
})

test('W6 every line counts, any case, spaces around the colon', () => {
  assert.deepEqual(parseBlockers('blocked-by :  #5,#6  #7\nBlocked-by: #8'), [5, 6, 7, 8])
  assert.deepEqual(parseBlockers('Blocked-by: #5, #5'), [5])
})

test('W7 a trailing note adds nothing', () => {
  assert.deepEqual(parseBlockers('Blocked-by: #4389 (only after #9999)'), [4389])
})

test('W8 a Blocked-by inside a fenced code block is ignored', () => {
  assert.deepEqual(parseBlockers('```\nBlocked-by: #3\n```'), [])
})

test('W9 a ### sub-heading stays inside ## Steps', () => {
  assert.deepEqual(parseBlockers('## Steps\n### Later\nBlocked-by: #9\n'), [])
})

test('S1 an issue that already has sub-issues is never released', () => {
  assert.deepEqual(shouldRelease({ blockers: bs('closed'), labels: [], hasSubIssues: true }), { release: false, reason: 'already-split' })
  assert.equal(shouldRelease({ blockers: bs('closed'), labels: [], hasSubIssues: false, approved: true }).release, true)
})

test('isDispatched catches every in-flight label, in either shape', () => {
  assert.equal(isDispatched(['delegate']), true)
  assert.equal(isDispatched([{ name: 'status:in-progress' }]), true)
  assert.equal(isDispatched([{ name: 'type:feat' }]), false)
  assert.equal(isDispatched([]), false)
  // #1750: the event-driven pipeline sends a leaf straight to the single-use worker with
  // `work-this` (never `delegate`), and a still-splitting child gets `delegate-pi`. Missing
  // these made an issue a worker was already building look un-dispatched, so the scheduler
  // would pile `delegate` on top and start a redundant run against live work.
  assert.equal(isDispatched(['work-this']), true)
  assert.equal(isDispatched([{ name: 'delegate-pi' }]), true)
})

// ── summarizeChecks ──────────────────────────────────────────────────────────

test('all completed + successful → success', () => {
  assert.equal(summarizeChecks([
    { status: 'completed', conclusion: 'success' },
    { status: 'completed', conclusion: 'success' },
  ]), 'success')
})

test('any failure → failure (the #1652 case)', () => {
  assert.equal(summarizeChecks([
    { status: 'completed', conclusion: 'success' },
    { status: 'completed', conclusion: 'failure' },
  ]), 'failure')
})

test('timed_out / cancelled / action_required all count as failure', () => {
  for (const conclusion of ['timed_out', 'cancelled', 'action_required']) {
    assert.equal(summarizeChecks([{ status: 'completed', conclusion }]), 'failure', conclusion)
  }
})

test('unfinished CI is pending, never success — releasing on it reopens the race', () => {
  assert.equal(summarizeChecks([
    { status: 'completed', conclusion: 'success' },
    { status: 'in_progress', conclusion: null },
  ]), 'pending')
  assert.equal(summarizeChecks([{ status: 'queued', conclusion: null }]), 'pending')
})

test('skipped and neutral runs are ignored, not treated as green', () => {
  assert.equal(summarizeChecks([{ status: 'completed', conclusion: 'skipped' }]), 'unknown')
  assert.equal(summarizeChecks([
    { status: 'completed', conclusion: 'skipped' },
    { status: 'completed', conclusion: 'failure' },
  ]), 'failure')
})

test('no checks at all → unknown (must not hard-block a repo with no CI for that ref)', () => {
  assert.equal(summarizeChecks([]), 'unknown')
})

// ── shouldRelease ────────────────────────────────────────────────────────────

const CLOSED = bs('closed', 'closed')

test('THE #1652 CASE: blockers closed but branch red → held', () => {
  const d = shouldRelease({ blockers: bs('closed'), branchStatus: 'failure', approved: true })
  assert.equal(d.release, false)
  assert.equal(d.reason, 'branch-red')
})

test('blockers closed and branch green → released', () => {
  const d = shouldRelease({ blockers: CLOSED, branchStatus: 'success', approved: true })
  assert.equal(d.release, true)
  assert.equal(d.reason, 'green')
})

test('an open blocker holds regardless of branch colour', () => {
  assert.equal(shouldRelease({ blockers: [{ number: 1, state: 'closed' }, { number: 2, state: 'open' }], branchStatus: 'success' }).reason, 'blockers-open')
})

test('an already-dispatched issue is never re-released', () => {
  const d = shouldRelease({ blockers: CLOSED, labels: ['delegate'], branchStatus: 'success' })
  assert.equal(d.release, false)
  assert.equal(d.reason, 'already-dispatched')
})

test('pending and unknown still RELEASE — the gate stops silent-bad, not slow', () => {
  // Deliberate: holding on pending/unknown would deadlock any chain whose ref has no CI,
  // and this workflow has no timer to rescue it.
  assert.equal(shouldRelease({ blockers: CLOSED, branchStatus: 'pending', approved: true }).release, true)
  assert.equal(shouldRelease({ blockers: CLOSED, branchStatus: 'unknown', approved: true }).release, true)
  assert.equal(shouldRelease({ blockers: CLOSED, branchStatus: 'unknown', approved: true }).reason, 'ungated-unknown')
})

test('no blockers → nothing to release', () => {
  assert.equal(shouldRelease({ blockers: [], branchStatus: 'success' }).reason, 'no-blockers')
})

test('defaults are safe when called with nothing', () => {
  assert.equal(shouldRelease().release, false)
})

// covers: #5805 T1 — left out, `approved` is false: blockers done but nobody said yes → ask, no label
test('R6 blockers closed, no yes → not released, ask (no-yes)', () => {
  const d = shouldRelease({ blockers: [{ number: 5760, state: 'closed', stateReason: 'completed' }], labels: ['type:test'], body: 'Blocked-by: #5760' })
  assert.equal(d.release, false)
  assert.equal(d.reason, 'no-yes')
  assert.equal(d.ask, true)
  assert.equal(d.label, undefined)
})

// ── #5203: the release asks canStart first ──
// covers: T3
test('R1 a blocker closed as not planned → not released, ask the owner (how #3671 started on 10 Dec)', () => {
  const d = shouldRelease({ blockers: [{ number: 10, state: 'closed', stateReason: 'not_planned' }], labels: [], branchStatus: 'success', body: 'Blocked-by: #10' })
  assert.equal(d.release, false)
  assert.equal(d.reason, 'blocker-not-planned')
  assert.equal(d.ask, true)
  assert.match(d.whatMustChange, /#10/)
})
// covers: T3
test('R2 status:blocked with its blocker completed → on-hold, no ask', () => {
  const d = shouldRelease({ blockers: [{ number: 10, state: 'closed', stateReason: 'completed' }], labels: [{ name: 'status:blocked' }], branchStatus: 'success' })
  assert.equal(d.release, false)
  assert.equal(d.reason, 'on-hold')
  assert.equal(d.ask, false)
})
// covers: T3
test('R3 blocker completed and work-this on → already-dispatched, as today', () => {
  assert.deepEqual(shouldRelease({ blockers: [{ number: 10, state: 'closed', stateReason: 'completed' }], labels: ['work-this'] }), { release: false, reason: 'already-dispatched' })
})
// covers: T3
test('R4 blocker completed, branch red → branch-red, as today', () => {
  assert.deepEqual(shouldRelease({ blockers: [{ number: 10, state: 'closed', stateReason: 'completed' }], branchStatus: 'failure', approved: true }), { release: false, reason: 'branch-red' })
})
// covers: T3
test('R5 a missing (404) blocker never holds the release; parked does', () => {
  assert.equal(shouldRelease({ blockers: [{ number: 10, state: 'missing' }], approved: true }).release, true)
  assert.equal(shouldRelease({ blockers: [{ number: 10, state: 'closed' }], labels: ['parked'] }).reason, 'parked')
})

// ── comments ─────────────────────────────────────────────────────────────────

test('the hold comment is deduped, self-resolving and overridable', () => {
  const c = formatHoldComment({ issueNumber: 1656, branch: 'epic/1652-sales-paste-import', doneNumber: 1655 })
  assert.ok(c.startsWith(HOLD_MARKER))
  assert.match(c, /epic\/1652-sales-paste-import` is red/)
  assert.match(c, /releases itself/)       // no human action needed in the normal case
  assert.match(c, /apply `work-this` by hand to override/) // but an escape hatch exists
})

test('the release comment names the blocker and only claims green when it is', () => {
  assert.match(formatReleaseComment({ doneNumber: 1655, branchStatus: 'success' }), /Its branch is green/)
  assert.doesNotMatch(formatReleaseComment({ doneNumber: 1655, branchStatus: 'unknown' }), /green/)
})

// ── #1923: release with the label the decomposer already chose ───────────────────────
// Measured on the #1750 live-fire: #1919/#1920 were planned as leaves, blocked, then released
// with `delegate` — each costing a decompose run purely to re-derive `{"leaf": true}`.
test('releaseLabel honours a recorded dispatch, else falls back to delegate', () => {
  assert.equal(releaseLabel('<!-- pipeline: epic=1 depth=1 dispatch=work-this -->'), 'work-this')
  assert.equal(releaseLabel('<!-- pipeline: epic=1 depth=2 dispatch=delegate-pi -->'), 'delegate-pi')
  // no record → exactly today's behaviour. Hand-sequenced epics and everything predating the
  // event-driven pipeline must keep working untouched.
  assert.equal(releaseLabel('<!-- pipeline: epic=1 depth=1 -->'), 'delegate')
  assert.equal(releaseLabel('Blocked-by: #12\n\njust prose'), 'delegate')
  assert.equal(releaseLabel(''), 'delegate')
  assert.equal(releaseLabel(undefined), 'delegate')
})

test('an unrecognised dispatch value is NOT applied as a label', () => {
  // the body is model-authored and this value becomes a label that starts a run — allow-list only
  for (const bad of ['status:blocked', 'epic', 'rm -rf', 'WORK-THIS', 'delegate-x']) {
    assert.equal(releaseLabel(`<!-- pipeline: epic=1 dispatch=${bad} -->`), 'delegate', `must reject: ${bad}`)
  }
})

test('shouldRelease carries the label through, and the comment names it', () => {
  const d = shouldRelease({
    blockers: bs('closed'), labels: [], branchStatus: 'success', approved: true,
    body: '<!-- pipeline: epic=1 depth=1 dispatch=work-this -->',
  })
  assert.equal(d.release, true)
  assert.equal(d.label, 'work-this')
  assert.match(formatReleaseComment({ doneNumber: 5, branchStatus: 'success', label: d.label }), /applied `work-this`/)
  // a held decision carries no label — nothing is applied
  assert.equal(shouldRelease({ blockers: bs('open'), body: '<!-- pipeline: dispatch=work-this -->' }).label, undefined)
  // and the comment's default keeps the old wording for callers that pass nothing
  assert.match(formatReleaseComment({ doneNumber: 5, branchStatus: 'success' }), /applied `delegate`/)
})
