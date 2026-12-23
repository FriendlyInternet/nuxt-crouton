// ok-sweep-answer.mjs — the one answer to an owner `ok` on a PR the merge sweep handles (#5129, epic #5068). Pure.
//
// The `merge` step of automerge-epic-subpr.yml gathers `facts` (only what it already read) and writes them as
// one step output; on an `issue_comment` run, scripts/ok-sweep-answer.mjs turns them into `outcome`, which the
// `ok-receipt` job in on-comment.yml posts when no pipeline note answered the `ok` already.
//
// Returns `did:<clause read after "Your `ok`">` | `skipped:<why it did nothing>` | `note:<full sentence>`.
// Rules run in a fixed order, first match wins. Review wording is never written here: it comes from ok-reply.mjs.
import { decideReview, skipBeforeReads } from './pr-merge-gate.mjs'
import { okWaitingReply, okReviewWaitText, chooseOkReply, okRevisedText } from './ok-reply.mjs'
import { plainGoReason } from './owner-merge-go.mjs'
import { okAsk } from './ok-ask.mjs'

const NOT_PIPELINE = "skipped:the pipeline didn't write this PR, so it doesn't merge it on an `ok`"
const RUNNING = ['started', 'recent', 'already']
const STUCK = {
  stale: 'the last try to merge it in did not bring the branch up to date',
  refused: 'the last try to merge it in was refused',
}

const mergedLine = (pr) => `did:merged #${pr.number} into \`${pr.base}\``

/** The red checks that hold the merge: red runs minus first-run checks (they don't hold it), then failed statuses. `a`: 'a' | 'A'. */
function failedClause(checks, a = 'a') {
  const firstRun = new Set(checks.firstRun || [])
  const names = [...new Set([...(checks.redRuns || []).filter((n) => !firstRun.has(n)), ...(checks.redStatuses || [])])]
  return names.length ? `${a} check failed (${names.join(', ')})` : `${a} check failed`
}

/** The one place a non-v1 review hold becomes a sentence (all texts from ok-reply.mjs). Never empty. */
function reviewSentence(review, facts) {
  const n = facts.pr.number
  const reply = okWaitingReply({ gate: review, go: facts.checks.go, reviewSt: facts.reviewArgs?.headReview })
  if (reply) return reply.text
  if (review?.code === 'head-unreviewed') return okReviewWaitText({ code: 'head-unreviewed', n })
  if (review?.code === 'review-running') return okReviewWaitText({ code: 'review-running', n })   // #5634
  return okReviewWaitText({ code: 'needs-approved', n })
}

/** Rule 3: a conflicting PR. No line promises a merge — after a fix the merge is decided again. */
function conflictLine(facts) {
  const { pr, resolver } = facts
  if (!resolver) return `did:is kept: it conflicts with \`${pr.base}\`; nothing merges until the conflict is fixed by merging \`${pr.base}\` in (a merge commit keeps the \`ok\`)`
  if (RUNNING.includes(resolver.status)) return `did:is kept: the conflict fixer is running; after the fix, #${pr.number} still needs the build review's go on the new commit before it merges`
  if (resolver.status === 'not-pipeline') return `did:is kept: it conflicts with \`${pr.base}\`, and this PR has no pipeline ticket, so the conflict has to be fixed by hand; nothing merges until then`
  const why = STUCK[resolver.status] || `the conflict fixer could not be started: ${resolver.error || 'unknown error'}`
  return `did:is kept: it conflicts with \`${pr.base}\` and nothing is fixing it (${why}); nothing merges until the conflict is fixed`
}

/** Rule 10: the v1 path. Reads only facts.v1Result (a v1 PR leaves before reviewArgs is set). */
function v1Line(facts) {
  if (!facts.v1Result) return null
  return v1AutoLine(facts) ?? v1HoldLine(facts)
}

/** What GitHub's auto-merge did with the v1 answer. */
function v1AutoLine({ pr, v1Result }) {
  const { answer = {}, auto } = v1Result
  if (auto === 'merged') return mergedLine(pr)
  if (answer.merge && (auto === 'armed' || (auto === 'none' && pr.autoMerge))) return `did:is the go: GitHub merges #${pr.number} once the checks pass`
  if (answer.code === 'not-pipeline') return NOT_PIPELINE
  if (auto === 'merge-failed') return 'skipped:GitHub refused the merge; see the run log'
  return answer.merge && auto?.notEnabled ? `skipped:GitHub didn't switch on auto-merge (${auto.notEnabled})` : null
}

/** The v1 holds: waiting on the review, an unreviewed head, shared code. */
function v1HoldLine({ pr, checks, v1Result }) {
  const { answer = {}, reviewSt } = v1Result
  if (['no-review', 'owner-held'].includes(answer.code)) return `note:${v1ReviewSentence(reviewSt, checks.go, pr.number)}`
  if (answer.code === 'head-unreviewed') return `note:${okReviewWaitText({ code: 'head-unreviewed', n: pr.number })}`
  if (answer.code === 'review-running') return `note:${okReviewWaitText({ code: 'review-running', n: pr.number })}`   // #5634
  return answer.code === 'shared-code' ? 'skipped:it changes shared code and needs your ok on the PR' : null
}

/** The v1 review-hold sentence, exactly as okReplyNote picks it (v1-merge-io.mjs); never empty. */
function v1ReviewSentence(reviewSt, go = {}, n) {
  const okBeforeFinal = ['final', 'needs-owner'].includes(reviewSt?.kind) && !(new Date(go.approvedAt) > new Date(reviewSt.at))
  const reply = chooseOkReply({ state: reviewSt, ownerOk: true, okBeforeFinal })
  return reply ? reply.text : okReviewWaitText({ code: 'needs-approved', n })
}

/**
 * @param {object} facts — what the workflow's `merge` step gathered: pr, route, resolver, checks, reviewArgs,
 *   gate, v1Result, merged, mergeError, rateLimited (any may be missing when the run stopped early)
 * @returns {string} `did:…` | `skipped:…` | `note:…`, never empty
 */
export function okSweepAnswer(facts = {}) {
  const early = stateLine(facts) ?? busyLine(facts)
  if (early) return early
  if (!facts.pr) return heldLine(facts)
  // 3. a conflict, before any check rule (no checks run on a conflicting PR)
  const before = scopeLine(facts) ?? (facts.pr.mergeableState === 'dirty' ? conflictLine(facts) : null)
  if (before) return before
  if (!facts.checks || !facts.route) return heldLine(facts)
  const isV1 = facts.route.v1 === true
  const review = !isV1 && facts.reviewArgs ? decideReview(facts.reviewArgs) : null
  // 10. the v1 path (rules 7-9 are non-v1 only)
  const line = redLine(facts, isV1, review) ?? waitLine(facts) ?? (isV1 ? v1Line(facts) : nonV1Line(facts, review))
  // 11. the merge itself failed; 12. anything else — never empty
  return line ?? (facts.mergeError ? `skipped:GitHub refused the merge (${facts.mergeError})` : heldLine(facts))
}

const heldLine = (facts) => `skipped:the merge sweep held it (${facts.gate?.code ?? facts.v1Result?.answer?.code ?? 'no decision'})`

/** Rule 1: merged / closed / draft (facts.pr only when it was read). */
function stateLine({ pr, merged }) {
  if (!pr) return null
  if (merged) return mergedLine(pr)
  if (pr.merged) return 'skipped:this PR is already merged'
  if (pr.state !== 'open') return 'skipped:this PR is closed'
  return pr.draft ? 'skipped:this PR is still a draft' : null
}

/** Rule 1b: a rate limit or GitHub server error — needs nothing else. */
function busyLine({ rateLimited }) {
  if (!rateLimited) return null
  return rateLimited.recorded
    ? 'did:is kept: GitHub was busy or rate-limited; it retries on the next hourly check'
    : `skipped:GitHub was busy or rate-limited and the retry couldn't be saved; ${okAsk('merges')}`
}

/** Rule 2: not a PR the pipeline merges. */
function scopeLine({ pr, route }) {
  if (skipBeforeReads({ draft: false, authorIsPipeline: true, baseRef: pr.base, headRef: pr.head }).code === 'not-epic-base') {
    return "skipped:this PR doesn't go into an epic branch, so an `ok` here never merges it"
  }
  return route && !route.bot ? NOT_PIPELINE : null
}

/** Rule 4: a red check with a standing ok. */
function redLine(facts, isV1, review) {
  const { checks, pr } = facts
  if (!checks.go?.go || !checks.red) return null
  if (isV1) return `note:${failedClause(checks, 'A')}. Your \`ok\` is kept; the merge is decided again once the checks are green.`
  if (review?.merge) return `did:is kept: ${failedClause(checks)}; #${pr.number} merges once the checks are green`
  return `note:${failedClause(checks, 'A')}. ${reviewSentence(review, facts)}`
}

/** Rules 5-6: CI Gate never ran on this head; no standing ok. */
function waitLine({ checks }) {
  if (checks.checkState === 'missing') return `skipped:the checks never ran on this commit; push any commit to start them, then ${okAsk('merges')}`
  const go = checks.go || {}
  if (go.go) return null
  return `skipped:${go.code === 'revised' ? okRevisedText(go) : plainGoReason(go.reason)}`
}

/** Rules 7-9 (non-v1): checks still running; GitHub blocks it with green checks; review holds. */
function nonV1Line(facts, review) {
  const { checks, pr, gate } = facts
  if (checks.checkState === 'pending') {
    return review?.merge ? `did:is kept: #${pr.number} merges itself when the checks finish` : `note:The checks are still running. ${reviewSentence(review, facts)}`
  }
  if (pr.mergeableState === 'blocked') return "skipped:GitHub is blocking the merge (a required check or approval it waits for); see the PR's merge box"
  return ['no-review', 'ok-waiting', 'head-unreviewed', 'review-running'].includes(gate?.code) ? `note:${reviewSentence(gate, facts)}` : null
}
