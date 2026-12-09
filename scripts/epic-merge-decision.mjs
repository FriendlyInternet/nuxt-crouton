#!/usr/bin/env node
// epic-merge-decision.mjs — should the owner's `lgtm` on an epic PR into main merge it? (#2819)
//
// Pure decision; approve-epic-pr.yml only does the calls. The rule: an approval from the
// owner on an open, non-draft `epic/*` → `main` PR merges it iff BOTH aggregate gates
// reported success. Never merge over a red OR a missing gate — a gate that has not
// reported is "wait", not "pass" (the #1698 presence rule).

import { isApproval } from './approval.mjs'
import { isDone, RED_CONCLUSIONS, liveCheckRuns, needsLiveFilter } from './lib/required-check-state.mjs'
import { withoutMergeDecision } from './lib/pr-merge-gate.mjs'

export const REQUIRED_GATES = ['CI Gate', 'E2E Gate']
const OWNER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER'])

/** @param {{status:string, conclusion:string|null, name:string, completed_at?:string|null, started_at?:string|null}[]} runs */
function gateState(runs, name) {
  const mine = runs.filter(r => r.name === name)
  if (!mine.length) return 'missing'
  // Latest run wins (a re-run supersedes the earlier attempt).
  mine.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')))
  const r = mine[0]
  if (!isDone(r)) return 'pending'
  return r.conclusion === 'success' ? 'success' : 'failure'
}

const latestFirst = (a, b) => String(b.started_at || '').localeCompare(String(a.started_at || ''))

/**
 * #4946 — the red check runs that are NOT one of the two gates (latest run per name wins).
 * Running, success, neutral and skipped runs are not red. Returns the run objects.
 */
export function redChecksOutsideGates(checkRuns = []) {
  const latest = new Map()
  for (const r of [...withoutMergeDecision(checkRuns)].sort(latestFirst)) {
    if (REQUIRED_GATES.includes(r.name) || latest.has(r.name)) continue
    latest.set(r.name, r)
  }
  return [...latest.values()].filter(r => isDone(r) && RED_CONCLUSIONS.includes(r.conclusion))
}

const SKIP = ['cancelled', 'stale']
const MAX_JOB_READS = 10

/** First job named `name` (done, not cancelled/stale, optional time bound) across main runs, newest first. */
async function firstMatchingJob({ github, owner, repo, workflow_id, name, created, notAfter }) {
  const { data } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id, branch: 'main', created, per_page: 30 })
  const runs = [...(data.workflow_runs || [])]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .filter(w => isDone(w) && !SKIP.includes(w.conclusion))
  for (const w of runs.slice(0, MAX_JOB_READS)) {
    const jobs = (await github.rest.actions.listJobsForWorkflowRun({ owner, repo, run_id: w.id, per_page: 100 })).data.jobs || []
    const job = jobs.find(j => j.name === name && isDone(j) && !SKIP.includes(j.conclusion)
      && (!notAfter || String(j.completed_at || '') <= notAfter))
    if (job) return job
  }
  return null
}

/**
 * #4946 — for each red non-gate check: was main's same check red when the PR's one finished
 * (`redOnMain`), and has main gone green since (`stale`)? `wfRuns` = the caller's Actions runs
 * for the PR head sha (maps a check run to its workflow). Never throws: a failed read for one
 * check gives `{ redOnMain:false, stale:false, error }`.
 * @returns {Promise<Record<string, {redOnMain:boolean, stale:boolean, error?:string}>>}
 */
export async function mainCheckRuns({ github, owner, repo, redRuns = [], wfRuns = [], asOf = new Date().toISOString() }) {
  const result = {}
  for (const run of redRuns) {
    const T = run.completed_at
    const wf = (wfRuns || []).find(w => w.check_suite_id === run.check_suite?.id)
    if (!wf || !T) { result[run.name] = { redOnMain: false, stale: false }; continue }
    try {
      const before = await firstMatchingJob({ github, owner, repo, workflow_id: wf.workflow_id, name: run.name, created: `<=${T}`, notAfter: T })
      const redOnMain = Boolean(before && ['failure', 'timed_out'].includes(before.conclusion))
      let stale = false
      if (redOnMain) {
        const after = await firstMatchingJob({ github, owner, repo, workflow_id: wf.workflow_id, name: run.name, created: `${T}..${asOf}` })
        stale = after?.conclusion === 'success'
      }
      result[run.name] = { redOnMain, stale }
    } catch (e) {
      result[run.name] = { redOnMain: false, stale: false, error: e.message }
    }
  }
  return result
}

/** #4946 — main's results for the red non-gate checks (no API call when there are none). */
export async function readMainRuns({ github, owner, repo, checkRuns, wfRuns, warn = () => {}, asOf }) {
  const reds = redChecksOutsideGates(checkRuns)
  if (!reds.length) return {}
  const mainRuns = await mainCheckRuns({ github, owner, repo, redRuns: reds, wfRuns, asOf })
  for (const [n, m] of Object.entries(mainRuns)) if (m.error) warn(`main runs for '${n}': ${m.error}`)
  return mainRuns
}

/**
 * #4946 — everything the owner-`ok` job needs for decideEpicMerge: the PR's check runs minus
 * superseded ones (liveCheckRuns, #2950), its commit statuses, and main's results. Read failures
 * are warned and read as empty, never thrown.
 */
export async function readEpicChecks({ github, owner, repo, sha, warn = () => {}, asOf }) {
  const rawRuns = await github.paginate(github.rest.checks.listForRef, { owner, repo, ref: sha, per_page: 100 })
  let wfRuns = []
  if (needsLiveFilter(rawRuns)) {
    try { wfRuns = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, head_sha: sha, per_page: 100 }) }
    catch (e) { warn(`workflow runs for ${sha.slice(0, 8)}: ${e.message}`) }
  }
  const checkRuns = liveCheckRuns(rawRuns, wfRuns)
  let statuses = []
  try { statuses = (await github.rest.repos.getCombinedStatusForRef({ owner, repo, ref: sha })).data.statuses || [] }
  catch (e) { warn(`combined status for ${sha.slice(0, 8)}: ${e.message}`) }
  const mainRuns = await readMainRuns({ github, owner, repo, checkRuns, wfRuns, warn, asOf })
  return { checkRuns, statuses, mainRuns }
}

/** `a`, `b (main fixed since)` — or `none`. */
export const reportList = xs => xs.length
  ? xs.map(x => typeof x === 'string' ? `\`${x}\`` : `\`${x.name}\`${x.stale ? ' (main fixed since)' : ''}`).join(', ')
  : 'none'
/** The #4946 report line for the merge note and the logs. */
export const reportLine = d =>
  `Would hold under the every-check rule: ${reportList(d.wouldHold)} · Red on main too (not counted): ${reportList(d.redOnMain)}`

/**
 * @param {{comment?:{body:string, author_association:string, user?:{type?:string}},
 *          pr:{state:string, draft:boolean, head:{ref:string}, base:{ref:string}},
 *          checkRuns:object[], go?:{go:boolean, reason:string},
 *          mainRuns?:Record<string,{redOnMain:boolean, stale?:boolean}>, statuses?:{context:string, state:string}[]}} input
 * @returns {{action:'ignore'|'merge'|'wait'|'red', reason:string, failing:string[], pending:string[],
 *            wouldHold:string[], redOnMain:{name:string, stale:boolean}[]}}
 */
export function decideEpicMerge({ comment, pr, checkRuns, go, mainRuns = {}, statuses = [] }) {
  // #4946 report only: which other red checks would hold under an every-check rule, and which
  // were red on main too. `action` is still decided by the two gates alone.
  const report = () => {
    const wouldHold = [], redOnMain = []
    for (const r of redChecksOutsideGates(checkRuns)) {
      const m = mainRuns?.[r.name]
      if (m?.redOnMain === true) redOnMain.push({ name: r.name, stale: Boolean(m.stale) })
      else wouldHold.push(r.name)
    }
    for (const s of statuses || []) if (['failure', 'error'].includes(s.state)) wouldHold.push(s.context)
    return { wouldHold, redOnMain }
  }
  const out = (action, reason, failing = [], pending = []) =>
    ({ action, reason, failing, pending, ...(action === 'ignore' ? { wouldHold: [], redOnMain: [] } : report()) })
  // `go` (#3105) = the ownerMergeGo() result: it already encodes who said ok and whether a later
  // commit voided it, so the single-comment checks are skipped when it is supplied.
  if (!go) {
    if (comment.user?.type === 'Bot') return out('ignore', 'comment is from a bot')
    if (!OWNER_ASSOCIATIONS.has(comment.author_association)) return out('ignore', 'not from the owner')
    if (!isApproval(comment.body)) return out('ignore', 'not an approval')
  }
  if (pr.state !== 'open') return out('ignore', 'PR is not open')
  if (pr.base.ref !== 'main') return out('ignore', 'base is not main')
  if (!/^epic\//.test(pr.head.ref)) return out('ignore', 'head is not an epic/* branch')
  if (pr.draft) return out('ignore', 'PR is a draft (approve-draft-pr releases it first)')

  const states = Object.fromEntries(REQUIRED_GATES.map(g => [g, gateState(checkRuns, g)]))
  const failing = REQUIRED_GATES.filter(g => states[g] === 'failure')
  if (failing.length) return out('red', `red gate: ${failing.join(', ')}`, failing)
  const pending = REQUIRED_GATES.filter(g => states[g] !== 'success')
  if (pending.length) return out('wait', `gate not finished: ${pending.join(', ')}`, [], pending)
  if (go && !go.go) return out('ignore', go.reason)
  return out('merge', 'owner approved and both gates are green')
}
