#!/usr/bin/env node
// inspect.mjs — print a ticket's or PR's live state in one call (#5330, step 4 of #5171).
//
//   node scripts/inspect.mjs <n>        (<n> = an issue or a PR number)
//
// Read-only and REST only: every GitHub call is a plain `gh api repos/...` read, so it also runs
// from a chat. It never adds a label, writes a comment or starts a workflow.
//
// Pure core + thin CLI, like can-start.mjs: `readFacts(gh, repo, n)` is the ONLY function that
// calls `gh`; `describe(facts)` turns the facts into lines and never touches the network, so the
// tests feed it fixtures cut from real GitHub data (scripts/fixtures/inspect/).
//
// Every line reuses the function the pipeline itself uses for that fact:
//   claim        claimChain + ghFacts (claim.mjs) → describeClaim (same text as `claim.mjs who`)
//   blockers     readBlockers (can-start.mjs) → canStart({ path: 'start' })
//   build review finalReviewOf (quality-digest/gather.mjs)
//   owner ok     ownerMergeGo (lib/owner-merge-go.mjs)
//   gates        REQUIRED_GATES + liveCheckRuns/isDone; NOT requiredCheckState, which shows a red
//                gate as "pending" and cannot tell "CI still running" from "missing" (#5182).
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { claimChain, ghFacts } from './claim.mjs'
import { canStart, readBlockers } from './can-start.mjs'
import { describeClaim, ticketFromPr } from './lib/chat-claim.mjs'
import { finalReviewOf } from './quality-digest/gather.mjs'
import { ownerMergeGo } from './lib/owner-merge-go.mjs'
import { REQUIRED_GATES } from './epic-merge-decision.mjs'
import { isDone, liveCheckRuns } from './lib/required-check-state.mjs'

/** Each required gate job → the workflow that reports it (`name:` on line 1 of ci.yml / e2e.yml). */
export const GATE_WORKFLOW = { 'CI Gate': 'CI', 'E2E Gate': 'E2E' }

/** Build-review state → plain words. `null` (not a work-N head) is "not build-reviewed". */
export const REVIEW_WORDS = {
  pending: 'not reviewed yet',
  round1: 'sent back',
  final: 'rejected twice',
  'needs-owner': 'waits for you',
  failed: 'review failed to run',
  other: 'reviewed, not sent back',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (x) => String(x).padStart(2, '0')

/** `2026-12-10T05:16:30Z` → `10 Dec 05:16 UTC`. */
export function fmtUtc(iso) {
  const d = new Date(iso)
  if (!iso || Number.isNaN(d.getTime())) return 'unknown time'
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

const time = (iso) => new Date(iso || 0).getTime()
const newestBy = (list, key) => [...list].sort((a, b) => key(b) - key(a))[0]

/**
 * The state of required gate `name` on one head. PURE.
 * → 'success' | <the failing conclusion, verbatim> | 'running'
 *   | 'running, gate not reported yet (started <time>)' | 'missing'
 * "missing" only when no gate run exists AND the gate's own workflow run is finished or absent.
 */
export function gateState(name, checkRuns = [], workflowRuns = []) {
  const live = liveCheckRuns(checkRuns || [], workflowRuns || []) || []
  const mine = live.filter((r) => r.name === name)
  if (mine.length) {
    const r = newestBy(mine, (x) => time(x.started_at))
    if (!isDone(r)) return 'running'
    return r.conclusion || 'completed'
  }
  const wf = (workflowRuns || []).filter((w) => w.name === GATE_WORKFLOW[name])
  if (wf.length) {
    const w = newestBy(wf, (x) => time(x.run_started_at || x.created_at))
    if (w.status !== 'completed') return `running, gate not reported yet (started ${fmtUtc(w.created_at)})`
  }
  return 'missing'
}

const firstLine = (e) => String(e?.stderr || e?.message || e).trim().split('\n')[0]
const labelNames = (ls) => (ls || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean)
const pickIssue = (j) => ({
  number: j.number, title: j.title, state: j.state, state_reason: j.state_reason ?? null,
  closed_at: j.closed_at ?? null, labels: labelNames(j.labels), body: j.body || '',
})
const pickPr = (j) => ({
  number: j.number, title: j.title, state: j.state, merged_at: j.merged_at ?? null,
  draft: Boolean(j.draft), head: { ref: j.head?.ref, sha: j.head?.sha },
})

/** Reads that never throw: a failure lands in `errors[key]` and returns undefined. */
function reader(gh, repo, errors) {
  const attempt = (key, fn) => {
    try { return fn() } catch (e) { errors[key] = firstLine(e); return undefined }
  }
  return {
    repo,
    attempt,
    get: (key, path) => attempt(key, () => JSON.parse(gh(['api', path]))),
    pages: (key, path) => attempt(key, () => JSON.parse(gh(['api', '--paginate', '--slurp', path])).flat()),
  }
}

/** <n> is a PR: read it, then the ticket its `Closes #N` (or work-N head) names. */
function readFromPr(r, facts, first) {
  const pr = r.get('pr', `repos/${r.repo}/pulls/${facts.n}`)
  if (pr) facts.pr = pickPr(pr)
  const ticket = pr ? ticketFromPr({ body: pr.body, headRefName: pr.head?.ref }) : null
  if (!ticket || ticket === facts.n) { facts.issue = pickIssue(first); return }
  facts.ticket = ticket
  const t = r.get('issue', `repos/${r.repo}/issues/${ticket}`)
  if (t) facts.issue = pickIssue(t)
}

/** <n> is a ticket: its PR is the newest one with head `work-<n>`, if any. */
function readFromIssue(r, facts, first) {
  if (first) facts.issue = pickIssue(first)
  const owner = r.repo.split('/')[0]
  const prs = r.get('pr', `repos/${r.repo}/pulls?head=${owner}:work-${facts.n}&state=all&per_page=100`)
  if (Array.isArray(prs) && prs.length) facts.pr = pickPr(newestBy(prs, (p) => time(p.created_at)))
}

/** The PR's comments, commits and the checks + workflow runs on its head. */
function readPrChecks(r, facts) {
  const { number, head } = facts.pr
  facts.comments = r.pages('comments', `repos/${r.repo}/issues/${number}/comments?per_page=100`) || []
  facts.commits = r.pages('commits', `repos/${r.repo}/pulls/${number}/commits?per_page=100`) || []
  facts.checkRuns = r.get('checkRuns', `repos/${r.repo}/commits/${head.sha}/check-runs?per_page=100`)?.check_runs || []
  facts.workflowRuns = r.get('workflowRuns', `repos/${r.repo}/actions/runs?head_sha=${head.sha}&per_page=100`)?.workflow_runs || []
}

/**
 * Read every fact for <n>. The ONLY entry that calls `gh`, and only with `gh api` reads.
 * Each read is its own try/catch: a failure lands in `errors[<key>]` and the rest still runs.
 */
export async function readFacts(gh, repo, n) {
  const facts = {
    n, ticket: n, issue: null, claims: [], blockers: [], pr: null,
    comments: [], commits: [], checkRuns: [], workflowRuns: [], errors: {},
  }
  const r = reader(gh, String(repo), facts.errors)
  const first = r.get('issue', `repos/${r.repo}/issues/${n}`)
  if (first?.pull_request) readFromPr(r, facts, first)
  else readFromIssue(r, facts, first)
  facts.claims = r.attempt('claims', () => claimChain(ghFacts(gh), facts.ticket)) || []
  if (facts.issue) facts.blockers = r.attempt('blockers', () => readBlockers(gh, r.repo, facts.issue.body)) || []
  else facts.errors.blockers = facts.errors.issue || 'the ticket could not be read'
  if (facts.pr) readPrChecks(r, facts)
  return facts
}

const cannot = (label, msg) => `${label}: could not read: ${msg}`
const reasonText = (reason) => (reason ? ` (${String(reason).replace(/_/g, ' ')})` : '')

function issueLines(f) {
  const issue = f.issue
  if (!issue) {
    const why = f.errors.issue || 'no issue'
    return [cannot(`#${f.ticket ?? f.n}`, why), cannot('Labels', why)]
  }
  const state = issue.state === 'closed' ? `closed${reasonText(issue.state_reason)} ${fmtUtc(issue.closed_at)}` : 'open'
  const labels = issue.labels?.length ? issue.labels.join(', ') : 'none'
  return [`#${f.ticket} ${issue.title} · ${state}`, `Labels: ${labels}`]
}

const claimLine = (f) => (f.errors.claims ? cannot('Claim', f.errors.claims) : `Claim: ${describeClaim(f.ticket, f.claims || [])}`)

const blockerText = (b) => (b.state === 'closed' ? `#${b.number} closed${reasonText(b.stateReason)}` : `#${b.number} ${b.state}`)

function blockerLines(f) {
  if (f.errors.blockers) return [cannot('Blockers', f.errors.blockers), cannot('Start', f.errors.blockers)]
  const bs = f.blockers || []
  const d = canStart({ labels: f.issue?.labels || [], blockers: bs, path: 'start' })
  return [`Blockers: ${bs.length ? bs.map(blockerText).join(', ') : 'none'}`, `Start: ${d.action} (${d.reason})`]
}

function prHeadLine(pr) {
  const state = pr.merged_at ? `merged ${fmtUtc(pr.merged_at)}` : pr.state
  return `PR #${pr.number} · ${state}${pr.draft ? ' · draft' : ''} · head ${String(pr.head?.sha || '').slice(0, 7)}`
}

function reviewLine(f) {
  if (f.errors.comments) return cannot('Build review', f.errors.comments)
  const kind = finalReviewOf(f.pr, f.comments || [])
  return `Build review: ${kind === null ? 'not build-reviewed' : (REVIEW_WORDS[kind] || kind)}`
}

function okLine(f, owner) {
  const err = f.errors.comments || f.errors.commits
  if (err) return cannot('Owner ok', err)
  const go = ownerMergeGo({ comments: f.comments || [], commits: f.commits || [], owner })
  return go.go ? `Owner ok: yes ${fmtUtc(go.approvedAt)}` : `Owner ok: no — ${go.reason}`
}

function gateLines(f) {
  const err = f.errors.checkRuns || f.errors.workflowRuns
  return REQUIRED_GATES.map((gate) => (err ? cannot(gate, err) : `${gate}: ${gateState(gate, f.checkRuns, f.workflowRuns)}`))
}

function prLines(f, owner) {
  if (!f.pr) return [f.errors.pr ? cannot('PR', f.errors.pr) : `PR: none (no work-${f.ticket} branch)`]
  return [prHeadLine(f.pr), reviewLine(f), okLine(f, owner), ...gateLines(f)]
}

/** The facts as plain lines, in the ticket's order. PURE: never calls `gh`. */
export function describe(facts, { owner = 'pmcp' } = {}) {
  const f = { ...facts, errors: facts?.errors || {} }
  return [...issueLines(f), claimLine(f), ...blockerLines(f), ...prLines(f, owner)]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2]
  if (!/^\d+$/.test(String(arg || ''))) {
    console.error('usage: inspect.mjs <issue-or-pr-number>')
    process.exit(2)
  }
  const repo = process.env.GITHUB_REPOSITORY || 'FriendlyInternet/nuxt-crouton'
  const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  const facts = await readFacts(gh, repo, Number(arg))
  for (const line of describe(facts)) console.log(line)
  process.exit(0)
}
