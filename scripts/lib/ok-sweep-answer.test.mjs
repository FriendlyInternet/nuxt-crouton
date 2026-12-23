// node --test scripts/lib/ok-sweep-answer.test.mjs — one answer per owner `ok` on a PR the merge sweep handles (#5129).
// One test per row of the ticket's row list. Facts are built the way the workflow's `merge` step builds them
// (the gate is the real decideLeafMerge over the same arguments), so a row can't pass on a hand-made gate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { okSweepAnswer } from './ok-sweep-answer.mjs'
import { decideLeafMerge } from './pr-merge-gate.mjs'
import { chooseOkReply, okRevisedText, okReviewWaitText } from './ok-reply.mjs'
import { plainGoReason } from './owner-merge-go.mjs'
import { okAsk } from './ok-ask.mjs'

const GO = { go: true, reason: 'owner approved and nothing changed since', approvedAt: '2026-12-10T10:00:00Z', mergeSince: false }
const prF = (o = {}) => ({ number: 7, state: 'open', merged: false, draft: false, base: 'epic/9-x', head: 'work-7', mergeableState: 'clean', autoMerge: false, ...o })
const checksF = (o = {}) => ({ checkState: 'success', red: false, firstRun: [], redRuns: [], redStatuses: [], go: GO, ...o })

/** A non-v1 PR evaluated all the way to decideLeafMerge (WF:371). */
function leaf({ pr = {}, checks = {}, review = {}, ...rest } = {}) {
  const p = prF(pr)
  const c = checksF(checks)
  const reviewArgs = { baseRef: p.base, headRef: p.head, labels: [], go: c.go, headSha: 'abc12345', headReview: { kind: 'pending' }, countedReview: undefined, files: undefined, ownerHold: null, ...review }
  const gate = decideLeafMerge({ ...reviewArgs, red: c.red, firstRun: c.firstRun, ciGate: c.checkState, mergeableState: p.mergeableState })
  return { pr: p, route: { v1: false, bot: true }, checks: c, reviewArgs, gate, ...rest }
}
const toMain = (o = {}) => leaf({ ...o, pr: { base: 'main', head: 'work-7', ...o.pr } })
const APPROVED = { labels: ['build:approved'], headReview: { kind: 'other' } }

/** A v1 PR: it leaves at WF:351-352 with only v1Result (no reviewArgs, no gate). */
const v1 = ({ pr = {}, checks = {}, answer = { merge: true, code: 'merge', reason: 'reviewed' }, auto = 'armed', reviewSt = { kind: 'other' }, bot = true } = {}) =>
  ({ pr: prF({ base: 'epic/9--v1-x', ...pr }), route: { v1: true, bot }, checks: checksF(checks), v1Result: { answer, auto, reviewSt } })

const NOT_PIPELINE = "skipped:the pipeline didn't write this PR, so it doesn't merge it on an `ok`"
const NOT_EPIC = "skipped:this PR doesn't go into an epic branch, so an `ok` here never merges it"
const NEVER_RAN = `skipped:the checks never ran on this commit; push any commit to start them, then ${okAsk('merges')}`
const MAIN_PENDING = 'Your `ok` is kept. It merges by itself if the build review says go.'
const PENDING_EPIC = chooseOkReply({ state: { kind: 'pending' }, ownerOk: true }).text
const NEEDS_APPROVED = okReviewWaitText({ code: 'needs-approved', n: 7 })
const BUSY_SAVED = 'did:is kept: GitHub was busy or rate-limited; it retries on the next hourly check'
const BUSY_LOST = `skipped:GitHub was busy or rate-limited and the retry couldn't be saved; ${okAsk('merges')}`

// row 1/2
test('row 1/2: merged by this run, merged before, closed, draft → their lines', () => {
  assert.equal(okSweepAnswer(leaf({ pr: {}, review: APPROVED, merged: true })), 'did:merged #7 into `epic/9-x`')
  assert.equal(okSweepAnswer({ pr: prF({ merged: true, state: 'closed' }) }), 'skipped:this PR is already merged')
  assert.equal(okSweepAnswer({ pr: prF({ state: 'closed' }) }), 'skipped:this PR is closed')
  assert.equal(okSweepAnswer({ pr: prF({ draft: true }) }), 'skipped:this PR is still a draft')
})

// row 23
test('row 23: a rate limit part-way → the rate-limit line, never a crash', () => {
  assert.equal(okSweepAnswer({ rateLimited: { recorded: true } }), BUSY_SAVED)
  assert.equal(okSweepAnswer({ pr: prF(), rateLimited: { recorded: true } }), BUSY_SAVED)
  assert.equal(okSweepAnswer({ ...leaf({ checks: { red: true, redRuns: ['E2E'] } }), rateLimited: { recorded: true } }), BUSY_SAVED)
  assert.equal(okSweepAnswer({ pr: prF(), rateLimited: { recorded: false } }), BUSY_LOST)
})

// rows 4/5
test('rows 4/5: not-epic base, main shapes, human PRs', () => {
  assert.equal(okSweepAnswer({ pr: prF({ base: 'develop', head: 'feat-x' }), route: { v1: false, bot: true } }), NOT_EPIC)
  assert.notEqual(okSweepAnswer(toMain()), NOT_EPIC)
  assert.notEqual(okSweepAnswer(leaf({ pr: { base: 'main', head: 'changeset-release/main' } })), NOT_EPIC)
  assert.equal(okSweepAnswer({ pr: prF(), route: { v1: false, bot: false } }), NOT_PIPELINE)
  // a human PR into a v1 base goes on past the not-epic rule (and lands on the not-pipeline line, row 9b)
  const human = v1({ bot: false, answer: { merge: true, code: 'not-pipeline', autoMerge: false }, auto: 'none' })
  assert.notEqual(okSweepAnswer(human), NOT_EPIC)
})

// row 6
test('row 6: dirty → a conflict line that never promises a merge', () => {
  const running = 'did:is kept: the conflict fixer is running; after the fix, #7 still needs the build review\'s go on the new commit before it merges'
  for (const status of ['started', 'recent', 'already']) {
    const a = okSweepAnswer(toMain({ pr: { mergeableState: 'dirty' }, resolver: { status } }))
    assert.equal(a, running, status)
    assert.doesNotMatch(a, /once the checks pass/)
  }
  const refused = okSweepAnswer(toMain({ pr: { mergeableState: 'dirty' }, resolver: { status: 'refused' } }))
  assert.match(refused, /^did:is kept: it conflicts with `main` and nothing is fixing it \(.+\); nothing merges until the conflict is fixed$/)
  assert.match(okSweepAnswer(toMain({ pr: { mergeableState: 'dirty' }, resolver: { status: 'error', error: 'boom' } })), /nothing is fixing it \(.*boom.*\)/)
  assert.match(okSweepAnswer(toMain({ pr: { mergeableState: 'dirty' }, resolver: { status: 'stale' } })), /^did:is kept: it conflicts with `main` and nothing is fixing it/)
  assert.equal(okSweepAnswer(toMain({ pr: { mergeableState: 'dirty' }, resolver: { status: 'not-pipeline' } })),
    'did:is kept: it conflicts with `main`, and this PR has no pipeline ticket, so the conflict has to be fixed by hand; nothing merges until then')
  const epicDirty = 'did:is kept: it conflicts with `epic/9-x`; nothing merges until the conflict is fixed by merging `epic/9-x` in (a merge commit keeps the `ok`)'
  assert.equal(okSweepAnswer(leaf({ pr: { mergeableState: 'dirty' } })), epicDirty)
  assert.equal(okSweepAnswer(leaf({ pr: { mergeableState: 'dirty' }, checks: { checkState: 'missing' } })), epicDirty)
})

// row 7
test('row 7: CI Gate missing on this head → the never-ran line, ending in the standard ask', () => {
  const a = okSweepAnswer(leaf({ checks: { checkState: 'missing' }, review: APPROVED }))
  assert.equal(a, NEVER_RAN)
  assert.ok(a.endsWith(okAsk('merges')))
})

// row 8 + !go.go
test('row 8 + !go.go: revised, no approval, later not ok, first-run / release / main holds, red + revised', () => {
  const revised = { go: false, code: 'revised', reason: 'a commit landed after the approval — needs a fresh ok', approvedAt: '2026-12-10T10:00:00Z', commit: 'deadbeefcafe' }
  assert.equal(okSweepAnswer(leaf({ checks: { go: revised } })), `skipped:${okRevisedText(revised)}`)
  const none = { go: false, reason: 'no owner approval' }
  assert.equal(okSweepAnswer(leaf({ checks: { go: none } })), `skipped:${plainGoReason('no owner approval')}`)
  const notOk = { go: false, reason: 'owner replied not ok (or asked for a change) after the last approval' }
  assert.equal(okSweepAnswer(leaf({ checks: { go: notOk } })), `skipped:${plainGoReason(notOk.reason)}`)
  // first-run hold, release PR and main PR without an ok: go.go false → rule 6, never a review line
  assert.equal(okSweepAnswer(leaf({ checks: { go: none, red: true, redRuns: ['Docs'], firstRun: ['Docs'] } })), `skipped:${plainGoReason('no owner approval')}`)
  assert.equal(okSweepAnswer(leaf({ pr: { base: 'main', head: 'changeset-release/main' }, checks: { go: none } })), `skipped:${plainGoReason('no owner approval')}`)
  assert.equal(okSweepAnswer(toMain({ checks: { go: none } })), `skipped:${plainGoReason('no owner approval')}`)
  assert.equal(okSweepAnswer(leaf({ checks: { go: revised, red: true, redRuns: ['E2E'] } })), `skipped:${okRevisedText(revised)}`)
})

// rows 9a/13
test('rows 9a/13: a red check with a standing ok → "is kept: a check failed (…)", never "did nothing"', () => {
  assert.equal(okSweepAnswer(leaf({ checks: { red: true, redRuns: ['E2E'] }, review: APPROVED })),
    'did:is kept: a check failed (E2E); #7 merges once the checks are green')
  assert.equal(okSweepAnswer(leaf({ checks: { red: true, redRuns: ['CI Gate'], checkState: 'pending' }, review: APPROVED })),
    'did:is kept: a check failed (CI Gate); #7 merges once the checks are green')
  assert.equal(okSweepAnswer(toMain({ checks: { red: true, redRuns: ['E2E'] } })), `note:A check failed (E2E). ${MAIN_PENDING}`)
  assert.equal(okSweepAnswer(v1({ checks: { red: true, redRuns: ['E2E'] }, answer: { merge: false, code: 'red' } })),
    'note:A check failed (E2E). Your `ok` is kept; the merge is decided again once the checks are green.')
})

// failed names
test('failed names: statuses, nothing nameable, first-run checks dropped', () => {
  assert.equal(okSweepAnswer(leaf({ checks: { red: true, redStatuses: ['ci/x'] }, review: APPROVED })),
    'did:is kept: a check failed (ci/x); #7 merges once the checks are green')
  const bare = okSweepAnswer(leaf({ checks: { red: true }, review: APPROVED }))
  assert.equal(bare, 'did:is kept: a check failed; #7 merges once the checks are green')
  assert.doesNotMatch(bare, /\(\)/)
  assert.equal(okSweepAnswer(leaf({ checks: { red: true, redRuns: ['E2E', 'Docs'], firstRun: ['Docs'] }, review: APPROVED })),
    'did:is kept: a check failed (E2E); #7 merges once the checks are green')
})

// row 7 / pending
test('pending checks: review go, main ok-waiting, epic no-review', () => {
  assert.equal(okSweepAnswer(leaf({ checks: { checkState: 'pending' }, review: APPROVED })), 'did:is kept: #7 merges itself when the checks finish')
  const main = okSweepAnswer(toMain({ checks: { checkState: 'pending' } }))
  assert.equal(main, `note:The checks are still running. ${MAIN_PENDING}`)
  assert.doesNotMatch(main, /when the checks finish/)
  assert.equal(okSweepAnswer(leaf({ checks: { checkState: 'pending' } })), `note:The checks are still running. ${PENDING_EPIC}`)
})

// row 9b
test('row 9b: a v1 PR not written by the pipeline → the not-pipeline line in every check state', () => {
  const answer = { merge: true, code: 'not-pipeline', autoMerge: false }
  for (const checks of [{ checkState: 'missing' }, { red: true, redRuns: ['E2E'] }, { checkState: 'pending' }, {}]) {
    assert.equal(okSweepAnswer(v1({ bot: false, checks, answer, auto: 'none' })), NOT_PIPELINE, JSON.stringify(checks))
  }
})

// row 9 (v1 go)
test('row 9: v1 go — armed, auto-merge not switched on, hold + refusal, merged, merge failed', () => {
  assert.equal(okSweepAnswer(v1()), 'did:is the go: GitHub merges #7 once the checks pass')
  assert.equal(okSweepAnswer(v1({ auto: 'none', pr: { autoMerge: true } })), 'did:is the go: GitHub merges #7 once the checks pass')
  assert.equal(okSweepAnswer(v1({ auto: { notEnabled: 'x' } })), "skipped:GitHub didn't switch on auto-merge (x)")
  const hold = okSweepAnswer(v1({ answer: { merge: false, code: 'no-review' }, auto: { notEnabled: 'x' }, reviewSt: { kind: 'pending' } }))
  assert.equal(hold, `note:${PENDING_EPIC}`)
  assert.equal(okSweepAnswer(v1({ auto: 'merged' })), 'did:merged #7 into `epic/9--v1-x`')
  assert.equal(okSweepAnswer(v1({ auto: 'merge-failed' })), 'skipped:GitHub refused the merge; see the run log')
})

// row 9c
test('row 9c: v1 holds — owner-held, no-review, head-unreviewed, shared-code, needs-approved', () => {
  const before = { kind: 'final', at: '2026-12-10T11:00:00Z' }
  const okAgain = chooseOkReply({ state: before, ownerOk: true, okBeforeFinal: true }).text
  assert.equal(okSweepAnswer(v1({ answer: { merge: false, code: 'owner-held' }, auto: 'none', reviewSt: before })), `note:${okAgain}`)
  assert.match(okAgain, /came before this verdict/)
  assert.match(okAgain, /merges as is/)
  assert.equal(okSweepAnswer(v1({ answer: { merge: false, code: 'no-review' }, auto: 'armed', reviewSt: { kind: 'round1' } })),
    `note:${chooseOkReply({ state: { kind: 'round1' }, ownerOk: true }).text}`)
  assert.equal(okSweepAnswer(v1({ answer: { merge: false, code: 'head-unreviewed' }, auto: 'armed', reviewSt: { kind: 'pending' } })),
    `note:${okReviewWaitText({ code: 'head-unreviewed', n: 7 })}`)
  assert.equal(okSweepAnswer(v1({ answer: { merge: false, code: 'shared-code' }, auto: 'armed' })), 'skipped:it changes shared code and needs your ok on the PR')
  const f = v1({ answer: { merge: false, code: 'no-review' }, auto: 'armed', reviewSt: { kind: 'other' } })
  assert.equal(f.reviewArgs, undefined)
  assert.doesNotThrow(() => okSweepAnswer(f))
  assert.equal(okSweepAnswer(f), `note:${NEEDS_APPROVED}`)
  // non-v1 ok-waiting with a null waiting reply (head reviewed go, counted review not after) → the same sentence
  const okWaitingNull = toMain({ review: { headReview: { kind: 'other' } } })
  okWaitingNull.gate = { merge: false, code: 'ok-waiting', review: 'other', reason: 'x' }
  assert.equal(okSweepAnswer(okWaitingNull), `note:${NEEDS_APPROVED}`)
})

// row 12
test('row 12: blocked — pending + review go, green non-v1, v1 go, red', () => {
  assert.equal(okSweepAnswer(leaf({ pr: { mergeableState: 'blocked' }, checks: { checkState: 'pending' }, review: APPROVED })), 'did:is kept: #7 merges itself when the checks finish')
  assert.equal(okSweepAnswer(leaf({ pr: { mergeableState: 'blocked' }, review: APPROVED })),
    "skipped:GitHub is blocking the merge (a required check or approval it waits for); see the PR's merge box")
  const v1Blocked = okSweepAnswer(v1({ pr: { mergeableState: 'blocked' } }))
  assert.equal(v1Blocked, 'did:is the go: GitHub merges #7 once the checks pass')
  assert.equal(okSweepAnswer(leaf({ pr: { mergeableState: 'blocked' }, checks: { red: true, redRuns: ['E2E'] }, review: APPROVED })),
    'did:is kept: a check failed (E2E); #7 merges once the checks are green')
})

// rows 18-20
test('rows 18-20: review holds take their sentence from ok-reply.mjs', () => {
  assert.equal(okSweepAnswer(leaf({ review: { labels: ['build:approved'], headReview: { kind: 'pending' } } })), `note:${okReviewWaitText({ code: 'head-unreviewed', n: 7 })}`)
  assert.equal(okSweepAnswer(toMain()), `note:${MAIN_PENDING}`)
  assert.equal(okSweepAnswer(leaf()), `note:${PENDING_EPIC}`)
  for (const kind of ['round1', 'failed']) {
    assert.equal(okSweepAnswer(leaf({ review: { headReview: { kind } } })), `note:${chooseOkReply({ state: { kind }, ownerOk: true }).text}`, kind)
  }
  const final = { kind: 'final', at: '2026-12-10T11:00:00Z' }
  assert.equal(okSweepAnswer(leaf({ review: { headReview: final, ownerHold: final } })),
    `note:${chooseOkReply({ state: final, ownerOk: true, okBeforeFinal: true }).text}`)
  assert.equal(okSweepAnswer(leaf({ review: { headReview: { kind: 'other' } } })), `note:${NEEDS_APPROVED}`)
})

// rows 21-23
test('rows 21-23: merged, merge failed, rate limit saved / not saved', () => {
  assert.equal(okSweepAnswer(leaf({ review: APPROVED, merged: true })), 'did:merged #7 into `epic/9-x`')
  assert.equal(okSweepAnswer(leaf({ review: APPROVED, mergeError: 'Base branch was modified' })), 'skipped:GitHub refused the merge (Base branch was modified)')
  assert.equal(okSweepAnswer({ ...leaf({ review: APPROVED }), rateLimited: { recorded: true } }), BUSY_SAVED)
  assert.equal(okSweepAnswer({ ...leaf({ review: APPROVED }), rateLimited: { recorded: false } }), BUSY_LOST)
})

test('unknown gate code → the merge sweep held it (<code>)', () => {
  const f = leaf({ review: APPROVED })
  f.gate = { merge: false, code: 'something-new', reason: 'x' }
  assert.equal(okSweepAnswer(f), 'skipped:the merge sweep held it (something-new)')
})

// covers: T9 (#5634) — a review-running hold answers the `ok` with "kept, a build review is still running"
test('5634 T9: review-running hold (non-v1 and v1) → note with the review-running sentence', () => {
  const RUNNING = okReviewWaitText({ code: 'review-running', n: 7 })
  assert.ok(RUNNING)
  assert.match(RUNNING, /#7/)
  assert.match(RUNNING, /kept/)
  assert.notEqual(RUNNING, NEEDS_APPROVED)
  const gate = decideLeafMerge({ baseRef: 'main', headRef: 'work-7', labels: [], go: GO, headSha: 'abc12345', headReview: { kind: 'other' }, files: ['scripts/x.mjs'], red: false, firstRun: [], ciGate: 'success', mergeableState: 'clean', reviewRunning: true })
  assert.equal(gate.code, 'review-running')
  assert.equal(okSweepAnswer({ ...toMain({ review: { headReview: { kind: 'other' } } }), gate }), `note:${RUNNING}`)
  assert.equal(okSweepAnswer(v1({ answer: { merge: false, code: 'review-running', reason: 'running' }, auto: 'none' })), `note:${RUNNING}`)
})

test('every answer is one of did:/skipped:/note: and never empty', () => {
  const all = [okSweepAnswer({}), okSweepAnswer(leaf()), okSweepAnswer(v1()), okSweepAnswer(toMain({ checks: { checkState: 'pending' } }))]
  for (const a of all) assert.match(a, /^(did|skipped|note):.+/)
})
