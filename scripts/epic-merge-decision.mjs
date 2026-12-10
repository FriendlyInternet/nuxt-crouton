#!/usr/bin/env node
// epic-merge-decision.mjs — should the owner's `lgtm` on an epic PR into main merge it? (#2819)
//
// Pure decision; approve-epic-pr.yml only does the calls. The rule: an approval from the
// owner on an open, non-draft `epic/*` → `main` PR merges it iff EVERY check is green
// (#5008): both aggregate gates reported success, and every other check run (latest per
// check suite + name) and commit status passed — except a check that was red on main too.
// Never merge over a red OR a missing gate — a gate that has not reported is "wait", not
// "pass" (the #1698 presence rule).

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
 * #5008 — the latest check run per (check suite, name) outside the two gates and the decision's
 * own check. Names repeat across workflows (#2950), so a run in one suite never hides another's.
 */
function latestOutsideGates(checkRuns = []) {
  const latest = new Map()
  for (const r of [...withoutMergeDecision(checkRuns)].sort(latestFirst)) {
    const key = `${r.check_suite?.id}:${r.name}`
    if (REQUIRED_GATES.includes(r.name) || latest.has(key)) continue
    latest.set(key, r)
  }
  return [...latest.values()]
}

/**
 * #4946 — the red check runs that are NOT one of the two gates (latest run per check suite +
 * name wins, #5008). Running, success, neutral and skipped runs are not red. Returns the run objects.
 */
export function redChecksOutsideGates(checkRuns = []) {
  return latestOutsideGates(checkRuns).filter(r => isDone(r) && RED_CONCLUSIONS.includes(r.conclusion))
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
 * check gives `{ redOnMain:false, stale:false, error }`. Same-name runs from several suites are
 * merged (#5008): `redOnMain` only if EVERY one was red on main, and any `error` is kept.
 * @returns {Promise<Record<string, {redOnMain:boolean, stale:boolean, error?:string}>>}
 */
export async function mainCheckRuns({ github, owner, repo, redRuns = [], wfRuns = [], asOf = new Date().toISOString() }) {
  const result = {}
  const put = (name, cur) => {
    const prev = result[name]
    result[name] = prev
      ? { redOnMain: prev.redOnMain && cur.redOnMain, stale: prev.stale && cur.stale,
          ...(prev.error || cur.error ? { error: prev.error || cur.error } : {}) }
      : cur
  }
  for (const run of redRuns) {
    const T = run.completed_at
    const wf = (wfRuns || []).find(w => w.check_suite_id === run.check_suite?.id)
    if (!wf || !T) { put(run.name, { redOnMain: false, stale: false }); continue }
    try {
      const before = await firstMatchingJob({ github, owner, repo, workflow_id: wf.workflow_id, name: run.name, created: `<=${T}`, notAfter: T })
      const redOnMain = Boolean(before && ['failure', 'timed_out'].includes(before.conclusion))
      let stale = false
      if (redOnMain) {
        const after = await firstMatchingJob({ github, owner, repo, workflow_id: wf.workflow_id, name: run.name, created: `${T}..${asOf}` })
        stale = after?.conclusion === 'success'
      }
      put(run.name, { redOnMain, stale })
    } catch (e) {
      put(run.name, { redOnMain: false, stale: false, error: e.message })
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
/** The report line for the merge note and the logs: the red checks not counted (#4946, #5008). */
export const reportLine = d => `Red on main too (not counted): ${reportList(d.redOnMain)}`

/**
 * #5008 — the owner-`ok` reply on a red epic PR. The fix bot only finds failed CI/E2E runs
 * (pickFailedRun), so it starts only when a gate is red; other red checks are named to fix.
 * @param {string[]} failing
 * @returns {{startFix:boolean, note:string, failedNote?:(msg:string)=>string}}
 */
export function epicRedReply(failing = []) {
  const q = xs => xs.map(f => `\`${f}\``).join(', ')
  const gates = failing.filter(f => REQUIRED_GATES.includes(f)), others = failing.filter(f => !REQUIRED_GATES.includes(f))
  if (!gates.length) return { startFix: false, note: `🔴 **${q(others)} red.** Fix it, or re-run it; this merges when green while your \`ok\` stands.` }
  const also = others.length ? ` Also red: ${q(others)}. Fix it, or re-run it.` : ''
  return { startFix: true,
    note: `🔴 **${q(gates)} red — the CI fix is running.**${also} This merges when green while your \`ok\` stands.`,
    failedNote: msg => `🔴 **${q(gates)} red, and the CI fix could not be started** (${msg}).${also} Your \`ok\` stands; fix it and it merges when green.` }
}

const PASS = ['success', 'neutral', 'skipped']
const EXCUSABLE = ['failure', 'timed_out']

/**
 * @param {{comment?:{body:string, author_association:string, user?:{type?:string}},
 *          pr:{state:string, draft:boolean, head:{ref:string}, base:{ref:string}},
 *          checkRuns:object[], go?:{go:boolean, reason:string},
 *          mainRuns?:Record<string,{redOnMain:boolean, stale?:boolean, error?:string}>, statuses?:{context:string, state:string}[]}} input
 * @returns {{action:'ignore'|'merge'|'wait'|'red', reason:string, failing:string[], pending:string[],
 *            redOnMain:{name:string, stale:boolean}[]}}
 */
export function decideEpicMerge({ comment, pr, checkRuns, go, mainRuns = {}, statuses = [] }) {
  const out = (action, reason, failing = [], pending = [], redOnMain = []) => ({ action, reason, failing, pending, redOnMain })
  const skip = ignoreReason({ comment, pr, go })
  if (skip) return out('ignore', skip)
  const { failing, pending, redOnMain } = classifyChecks({ checkRuns, mainRuns, statuses })
  if (failing.length) {
    const onlyGates = failing.every(f => REQUIRED_GATES.includes(f))
    return out('red', `${onlyGates ? 'red gate' : 'red'}: ${failing.join(', ')}`, failing, pending, redOnMain)
  }
  if (pending.length) return out('wait', `not finished: ${pending.join(', ')}`, [], pending, redOnMain)
  if (go && !go.go) return out('ignore', go.reason)
  return out('merge', 'owner approved and every check is green', [], [], redOnMain)
}

/** Why this comment/PR is not an epic → main approval at all, or '' when it is. */
function ignoreReason({ comment, pr, go }) {
  // `go` (#3105) = the ownerMergeGo() result: it already encodes who said ok and whether a later
  // commit voided it, so the single-comment checks are skipped when it is supplied.
  const rules = [
    [!go && comment.user?.type === 'Bot', 'comment is from a bot'],
    [!go && !OWNER_ASSOCIATIONS.has(comment.author_association), 'not from the owner'],
    [!go && !isApproval(comment.body), 'not an approval'],
    [pr.state !== 'open', 'PR is not open'],
    [pr.base.ref !== 'main', 'base is not main'],
    [!/^epic\//.test(pr.head.ref), 'head is not an epic/* branch'],
    [pr.draft, 'PR is a draft (approve-draft-pr releases it first)'],
  ]
  return rules.find(([hit]) => hit)?.[1] || ''
}

/** One non-gate check run → 'pass' | 'pending' | 'failing' | 'redOnMain' (#5008). */
function verdictOf(r, mainRuns) {
  if (!isDone(r)) return 'pending'
  if (PASS.includes(r.conclusion)) return 'pass'
  const m = mainRuns?.[r.name]
  // Only a failure / timed_out PR run can be excused, and only when main's read succeeded;
  // cancelled / action_required / stale / unknown, not red on main, or a failed read → red.
  return EXCUSABLE.includes(r.conclusion) && m?.redOnMain === true && !m.error ? 'redOnMain' : 'failing'
}

/** Gates first (as before), then every other check (latest per suite + name) and status (#5008). */
function classifyChecks({ checkRuns, mainRuns, statuses }) {
  const states = Object.fromEntries(REQUIRED_GATES.map(g => [g, gateState(checkRuns, g)]))
  const failing = REQUIRED_GATES.filter(g => states[g] === 'failure')
  const pending = REQUIRED_GATES.filter(g => states[g] !== 'success' && states[g] !== 'failure')
  const redOnMain = []
  for (const r of latestOutsideGates(checkRuns)) {
    const v = verdictOf(r, mainRuns)
    if (v === 'pending') pending.push(r.name)
    else if (v === 'failing') failing.push(r.name)
    else if (v === 'redOnMain') redOnMain.push({ name: r.name, stale: Boolean(mainRuns[r.name].stale) })
  }
  for (const s of statuses || []) {
    if (['failure', 'error'].includes(s.state)) failing.push(s.context)
    else if (s.state === 'pending') pending.push(s.context)
  }
  return { failing: [...new Set(failing)], pending: [...new Set(pending)], redOnMain }
}
