#!/usr/bin/env node
/**
 * traffic-control.mjs — same-package tickets run one after another (#2786).
 *
 * THE PROBLEM. Two `delegate`d tickets for the same package are built at the same time, open
 * two PRs touching the same files and collide at merge. Different packages are fine.
 *
 * THE RULE. Before a worker starts, look at the ticket's scope labels (`pkg:*`, `app:*`,
 * `poc:*`). If another open pipeline ticket with a shared scope label is already being worked
 * (`status:in-progress`, or an open `work-<n>` PR), the new ticket waits — except a held PR
 * (draft, its ticket `status:blocked`, or `build:approved` with a build-review `go` on its current
 * head, #4730), which waits on the owner and does not block unless this ticket says `Blocked-by: #n`
 * on it (#3583). The decision
 * is `decideTraffic` — pure, no I/O — so the shipped guard IS the tested function. The
 * workflow steps only gather facts (`gatherTrafficFacts`) and apply the verdict.
 *
 * THE CAP (#3403). Every work-issue-pidev run (plan or build; revisions exempt) first checks the run
 * cap `vars.MAX_WORKERS`: when that many pipeline runs are already going, the ticket waits. A plan
 * can't collide, so it skips the same-package wait (#3214) and only the cap applies. An `urgent`
 * label skips both the cap and the same-package wait. Unset/invalid MAX_WORKERS = no cap.
 *
 * RELEASE. `work-issue-pidev.yml` parks a ticket with `status:blocked` + `traffic:waiting` (the walk
 * lists only those, so held tickets traffic did not park are never read) and `WAIT_MARKER` in its
 * comment (the ownership/dedup check, #3311).
 * `release-waiting.yml` runs `releaseWaiting`, one walk at a time (#3086). It runs when a `work-*` PR
 * closes, when an issue closes or loses a label in `RELEASE_ON_UNLABEL`, when a parked ticket is
 * edited, when a PR becomes held or is reviewed `go` (build-review / work-issue-pidev, #3583, #4730),
 * and when any pipeline
 * run ends while a ticket is waiting (#3403). A walk releases at most `MAX_WORKERS − running`
 * tickets, `urgent` first, then the oldest wait. The walk re-checks each waiting ticket and, if clear,
 * removes `status:blocked` and does REMOVE-then-ADD of `work-this` — adding a label the issue
 * already carries fires no event (#1750). A ticket it leaves parked gets its wait note rewritten in
 * place when the reason changed, and the walk logs one line per parked ticket saying why (#4782).
 * One walk lists the open PRs once and reads each scope label's open tickets once, shared by every
 * parked ticket it checks (`makeFactsLoader`, #4856).
 */

import { routeIssue } from './lib/plan-route.mjs'
import { handoffGuard } from './handoff-exec.mjs'
import { parseBlockers } from './wave-gate.mjs'
import { reviewState } from './lib/build-review-state.mjs'
import { PIPELINE_BOTS } from './lib/epic-conflict-resolver.mjs'

export const WAIT_MARKER = '<!-- traffic-wait -->'
export const WAITING_LABEL = 'traffic:waiting'
export const SCOPE_PREFIXES = ['pkg:', 'app:', 'poc:']

const names = (labels) => (labels || []).map((l) => (typeof l === 'string' ? l : l.name))

/** The scope labels (`pkg:*`, `app:*`, `poc:*`) of a label list. */
export function scopeLabels(labels) {
  return names(labels).filter((n) => SCOPE_PREFIXES.some((p) => n.startsWith(p)))
}

export const PIPELINE_LABELS = ['delegate', 'delegate-pi', 'work-this']

/**
 * Labels whose removal can free a waiting ticket (#3086): the hold/wait labels plus every non-scope
 * label `isBlocker` / `gatherTrafficFacts` reads. Any scope label (`SCOPE_PREFIXES`) also counts.
 * on-issue-close.yml's `release-traffic` `if:` holds a copy (an `if:` cannot import JS);
 * scripts/release-waiting-wiring.test.mjs fails if the two drift apart.
 */
export const RELEASE_ON_UNLABEL = ['status:blocked', WAITING_LABEL, 'status:in-progress', ...PIPELINE_LABELS, 'plan:approved']

/** Does removing this label start a release walk? (#3086) */
export function releasesOnUnlabel(name) {
  const n = String(name || '')
  return RELEASE_ON_UNLABEL.includes(n) || SCOPE_PREFIXES.some((p) => n.startsWith(p))
}

/**
 * Does this ticket count as open pipeline work? Never an epic; otherwise an open `work-<n>` PR,
 * or `status:in-progress` AND pipeline-owned (a hand-held in-progress ticket has no PR coming).
 */
function isBlocker(o, mineBlockedBy = []) {
  const n = names(o.labels)
  if (n.includes('epic')) return false
  // #3583: a held PR (draft, ticket status:blocked, or approved + reviewed go on its head, #4730)
  // waits on the owner, not on a build —
  // it does not block, unless this ticket declares `Blocked-by: #n` on it.
  if (o.openPr && o.held && !mineBlockedBy.includes(o.number)) return false
  if (o.openPr) return true
  // #3214: a ticket still in plan mode (no approved plan, no PR) changes no code — never a blocker.
  if (o.planning) return false
  return n.includes('status:in-progress') && n.some((l) => PIPELINE_LABELS.includes(l))
}

/**
 * Issue numbers named on `Unblocks: #n[, #m]` lines (line start, case-insensitive). A ticket that
 * declares it unblocks #n may run while #n is open — #n is waiting on it (#3280).
 */
export function parseUnblocks(body) {
  const out = new Set()
  const re = /^\s*Unblocks:\s*(#\d+(?:[\s,]+#\d+)*)/gim
  for (const m of String(body || '').matchAll(re)) {
    for (const n of m[1].matchAll(/#(\d+)/g)) out.add(Number(n[1]))
  }
  return [...out]
}

/** `MAX_WORKERS` as a whole number > 0, else null (no cap). */
export function parseMax(raw) {
  const s = String(raw ?? '').trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return n > 0 ? n : null
}

/**
 * Running work-issue-pidev runs, leaving out the run this code is part of (the end-of-run walk is a
 * job of that run, #3403). One API call. Counted from the listed runs (`status === 'in_progress'`),
 * not `total_count`, which lags the list (#4595); a full page of 100 logs a warning. On error: null
 * (no cap this time) plus a warning.
 */
export async function countInFlight({ github, context, core }) {
  try {
    const { owner, repo } = context.repo
    const { data } = await github.request('GET /repos/{owner}/{repo}/actions/workflows/work-issue-pidev.yml/runs',
      { owner, repo, status: 'in_progress', per_page: 100 })
    const runs = data.workflow_runs || []
    if (runs.length >= 100) core?.warning?.(`run cap: a full page of ${runs.length} running pipeline runs — the count may be short`)
    return runs.filter((r) => r.status === 'in_progress' && r.id !== context.runId).length
  } catch (e) {
    core?.warning?.(`run cap: could not count running pipeline runs (${e.message}) — no cap this time`)
    return null
  }
}

/**
 * Decide whether a ticket must wait.
 *
 * @param {object}   o
 * @param {number}   o.issue           the ticket about to start
 * @param {string[]|object[]} o.labels the ticket's labels
 * @param {string}   [o.body]          the ticket body (`Unblocks: #n` lines let it pass #n)
 * @param {Array<{number:number,labels:any[],openPr?:boolean,held?:boolean,planning?:boolean}>} o.others
 *        open pipeline tickets (issues, not PRs). `openPr` = an open `work-<number>` PR exists.
 *        `held` = that PR is a draft, its ticket is `status:blocked`, or it carries `build:approved`
 *        and a build-review `go` on its current head (#3583, #4730).
 * @param {number|null} [o.inFlight]   running pipeline runs (#3403); null = unknown, no cap
 * @param {number|null} [o.max]        the run cap (MAX_WORKERS); null = no cap
 * @param {boolean}  [o.urgent]        skips the cap and the same-scope wait (default: `urgent` label)
 * @param {string}   [o.mode]          'plan' = only the cap applies (#3214)
 * @returns {{action:'proceed'|'wait', waitingFor:number[], reason:string, cap?:boolean}}
 */
export function decideTraffic({ issue, labels, body, others, inFlight = null, max = null, urgent, mode }) {
  const isUrgent = urgent ?? names(labels).includes('urgent')
  if (!isUrgent && max != null && inFlight != null && inFlight >= max) {
    return { action: 'wait', waitingFor: [], cap: true, reason: `${inFlight} pipeline runs already going (cap ${max})` }
  }
  if (isUrgent) return { action: 'proceed', waitingFor: [], reason: 'urgent — skips the run cap and the same-area wait' }
  if (mode === 'plan') return { action: 'proceed', waitingFor: [], reason: 'plan run — only the run cap applies (#3214)' }
  const mine = scopeLabels(labels)
  if (!mine.length) return { action: 'proceed', waitingFor: [], reason: 'ticket has no pkg:/app:/poc: label' }
  const unblocks = parseUnblocks(body)
  const mineBlockedBy = parseBlockers(body)
  const all = (others || [])
    .filter((o) => o.number !== issue)
    .filter((o) => isBlocker(o, mineBlockedBy))
    .filter((o) => scopeLabels(o.labels).some((l) => mine.includes(l)))
    .map((o) => o.number)
    .sort((a, b) => a - b)
  const blockers = all.filter((n) => !unblocks.includes(n))
  const unblocking = all.filter((n) => unblocks.includes(n))
  const extra = unblocking.length ? { unblocking } : {}
  if (!blockers.length) {
    return {
      action: 'proceed', waitingFor: [], ...extra,
      reason: unblocking.length
        ? `proceeding before ${unblocking.map((n) => `#${n}`).join(', ')} — this ticket unblocks it`
        : 'no open pipeline work on the same scope',
    }
  }
  return {
    action: 'wait',
    waitingFor: blockers,
    ...extra,
    reason: `waiting for ${blockers.map((n) => `#${n}`).join(', ')} (same ${mine.join(', ')})`,
  }
}

/**
 * (#4730) A `build:approved` PR whose CURRENT head got a build-review `go` waits only on the owner's
 * `ok`. The label alone is not proof (it can be stale after a push), so the head is checked against
 * the reviewer bot's comments — the same rule the merge gate uses. No label = no extra read.
 */
async function reviewedGo({ github, owner, repo, pr }) {
  if (!(pr.labels || []).some((l) => (l?.name ?? l) === 'build:approved')) return false
  const comments = await github.paginate(github.rest.issues.listComments,
    { owner, repo, issue_number: pr.number, per_page: 100 })
  return reviewState({ comments, headSha: pr.head?.sha, bots: PIPELINE_BOTS }).kind === 'other'
}

/** Held = an open work PR that is a draft, whose ticket is `status:blocked`, or reviewed `go` (#3583, #4730). */
async function isHeld({ github, owner, repo, prs, lbls }) {
  if (!prs.length) return false
  if (prs.some((p) => p.draft) || lbls.includes('status:blocked')) return true
  for (const p of prs) if (await reviewedGo({ github, owner, repo, pr: p })) return true
  return false
}

/**
 * (#4856) Shared, memoised GitHub lookups for one walk (or one `gatherTrafficFacts` call). Each
 * lookup calls GitHub only on first use and is stored as a Promise, so two lookups running at once
 * share one call.
 *
 * Why sharing within one walk is safe: a released ticket only changes its own labels and comment,
 * and `claimed` skips every later ticket that shares any of its scope labels before its facts are
 * read — so no later decision in the same walk reads stale facts about a ticket this walk changed.
 * Changes made by other runs during the walk (a work PR opening) could already land between reading
 * and acting before this change; the window is now at most one (shorter) walk, and an event that
 * frees a ticket starts another walk anyway (`release-waiting` keeps one pending run). A new walk
 * always starts with a new loader.
 */
export function makeFactsLoader({ github, context }) {
  const { owner, repo } = context.repo
  let openPrs = null
  const scopes = new Map()
  const helds = new Map()
  const memo = (map, key, fn) => {
    if (!map.has(key)) map.set(key, fn())
    return map.get(key)
  }
  return {
    /** Open PRs on `<owner>:work-<n>` — the same set the old `pulls.list({ head })` filter returned. */
    async prsFor(n) {
      openPrs ??= github.paginate(github.rest.pulls.list, { owner, repo, state: 'open', per_page: 100 })
      // head.label, never head.repo: head.repo is null for a PR from a deleted fork.
      return (await openPrs).filter((pr) => pr?.head?.label === `${owner}:work-${n}`)
    },
    scopeItems: (label) => memo(scopes, label, () => github.paginate(github.rest.issues.listForRepo,
      { owner, repo, state: 'open', labels: label, per_page: 100 })),
    held: (n, prs, lbls) => memo(helds, n, () => isHeld({ github, owner, repo, prs, lbls })),
  }
}

/** Open issues sharing a scope label with `labels`, with whether each has an open work PR. */
export async function gatherTrafficFacts({ github, context, issueNumber, labels, loader = makeFactsLoader({ github, context }) }) {
  const seen = new Map()
  for (const label of scopeLabels(labels)) {
    const items = await loader.scopeItems(label)
    for (const it of items) if (!it.pull_request && it.number !== issueNumber) seen.set(it.number, it)
  }
  const others = []
  for (const it of seen.values()) {
    const prs = await loader.prsFor(it.number)
    const lbls = names(it.labels)
    const openPr = prs.length > 0
    const held = await loader.held(it.number, prs, lbls)
    let planning = false
    try {
      planning = !openPr && !lbls.includes('plan:approved')
        && routeIssue({ labels: lbls, text: `${it.title || ''}\n${it.body || ''}` }).mode === 'plan'
    } catch { /* unreadable routing config: treat as a builder (safe side) */ }
    others.push({ number: it.number, labels: lbls, openPr, held, planning })
  }
  return others
}

/** The wait note text for a wait verdict — what `applyWait` posts and the walk rewrites to (#4782). */
export function waitNoteBody(verdict) {
  return `<!-- pipeline-note -->\n⏸️ **${verdict.reason}.**\n\n${verdict.cap
    ? 'Too many pipeline runs are going at once. This one starts by itself when one of them finishes.'
    : 'Another ticket on the same package is still being built. This one starts by itself when that work lands.'}\n\n`
    + `> 🤖 **pi.dev harness** · agent pipeline (CI) · _traffic control (#2786)_\n\n${WAIT_MARKER}`
}

/** Park the ticket: `status:blocked`, `work-this` off (so it can be re-added), one comment. */
export async function applyWait({ github, context, issueNumber, verdict }) {
  const { owner, repo } = context.repo
  await github.rest.issues.addLabels({ owner, repo, issue_number: issueNumber, labels: ['status:blocked', WAITING_LABEL] })
  try {
    await github.rest.issues.removeLabel({ owner, repo, issue_number: issueNumber, name: 'work-this' })
  } catch { /* already gone (workflow_dispatch) */ }
  // waitNoteBody opens with the `<!-- pipeline-note -->` marker (#3251).
  await github.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body: waitNoteBody(verdict) })
}

/**
 * (#3311) The wait comment of a hold traffic control still owns, else null: no one blocked the
 * ticket after the wait comment (applyWait labels first, then comments), and no open work PR
 * (that is a revision, not a fresh run).
 */
async function ownedWaitComment({ github, context, issue, comments, loader }) {
  const { owner, repo } = context.repo
  const waitC = comments.filter((c) => String(c.body || '').includes(WAIT_MARKER)).at(-1)
  if (!waitC) return null
  const events = await github.paginate(github.rest.issues.listEvents,
    { owner, repo, issue_number: issue, per_page: 100 })
  const lastBlock = events.filter((e) => e.event === 'labeled' && e.label?.name === 'status:blocked')
    .map((e) => Date.parse(e.created_at)).filter((t) => !Number.isNaN(t)).sort((a, b) => b - a)[0]
  if (lastBlock !== undefined && lastBlock > Date.parse(waitC.created_at)) return null
  return (await loader.prsFor(issue)).length ? null : waitC
}

async function markReleased({ github, context, waitC }) {
  const { owner, repo } = context.repo
  try {
    await github.rest.issues.updateComment({ owner, repo, comment_id: waitC.id,
      body: String(waitC.body).replaceAll(WAIT_MARKER, '<!-- traffic-released -->') })
  } catch { /* cannot edit: the event guard still protects a later pass */ }
}

/** Remove a label; false when it was already gone (404), any other error rethrows. */
async function removeLabelIfPresent(github, params) {
  try {
    await github.rest.issues.removeLabel(params)
    return true
  } catch (e) {
    if (e?.status === 404) return false
    throw e
  }
}

/**
 * Release one waiting ticket if its wait comment is ours and traffic is clear. Returns
 * `{ released: true, scopes }`, `{ released: false, peer: true, scopes }` (a peer run took it) or
 * `{ released: false, verdict }` (still waits; the verdict says why, #4782).
 */
async function releaseOne({ github, context, it, waitC, loader }) {
  const { owner, repo } = context.repo
  const labels = names(it.labels)
  // #3214: a ticket that will restart as a plan is not held by the same-package rule.
  let mode = 'build'
  try {
    if (!labels.includes('plan:approved')
      && routeIssue({ labels, text: `${it.title || ''}\n${it.body || ''}` }).mode === 'plan') mode = 'plan'
  } catch { /* unreadable routing config: treat as a build (safe side) */ }
  const others = mode === 'plan' ? [] : await gatherTrafficFacts({ github, context, issueNumber: it.number, labels, loader })
  const verdict = decideTraffic({ issue: it.number, labels, body: it.body, others, mode })
  if (verdict.action !== 'proceed') return { released: false, verdict }
  const ref = { owner, repo, issue_number: it.number }
  // 404 = a peer release run already took this ticket (#3323): skip it, don't release twice.
  // status:blocked remover (#3086): queue (traffic wait)
  if (!(await removeLabelIfPresent(github, { ...ref, name: 'status:blocked' }))) return { released: false, peer: true, scopes: scopeLabels(labels) }
  await removeLabelIfPresent(github, { ...ref, name: WAITING_LABEL })
  await removeLabelIfPresent(github, { ...ref, name: 'work-this' })
  // A limit / 5xx on the start label is saved and replayed hourly (#3306), not lost.
  await handoffGuard({ kind: 'label', issue: it.number, label: 'work-this' },
    () => github.rest.issues.addLabels({ ...ref, labels: ['work-this'] }))
  await markReleased({ github, context, waitC })
  return { released: true, scopes: scopeLabels(labels) }
}

/** How many tickets one walk may start: `MAX_WORKERS − running`, Infinity when there is no cap (#3403). */
async function releaseBudget({ github, context, core, env }) {
  const max = parseMax(env?.MAX_WORKERS)
  if (max == null) return { budget: Infinity, inFlight: null, max }
  const inFlight = await countInFlight({ github, context, core })
  return { budget: inFlight == null ? Infinity : Math.max(0, max - inFlight), inFlight, max }
}

/**
 * (#4782) Log why a parked ticket still waits and rewrite its wait note in place when the reason
 * changed (an edit keeps `created_at`, so `ownedWaitComment` still works). Never throws.
 */
async function rewriteWaitNote({ github, context, core, n, it, waitC, verdict }) {
  const { owner, repo } = context.repo
  core?.info(verdict.waitingFor?.length
    ? `#${n} waits for ${verdict.waitingFor.map((x) => `#${x}`).join(', ')} (same ${scopeLabels(it.labels).join(', ')})`
    : `#${n} waits: ${verdict.reason}`)
  const body = waitNoteBody(verdict)
  if (body === waitC.body) return
  try {
    await github.rest.issues.updateComment({ owner, repo, comment_id: waitC.id, body })
  } catch (e) {
    core?.warning(`#${n}: could not update wait note (${e?.status ?? e?.message})`)
  }
}

const waitTime = (x) => (Number.isNaN(x.at) ? Infinity : x.at)
const byTurn = (a, b) => (b.urgent - a.urgent) || (waitTime(a) - waitTime(b)) || (a.it.number - b.it.number)

/** Parked tickets whose wait comment traffic control still owns, in release order: urgent, then oldest wait. */
async function waitQueue({ github, context, loader }) {
  const { owner, repo } = context.repo
  const waiting = await github.paginate(github.rest.issues.listForRepo,
    { owner, repo, state: 'open', labels: `status:blocked,${WAITING_LABEL}`, per_page: 100 })
  const queue = []
  for (const it of waiting.filter((w) => !w.pull_request)) {
    const comments = await github.paginate(github.rest.issues.listComments,
      { owner, repo, issue_number: it.number, per_page: 100 })
    const waitC = await ownedWaitComment({ github, context, issue: it.number, comments, loader })
    if (waitC) queue.push({ it, waitC, urgent: names(it.labels).includes('urgent'), at: Date.parse(waitC.created_at) })
  }
  return queue.sort(byTurn)
}

/**
 * Re-check every waiting ticket; start the ones that are clear. Returns released numbers.
 * (#3403) At most `MAX_WORKERS − running` per walk; `urgent` first, then the oldest wait comment.
 */
export async function releaseWaiting({ github, context, core, env = process.env }) {
  const { budget, inFlight, max } = await releaseBudget({ github, context, core, env })
  if (budget === 0) {
    core?.info(`run cap: ${inFlight} of ${max} running — parked tickets not checked`)
    return []
  }
  const loader = makeFactsLoader({ github, context }) // one per walk, never reused (#4856)
  const queue = await waitQueue({ github, context, loader })
  const released = []
  const claimed = new Set() // scopes already released this pass: one ticket per scope
  for (let i = 0; i < queue.length; i++) {
    if (released.length >= budget) {
      core?.info(`run cap reached — ${queue.length - i} parked tickets not checked`)
      break
    }
    await walkOne({ github, context, core, ...queue[i], released, claimed, loader })
  }
  return released
}

/** (#4782) One parked ticket in the walk: skip (scope taken), release, or leave parked with its note up to date. */
async function walkOne({ github, context, core, it, waitC, released, claimed, loader }) {
  const n = it.number
  if (scopeLabels(it.labels).some((l) => claimed.has(l))) {
    core?.info(`#${n}: skipped, same scope released this walk`)
    return
  }
  const res = await releaseOne({ github, context, it, waitC, loader })
  if (res.verdict) {
    await rewriteWaitNote({ github, context, core, n, it, waitC, verdict: res.verdict })
    return
  }
  if (res.released) released.push(n)
  for (const l of res.scopes) claimed.add(l)
}
