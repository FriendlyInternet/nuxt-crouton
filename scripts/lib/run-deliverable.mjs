import { classifyComment } from './run-outcome.mjs'

// One definition of "this pipeline run produced something" (#3219).
// Used by the artifact gate in .github/workflows/work-issue-pidev.yml. First match wins;
// `via` names the signal so the comment can say what was found.
export function decideDeliverable({
  linkedPR = false,
  workBranchPushed = false,
  signoffHeld = false,
  alreadyClosed = false,
  createdSubIssues = false,
  answeredThisRun = false,
  childDeliverable = '',
} = {}) {
  if (linkedPR) return { ok: true, via: 'linked-pr' }
  // A commit pushed to work-<N> this run is a deliverable even when the PR already existed
  // (a cross-reference older than t0 is deliberately ignored — #1019).
  if (workBranchPushed) return { ok: true, via: 'work-branch' }
  if (signoffHeld) return { ok: true, via: 'signoff-held' }
  if (alreadyClosed) return { ok: true, via: 'already-closed' }
  if (createdSubIssues) return { ok: true, via: 'sub-issues' }
  // #5123: the worker posted its answer on the issue (an investigation ticket asks no code).
  if (answeredThisRun) return { ok: true, via: 'answer' }
  if (childDeliverable) return { ok: true, via: 'child' }
  return { ok: false, via: null }
}

// #5123: did the worker itself post a comment CREATED this run? Workflow notes (pipeline-note,
// github-actions[bot]), the flow checklist (edited, not created, this run), plans and work-run
// breadcrumbs do not count, nor the doc-mentions report every editing build posts (it is not an
// answer). `comments` may include older ones edited since t0 — hence created_at.
const WORKER_LOGIN = 'nuxt-harness[bot]'
const NOT_AN_ANSWER = ['<!-- flow-checklist:', '<!-- work-run:', '<!-- pipeline-plan:', '<!-- doc-mentions -->']
export function answeredThisRun(comments = [], sinceMs = 0) {
  return (comments || []).some((c) => {
    const t = Date.parse(c?.created_at)
    if (!Number.isFinite(t) || t < sinceMs) return false
    if (c?.user?.login !== WORKER_LOGIN) return false
    if (classifyComment(c) !== 'comment') return false
    const body = c.body || ''
    return !NOT_AN_ANSWER.some((m) => body.includes(m))
  })
}

// #5123: another worker run of the SAME issue and mode (identical run name, e.g. `#5042 · plan`)
// that was still running when this run was created (a queued duplicate), or that succeeded within
// `windowMs` before this run's t0. Exact title + success-only keep a plan run from hiding its own
// build, and a failed run from hiding its re-dispatch. Returns the run or null.
export function otherWorkerRun(runs = [], { title, runId, createdAtMs, sinceMs, windowMs = 30 * 60000 } = {}) {
  for (const r of runs || []) {
    if (!r || r.id === runId || r.display_title !== title) continue
    const created = Date.parse(r.created_at)
    if (!Number.isFinite(created) || created > createdAtMs) continue
    const updated = Date.parse(r.updated_at)
    const overlapping = r.status !== 'completed' || (Number.isFinite(updated) && updated >= createdAtMs)
    const recentSuccess = r.status === 'completed' && r.conclusion === 'success'
      && Number.isFinite(updated) && updated >= sinceMs - windowMs && updated <= sinceMs
    if (overlapping || recentSuccess) return r
  }
  return null
}

// Did a commit land on work-<N> during THIS run, with the finish step not failed? (#3219)
// `committedAt` is the head commit's time in ms (null = no such branch).
export function pushedThisRun({ committedAt = null, sinceMs = 0, finishOutcome = '' } = {}) {
  if (committedAt == null || !Number.isFinite(committedAt)) return false
  return committedAt >= sinceMs && finishOutcome !== 'failure'
}
