import { decideSharedCodeHold } from '../shared-code-hold.mjs'
import { isV1Base } from './pipeline-version.mjs'
import { okAsk } from './ok-ask.mjs'
import { isHeldForLook } from './held-draft-ready.mjs'
import { stageForPath } from '../harness-stages.mjs'
import { stages, unstaged } from '../../harness.config.mjs'
import { isReviewRunning } from './build-review-check.mjs'

// #5634: re-exported so the automerge workflow takes it from the import it already has.
export { isReviewRunning }
// The leaf merge rules for a PR the automerge workflow is about to merge (#3103) live in THIS FILE (#3491, #3461):
//   decideReview()         who said yes (owner ok / build:approved on the reviewed head) — review only, no CI facts.
//   decideLeafMerge()      preflight (red check, CI Gate, mergeable) + first-run rule + decideReview(); what today's workflow uses.
//   decideV1()             the v1 answer for a PR into a v1 epic branch: review only, GitHub does the CI wait (#3501).
//   mergeDecisionCheck()   the check-run payload for an answer (pass = success, wait = in_progress, never neutral).
//   skipBeforeReads() / applySharedCodeHold()  the pre-read skips and the packages/ + workflows hold.
//   applyReviewRunningHold()  a running "Build review" check on the head holds a merge (#5634)
//   needsOwnerOk()         would the owner's `ok` be what merges this reviewed-go PR? (the build-review "Next" line, #4164)
//
//   (#3467) A merge commit after the owner's `ok` keeps the ok but may have resolved conflicts, so the PR
//   also waits for a build-review `go` on the CURRENT head (`headReview.kind === 'other'`); on an epic base
//   `build:approved` only counts when the head itself was reviewed `go` (the label outlives a new push).
//   work-* → main  : owner `ok` + (review go on the head, or the ok came after the review result of the newest
//                    commit that can void an ok — `countedReview`); else `ok-waiting` (#5002). An early ok on an
//                    incubator-only PR still merges at once (#3757). `countedReview` defaults to `headReview`.
//   changeset-release/main → main : owner ok + green CI, no build review (#3395)
//   work-* → main, every file in the incubator stage + build review go on the current head → merges
//                    without the owner's ok (#3757); `files` is changedPaths() of the PR's listFiles (a rename counts its old path too)
//   epic/* → main  : not decided here — scripts/epic-merge-decision.mjs owns it (#3105)
//   work-* → epic/*: `build:approved`, OR the owner's `ok` given AFTER the reviewer's final "rejected
//                    twice" hold on this commit (#3173) — `ownerHold` is {kind, at} from reviewState() when kind is final or needs-owner (#3428), else null
//
// Pure. `go` is the already-computed result of ownerMergeGo(); `ciGate` is the required check's
// state ('success' | 'pending' | 'missing' | …); `red` is true when any check has failed.
// `firstRun` (#3470) names red checks that fail only because the PR adds the code they load; they are
// ignored, but ONLY with the owner's ok (never without it, even for a `build:approved` PR).
// `code` lets the caller react to a specific hold (e.g. warn once when the CI Gate never reported).
const hold = (code, reason) => ({ merge: false, code, reason })

// #3395: the changesets "Version Packages" PR — merged by the owner's ok alone (it carries versions + changelogs).
export const RELEASE_HEAD = 'changeset-release/main'
const releaseToMain = (base, head) => base === 'main' && head === RELEASE_HEAD

const okAfter = (go, ownerHold) =>
  Boolean(ownerHold?.at && go?.go && go.approvedAt && new Date(go.approvedAt) > new Date(ownerHold.at))

const preflight = ({ baseRef, head, red, ciGate, mergeableState }) => {
  const leafToMain = (baseRef === 'main' && head.startsWith('work-')) || releaseToMain(baseRef, head)
  if (!leafToMain && !String(baseRef).startsWith('epic/')) return hold('ineligible', `base ${baseRef} / head ${head} is not an auto-merge shape`)
  if (['dirty', 'blocked'].includes(mergeableState)) return hold('unmergeable', `not auto-mergeable (state=${mergeableState})`)
  if (red) return hold('red', 'has a failing check')
  if (ciGate !== 'success') return hold(`ci-${ciGate}`, `CI Gate is ${ciGate}`)
  return null
}

// #3757: true only when there IS a file list and every file resolves to the incubator stage —
// identified by `deploy: 'preview'`, never the stage key, so a poc→spike rename keeps working.
// An empty or missing list never counts (`[].every()` is true).
export function isIncubatorOnly(files, model = { stages, unstaged }) {
  return Array.isArray(files) && files.length > 0 && files.every((f) => stageForPath(f, model).stage.deploy === 'preview')
}

// #3757: every path a PR touches, from GitHub's listFiles entries — a rename counts BOTH its new name and its
// old one (`previous_filename`), so moving packages/x.ts → pocs/x.ts is not seen as incubator-only.
export function changedPaths(entries = []) {
  return [...new Set(entries.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean))]
}

// #5002: a review "result" is go, no-go (round1/final), needs-owner or could-not-run — anything but pending.
const RESULTS = ['other', 'round1', 'final', 'needs-owner', 'failed']
const okAfterResult = (go, r) =>
  Boolean(r && RESULTS.includes(r.kind) && r.at && go?.approvedAt && new Date(go.approvedAt) > new Date(r.at))

// No standing owner ok: only an incubator-only PR with a review go on its head merges (#3757).
const noOkDecision = ({ short, reviewedGo, files, ok }) =>
  (reviewedGo && isIncubatorOnly(files) ? ok(`incubator-only, review go on ${short}`) : hold('no-ok', "waits for the owner's ok"))

// #3467: a merge commit after the ok waits for a go on the current head (unless the ok came after a hold).
const mergeSinceHold = ({ go, ownerHold, short, headReview, reviewedGo }) =>
  (go.mergeSince && !reviewedGo && !okAfter(go, ownerHold)
    ? hold('head-unreviewed', `a base merge landed after the owner's ok — waits for the build review of ${short} (now: ${headReview?.kind})`)
    : null)

// #5002: the ok came after a review result (head hold, head review, or the newest commit that can void an ok).
const okAfterReview = ({ go, ownerHold, headReview }, r) => okAfter(go, ownerHold) || okAfterResult(go, headReview) || okAfterResult(go, r)

// A standing owner ok with no merge-commit hold: merges on a review go, a pocs-only PR, or an ok after the review's result.
const okDecision = (ctx) => {
  const { short, reviewedGo, files, ok } = ctx
  if (isIncubatorOnly(files)) return ok('owner ok, incubator-only')
  if (reviewedGo) return ok(`owner ok, review go on ${short}`)
  const r = ctx.countedReview ?? ctx.headReview
  if (okAfterReview(ctx, r)) return ok('owner ok after the build review')
  const kind = r?.kind || 'pending'
  return { ...hold('ok-waiting', `the owner's ok came before the build review's result on ${short} (now: ${kind})`), review: kind }
}

const mainDecision = (ctx) => {
  // #3395: the release PR needs only the owner's ok (no incubator shortcut, no build review); a new release commit voids the ok in ownerMergeGo.
  if (ctx.headRef === RELEASE_HEAD) return ctx.go?.go ? ctx.ok('owner ok, release PR') : hold('no-ok', "waits for the owner's ok")
  if (!ctx.go?.go) return noOkDecision(ctx)
  return mergeSinceHold(ctx) || okDecision(ctx)
}

const epicDecision = ({ labels, go, ownerHold, short, reviewedGo, ok }) => {
  const approved = labels.includes('build:approved')
  const afterHold = okAfter(go, ownerHold)
  if (approved && !reviewedGo && !afterHold) {
    return hold('head-unreviewed', `build:approved is for an older commit — waits for the build review of ${short}`)
  }
  if (approved) return ok('reviewed')
  if (afterHold) return ok(ownerHold.kind === 'needs-owner' ? 'owner ok after needs-owner' : 'owner ok after final hold')
  return hold('no-review', "no 'build:approved' yet")
}

export function decideReview({ baseRef, headRef, labels = [], go, ownerHold = null, headSha = '', headReview = { kind: 'pending' }, countedReview, files }) {
  const ok = (r) => ({ merge: true, code: 'merge', reason: r })
  const ctx = { headRef: String(headRef ?? ''), labels, go, ownerHold, headReview, countedReview, files, ok, reviewedGo: headReview?.kind === 'other', short: String(headSha || '').slice(0, 8) }
  return baseRef === 'main' ? mainDecision(ctx) : epicDecision(ctx)
}

export function decideLeafMerge({ baseRef, headRef, labels = [], go, ownerHold = null, headSha = '', headReview = { kind: 'pending' }, countedReview, files, red = false, firstRun = [], ciGate, mergeableState, reviewRunning = false }) {
  const blocked = preflight({ baseRef, head: String(headRef), red, ciGate, mergeableState })
  if (blocked) return blocked
  const names = firstRun.join(', ')
  if (firstRun.length && !go?.go) return hold('first-run-no-ok', `first-run check ${names} waits for the owner's ok`)
  const r = decideReview({ baseRef, headRef, labels, go, ownerHold, headSha, headReview, countedReview, files })
  const out = r.merge && firstRun.length ? { ...r, reason: `${r.reason}; first-run check ${names} ignored after owner ok`, firstRun } : r
  return applyReviewRunningHold(out, { reviewRunning, baseRef, headRef, go, files, headSha })
}

// #5634: a running build review of the head holds a merge — only a `work-*` head, never the pocs-only early ok (#5002).
export function applyReviewRunningHold(gate, { reviewRunning, baseRef, headRef, go, files, headSha = '' }) {
  if (!gate?.merge || !reviewRunning || !String(headRef).startsWith('work-')) return gate
  if (baseRef === 'main' && go?.go && isIncubatorOnly(files)) return gate
  return hold('review-running', `a build review of ${String(headSha).slice(0, 8)} is still running — waits for its result`)
}

// #3461: the v1 answer. No red/ciGate/mergeableState: a required check built on this would otherwise wait on itself.
export function decideV1({ draft, authorIsPipeline, baseRef, headRef, labels = [], go, ownerHold = null, headSha = '', headReview = { kind: 'pending' }, files, red = false, reviewRunning = false } = {}) {
  if (!isV1Base(baseRef)) return hold('not-v1-base', `base ${baseRef} is not a v1 epic branch`)
  const s = skipBeforeReads({ draft, authorIsPipeline, baseRef, headRef })
  if (s.code === 'draft') return hold('draft', 'draft sign-off PR — waits until the owner marks it ready')
  // C2 (#339): a failing check holds the answer — `red` comes from isRed() over the runs minus `Merge decision`
  if (red) return hold('red', 'has a failing check')
  if (s.code === 'not-pipeline') return { merge: true, code: 'not-pipeline', autoMerge: false, reason: 'not a pipeline PR — merged by hand' }
  if (s.skip) return hold(s.code, `skipped: ${s.code}`)
  const r = decideReview({ baseRef, headRef, labels, go, ownerHold, headSha, headReview })
  if (r.code === 'no-review' && ownerHold?.at) return hold('owner-held', `held for the owner after the build review (${ownerHold.kind})`)
  if (r.merge && !Array.isArray(files)) return { ...hold('need-files', 'needs the PR file list for the shared-code hold'), needFiles: true }
  return applyReviewRunningHold(applySharedCodeHold(r, { baseRef, labels, files, go }), { reviewRunning, baseRef, headRef, go, files, headSha })
}

// #3491: the pre-read skips of automerge-epic-subpr.yml L248-254, in the same order.
export function skipBeforeReads({ draft, authorIsPipeline, baseRef, headRef }) {
  const base = String(baseRef), head = String(headRef)
  if (draft) return { skip: true, code: 'draft' }
  const epicToMain = base === 'main' && head.startsWith('epic/')
  const leafToMain = (base === 'main' && head.startsWith('work-')) || releaseToMain(base, head)
  if (!base.startsWith('epic/') && !epicToMain && !leafToMain) return { skip: true, code: 'not-epic-base' }
  if (authorIsPipeline !== true) return { skip: true, code: 'not-pipeline' }
  return { skip: false }
}

// #3491: the shared-code hold. It only ever turns a `merge` into a hold. Since #5000 packages/ and
// .github/workflows/ both release on `build:approved`, and an epic-base merge needs that label or the owner's
// `ok`, so this no longer fires in practice — kept as the v1 path's backstop (it announces nothing).
export function applySharedCodeHold(gate, { baseRef, labels = [], files = [], go }) {
  if (!gate?.merge) return gate
  const s = decideSharedCodeHold({ baseRef, labels, files })
  if (s.action === 'hold' && !go?.go) return { ...hold('shared-code', s.reason), held: s.held, hasPkgs: s.hasPkgs, hasWf: s.hasWf }
  return gate
}

// #4164: true when the PR would merge WITH an owner `ok` but not with the current `go` — i.e. it waits for
// the owner. Review + shared-code hold only (no CI facts, never decideLeafMerge): callers pass the labels
// the PR will carry after the review (incl. `build:approved`) and headReview {kind:'other'} for a reviewed go.
export function needsOwnerOk({ baseRef, headRef, labels = [], files = [], headReview = { kind: 'other' }, go }) {
  const merges = (g) => applySharedCodeHold(decideReview({ baseRef, headRef, labels, go: g, headReview, files }), { baseRef, labels, files, go: g })?.merge === true
  return merges({ go: true }) && !merges(go)
}

// #3461: the payload for the required `Merge decision` check-run. A wait is in_progress, never neutral/skipped.
export const MERGE_DECISION = 'Merge decision'

// the check's own run must never count toward `red` (it would wait on itself)
export const withoutMergeDecision = (runs = []) => runs.filter((r) => r.name !== MERGE_DECISION)

// turn auto-merge on for any pipeline answer (merge or hold); owner PRs are merged by hand
export const shouldEnableAuto = ({ answer, autoMergeOn }) => answer?.code !== 'not-pipeline' && !autoMergeOn

// The App bypasses the ruleset, so its own pulls.merge would succeed past a pending check: check it here, never rely on GitHub refusing.
export const canMergeNow = ({ answer, ciGate, red }) =>
  answer?.merge === true && answer.code !== 'not-pipeline' && ciGate === 'success' && !red

// #4038: the merge-on-approval answer for one candidate gate PR (on-comment.yml `mergegate`, via
// pr-merge-gate-io.mjs runGateMerge). The App token bypasses the ruleset, so an owner `ok` used to
// merge a PR with CI Gate red (#3942). Merge only on the same rule as canMergeNow: CI Gate success, no red.
// `red` = [{ name, conclusion }] of finished red check-runs/statuses. A skip with `checks: true` is a check hold.
export function gateMergeDecision({ pr, linkReason, ciGate, red = [], issue = '<issue>' } = {}) {
  if (!pr || pr.state !== 'open' || pr.merged) return { merge: false }
  const n = pr.number
  if (!linkReason) return { merge: false, skip: `#${n} — no link to this issue (no linked-issue relation, and no \`Closes/Fixes/Resolves/Sub-issue/Refs #${issue}\` line)` }
  const base = String(pr.base?.ref || '')
  if (!/^epic\//.test(base)) return { merge: false, skip: `#${n} — base \`${base}\` is not an \`epic/*\` branch` }
  // #6139: a draft held for the owner's look merges only on an `ok` on the PR itself (after the build review's go).
  if (isHeldForLook(pr)) return { merge: false, checks: true, look: true, skip: `#${n} — held for you to look at; it merges only on an \`ok\` on the PR itself` }
  if (red.length) return { merge: false, checks: true, skip: `#${n} — ${red.map((r) => `${r.name} is ${r.conclusion}`).join(', ')}` }
  if (ciGate === 'pending') return { merge: false, checks: true, skip: `#${n} — CI Gate is still running` }
  if (ciGate === 'missing') return { merge: false, checks: true, skip: `#${n} — CI Gate has not reported` }
  if (ciGate !== 'success') return { merge: false, checks: true, skip: `#${n} — CI Gate is ${ciGate}` }
  return { merge: true }
}

// #4038: the issue note when the owner's `ok` merged nothing because a check is red or still running.
// #6139: nothing re-runs the merge when checks turn green, so the `ok` is NOT kept; `look` = held-for-look PR numbers.
export function checksHeldNote(issue_number, skips = [], { look = [] } = {}) {
  const last = look.length
    ? `On #${look.join(', #')}, not here, once it asks for your ok: ` + okAsk('merges into the epic branch') + '.'
    : okAsk('merges once the checks are green') + '.'
  return '<!-- pipeline-note -->\n'
    + '> 🤖 **pi.dev harness** · agent pipeline (CI) · _ok on the ticket: nothing merged_\n\n'
    + '⏸️ **Nothing merged — your `ok` on this ticket is not kept.**\n\n'
    + skips.map((s) => `- ${s}`).join('\n') + '\n\n'
    + last
}

export function mergeDecisionCheck(answer) {
  if (answer?.merge === true) {
    return { name: MERGE_DECISION, status: 'completed', conclusion: 'success', output: { title: 'approved', summary: String(answer.reason || answer.code || 'approved') } }
  }
  const code = String(answer?.code || 'unknown')
  return { name: MERGE_DECISION, status: 'in_progress', output: { title: code === 'owner-held' ? 'held: waiting for your ok' : `waiting: ${code}`, summary: String(answer?.reason || code) } }
}
