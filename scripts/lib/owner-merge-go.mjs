// owner-merge-go.mjs — has the owner said "go" on a held PR? (#2832)
//
// The owner's `ok` (or legacy `lgtm`/`approve`) on a PR held for a human IS the merge
// decision: once checks are green the pipeline merges it, so no second trip to tap Merge.
// Pure decision only — the workflow supplies the PR's comments and commits.
//
// Rules: the approval must be by the owner, a real user comment (not a 🤖-headed agent
// comment — `isApproval` enforces that), the owner's latest verdict must not be a later
// `not ok`, any later owner comment that is neither (e.g. `ok, but rename X`) is a change
// request and resets the verdict, and no NON-MERGE commit may land after it (a worker revision
// needs a fresh `ok`; a plain "merge main/epic into branch" commit does not). Review screenshots
// are no longer commits (#3351), so there is no capture-commit exemption.

// A CI-fix commit (#3104): the fix-bot's commit carries this trailer and is committed by claude[bot].
// Owner decision (#3058): such a commit keeps the owner's `ok`; a worker revision commit voids it.
// The test lives in ci-fix-commit.mjs (#3668) so the fix-ci workflow can copy it on its own.
import { CI_FIX_MARKER, isCiFixCommit } from './ci-fix-commit.mjs'
import { isAgentComment, isApproval } from '../approval.mjs'

export { CI_FIX_MARKER }

/**
 * @param {{ comments: Array<{user?: {login?: string, type?: string}, body?: string, created_at: string}>,
 *           commits: Array<{parents?: unknown[], files?: Array<string | {filename: string}>, commit?: {committer?: {date?: string}, author?: {date?: string}}}>,
 *           owner: string }} input
 * @returns {{ go: boolean, reason: string, approvedAt?: string, mergeSince?: boolean, code?: 'revised', commit?: string }} — `mergeSince`: a merge commit landed after the ok (#3467);
 *   `code: 'revised'` + `commit`: the ok was voided by a later commit, `commit` = the first voiding commit's sha (#4815)
 */
export function ownerMergeGo({ comments = [], commits = [], owner }) {
  const mine = comments
    .filter(c => c.user?.login?.toLowerCase() === String(owner).toLowerCase() && c.user?.type !== 'Bot' && !isAgentComment(c.body))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))

  let verdict = null
  for (const c of mine) {
    if (isApproval(c.body)) verdict = { yes: true, at: c.created_at }
    else verdict = { yes: false, at: c.created_at } // `not ok`, or any other reply = change request
  }
  if (!verdict) return { go: false, reason: 'no owner approval' }
  if (!verdict.yes) return { go: false, reason: 'owner replied not ok (or asked for a change) after the last approval' }

  const approvedAt = new Date(verdict.at)
  // `find`, not `some`: the first voiding commit (listCommits is oldest first) names the note (#4815)
  const revised = commits.find(k => {
    if ((k.parents || []).length > 1) return false // a merge commit (main/epic into branch)
    if (isCiFixCommit(k)) return false // fix-bot commit after a red check keeps the ok
    const d = k.commit?.committer?.date || k.commit?.author?.date
    return d && new Date(d) > approvedAt
  })
  if (revised) return { go: false, code: 'revised', reason: 'a commit landed after the approval — needs a fresh ok', approvedAt: verdict.at, commit: revised.sha }
  // A merge commit keeps the ok, but it may have resolved conflicts (new code the owner never saw), so
  // the caller makes the PR wait for a build review of the new head (#3467).
  const mergeSince = commits.some(k => {
    if ((k.parents || []).length <= 1) return false
    const d = k.commit?.committer?.date || k.commit?.author?.date
    return d && new Date(d) > approvedAt
  })
  if (mergeSince) return { go: true, reason: 'owner approved; a base merge landed since', approvedAt: verdict.at, mergeSince: true }
  return { go: true, reason: 'owner approved and nothing changed since', approvedAt: verdict.at, mergeSince: false }
}

// Plain words for why an epic-PR `ok` did nothing (#5109): ownerMergeGo().reason and the
// ignoreReason texts in epic-merge-decision.mjs. The ok-receipt job posts them to the owner.
const PLAIN_GO_REASONS = {
  'no owner approval': "I couldn't find your `ok` on this PR yet (GitHub may not list it yet) — send `ok` again in a minute",
  'owner replied not ok (or asked for a change) after the last approval': 'a later reply of yours asks for a change, so this PR waits for a fresh `ok`',
  'a commit landed after the approval — needs a fresh ok': 'a commit landed after your `ok` — send `ok` again to approve the new code',
  'comment is from a bot': 'the comment came from a bot',
  'not from the owner': 'the comment is not from the owner',
  'not an approval': "the comment isn't an approval",
  'PR is not open': 'this PR is closed',
  'base is not main': "this PR doesn't merge into main",
  'head is not an epic/* branch': "this PR isn't an epic PR",
  'PR is a draft (approve-draft-pr releases it first)': 'this PR is still a draft',
}

/** A go / ignore reason in plain words; unknown text passes through unchanged. */
export function plainGoReason(reason) {
  return Object.hasOwn(PLAIN_GO_REASONS, reason) ? PLAIN_GO_REASONS[reason] : reason
}
