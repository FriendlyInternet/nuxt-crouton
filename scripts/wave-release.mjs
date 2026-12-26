// The wave scheduler's GitHub-facing half (#283, folded by #2893). Pure decisions live in
// wave-gate.mjs; this file does the reads/writes, so on-issue-close.yml, on-pr-close.yml and
// schedule-waves.yml (the CI-finished retry) share ONE release codepath.
//
// Every function takes the github-script globals: `{ github, context, core }`.
import * as gate from './wave-gate.mjs'
import { formatNote, hasYes } from './can-start.mjs'
import { handoffGuard } from './handoff-exec.mjs'
import { ownerMergeGo } from './lib/owner-merge-go.mjs'
import { parsePipelineBlock } from './pipeline-context.mjs'

/** Collapse an epic branch's CI into success | failure | pending | unknown. */
async function branchStatus({ github, context, core }, ref) {
  if (!ref) return 'unknown'
  const { owner, repo } = context.repo
  try {
    const runs = await github.paginate(github.rest.checks.listForRef, { owner, repo, ref, per_page: 100 })
    return gate.summarizeChecks(runs)
  } catch (e) {
    // Never let a status lookup stall the chain — an unreadable ref is `unknown`, which releases.
    core.warning(`check lookup failed for ${ref}: ${e.message}`)
    return 'unknown'
  }
}

/** The `epic/*` branch a closed issue's PR landed on, or null. */
async function epicBranchOf({ github, context, core }, issue_number) {
  const { owner, repo } = context.repo
  try {
    const tl = await github.paginate(github.rest.issues.listEventsForTimeline, { owner, repo, issue_number, per_page: 100 })
    const prs = [...new Set(tl
      .filter(e => e.event === 'cross-referenced' && e.source?.issue?.pull_request)
      .map(e => e.source.issue.number))]
    for (const n of prs) {
      const pr = (await github.rest.pulls.get({ owner, repo, pull_number: n })).data
      if (pr.merged_at && /^epic\//.test(pr.base.ref)) return pr.base.ref
    }
  } catch (e) { core.warning(`epic-branch lookup failed for #${issue_number}: ${e.message}`) }
  return null
}

/** Open the one-time "held: epic branch is red" comment on a dependent. */
async function postHoldOnce({ github, context }, it, ref, doneNumber) {
  const { owner, repo } = context.repo
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: it.number, per_page: 100 })
  if (comments.some(c => (c.body || '').includes(gate.HOLD_MARKER))) return
  await github.rest.issues.createComment({ owner, repo, issue_number: it.number,
    body: gate.formatHoldComment({ issueNumber: it.number, branch: ref, doneNumber }) })
}

/**
 * #5203: the one-time question on a dependent (a blocker closed as not planned; since #5805 also
 * "nobody said yes yet"). Each kind of question has its own marker, so one never hides another.
 */
export const ASK_MARKER = '<!-- can-start:blocker-not-planned -->'
async function postAskOnce({ github, context }, it, decision) {
  const { owner, repo } = context.repo
  const marker = `<!-- can-start:${decision.reason} -->`
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: it.number, per_page: 100 })
  if (comments.some(c => (c.body || '').includes(marker))) return
  await github.rest.issues.createComment({ owner, repo, issue_number: it.number, body: formatNote(decision) })
}

/**
 * #5203: state AND state_reason (a blocker closed as not planned asks first); a 404 is `missing`,
 * which never holds — an unreadable blocker must not park its dependents forever.
 */
async function readBlockerFacts({ github, context }, blockers) {
  const { owner, repo } = context.repo
  const blockerFacts = []
  for (const b of blockers) {
    try {
      const bi = await github.rest.issues.get({ owner, repo, issue_number: b })
      blockerFacts.push({ number: b, state: bi.data.state, stateReason: bi.data.state_reason ?? null })
    } catch (e) {
      if (e?.status !== 404) throw e
      blockerFacts.push({ number: b, state: 'missing' })
    }
  }
  return blockerFacts
}

/**
 * #4662: an issue that already has sub-issues was split — releasing it would re-dispatch an epic.
 * A failed lookup counts as no sub-issues (warned).
 */
async function hasSubIssuesOf({ github, context, core }, issue_number) {
  const { owner, repo } = context.repo
  try {
    const { data } = await github.request('GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues', { owner, repo, issue_number, per_page: 1 })
    return Array.isArray(data) && data.length > 0
  } catch (e) {
    core.warning(`sub-issues lookup failed for #${issue_number}: ${e.message}`)
    return false
  }
}

/**
 * Retry path only. #3879: a CI-green on one epic only re-checks that epic's tickets — never a ticket that
 * belongs to another epic (that released parked #2886 off epic/2561's green CI). → true when out of scope.
 */
async function isOtherEpic(ctx, it, blockers, branch) {
  if (!branch) return false
  const own = parsePipelineBlock(it.body).epic_branch || await epicBranchOf(ctx, blockers[blockers.length - 1])
  if (own === branch) return false
  ctx.core.info(`#${it.number}: other-epic (${own || 'no epic branch'})`)
  return true
}

/**
 * #5805: does this ticket have a yes? A saved start answers without a read. When the answer cannot
 * matter (already started, split, or a blocker still open) → false without a read. Otherwise read
 * the ticket's timeline; a failed read counts as no yes (warned), so the release asks instead.
 */
async function approvedOf({ github, context, core }, it, blockerFacts, hasSubIssues) {
  if (hasYes({ body: it.body })) return true
  if (gate.isDispatched(it.labels || []) || hasSubIssues || blockerFacts.some(b => b.state === 'open')) return false
  const { owner, repo } = context.repo
  try {
    const events = await github.paginate(github.rest.issues.listEventsForTimeline, { owner, repo, issue_number: it.number, per_page: 100 })
    return hasYes({ body: it.body, events })
  } catch (e) {
    core.warning(`#${it.number}: timeline read failed (${e.message}) — treated as no yes`)
    return false
  }
}

/** Decide one dependent and act on it: hold (red branch), ask (blocker not planned / no yes), skip, or release. */
async function releaseOne(ctx, it, blockers, { onlyBlockedBy, branch }) {
  const { github, context, core } = ctx
  const { owner, repo } = context.repo
  if (await isOtherEpic(ctx, it, blockers, branch)) return
  const blockerFacts = await readBlockerFacts(ctx, blockers)

  // Which branch does this work land on? On the retry path we already know.
  const ref = branch ?? await epicBranchOf(ctx, blockers[blockers.length - 1])
  const status = ref ? await branchStatus(ctx, ref) : 'unknown'
  const doneNumber = onlyBlockedBy ?? blockers[blockers.length - 1]

  // `body` feeds releaseLabel (#1923): a child the decomposer created records the trigger label
  // it would have been dispatched with, so a blocked LEAF goes straight to its worker.
  const hasSubIssues = await hasSubIssuesOf(ctx, it.number)
  const approved = await approvedOf(ctx, it, blockerFacts, hasSubIssues)
  const decision = gate.shouldRelease({ blockers: blockerFacts, labels: it.labels, branchStatus: status, body: it.body, hasSubIssues, approved })
  if (!decision.release) {
    core.info(`#${it.number}: ${decision.reason}`)
    if (decision.reason === 'branch-red') await postHoldOnce(ctx, it, ref, doneNumber)
    if (decision.ask) await postAskOnce(ctx, it, decision)
    return
  }

  const releaseWith = decision.label || 'delegate'
  // A limit / 5xx on the start label is saved and replayed hourly (#3306), not lost.
  await handoffGuard({ kind: 'label', issue: it.number, label: releaseWith },
    () => github.rest.issues.addLabels({ owner, repo, issue_number: it.number, labels: [releaseWith] }))
  await github.rest.issues.createComment({ owner, repo, issue_number: it.number,
    body: gate.formatReleaseComment({ doneNumber, branchStatus: status, label: releaseWith }) })
  core.info(`Released #${it.number} with ${releaseWith} (${decision.reason})`)
}

/** Open issues whose body declares `Blocked-by:`. */
async function findBlockedIssues({ github, context }) {
  const { owner, repo } = context.repo
  const q = `repo:${owner}/${repo} is:issue is:open in:body "Blocked-by:"`
  return github.paginate(github.rest.search.issuesAndPullRequests, { q, per_page: 100 })
}

/** The blockers to act on for one issue, or [] when it is out of scope for this trigger. */
function relevantBlockers(it, onlyBlockedBy) {
  const blockers = gate.parseBlockers(it.body)
  if (onlyBlockedBy && !blockers.includes(onlyBlockedBy)) return []
  return blockers
}

/**
 * Release every open dependent whose blockers are all closed — gated on its epic branch not
 * being red. Shared by the issue-closed path and the CI-green retry.
 */
export async function releaseReady(ctx, { onlyBlockedBy = null, branch = null } = {}) {
  for (const it of await findBlockedIssues(ctx)) {
    const blockers = relevantBlockers(it, onlyBlockedBy)
    if (blockers.length) await releaseOne(ctx, it, blockers, { onlyBlockedBy, branch })
  }
}

/** CI finished on a branch → re-scan, releasing anything held for a red epic branch. */
export async function retryOnCiFinished(ctx) {
  const { context, core } = ctx
  const wr = context.payload.workflow_run
  if (!/^epic\//.test(wr.head_branch || '')) {
    core.info(`CI finished on '${wr.head_branch}' (not an epic branch) — nothing to retry.`); return
  }
  if (wr.conclusion !== 'success') {
    core.info(`CI on ${wr.head_branch} concluded '${wr.conclusion}' — still not releasable.`); return
  }
  core.info(`CI green on ${wr.head_branch} — retrying held waves.`)
  await releaseReady(ctx, { branch: wr.head_branch })
}

const hasLabel = (labels, name) => (labels || []).some(l => (typeof l === 'string' ? l : l.name) === name)

/**
 * #1035: never auto-close a HELD issue (`status:blocked` = a human step is pending), unless
 * #3039 the PR carries `build:approved` (the held label is a stale no-go) or
 * #3202 the owner merged it by hand (that merge is the human step), or
 * #3368 the owner's standing `ok` on the PR drove a bot merge (`ownerGo`).
 */
export function mayCloseHeldIssue({ labels, prLabels, mergedBy, owner, ownerGo = false }) {
  if (!hasLabel(labels, 'status:blocked')) return true
  return ownerGo || hasLabel(prLabels, 'build:approved') || (!!mergedBy && mergedBy === owner)
}

/** #3368: did the owner's standing `ok` on the PR drive this merge? Unreadable => false (keep the hold). */
async function ownerOkOnPr({ github, context, core }, pr, n, ownerLogin) {
  const { owner, repo } = context.repo
  try {
    const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 })
    const commits = await github.paginate(github.rest.pulls.listCommits, { owner, repo, pull_number: pr.number, per_page: 100 })
    const { go } = ownerMergeGo({ comments, commits, owner: ownerLogin })
    if (go) core.info(`#${n}: owner ok on the PR drove the merge - releasing the hold.`)
    return go
  } catch (e) { core.warning(`#${n}: could not check owner ok (${e.message}) - keeping the hold.`); return false }
}

/**
 * A merged PR closes its `Closes #NN` issues. Sub-PRs merge into the EPIC branch, so GitHub does
 * NOT auto-close them (auto-close is default-branch only) — close them here; the resulting
 * `issues: closed` event drives the release path (one release codepath). Returns how many issues
 * it closed itself, so on-pr-close skips its own walk when it closed one (#3086). An issue that was
 * already closed (e.g. by GitHub's auto-close, which may start no workflow) does not count.
 */
export async function closeLinkedIssues(ctx) {
  const { github, context, core } = ctx
  const { owner, repo } = context.repo
  const pr = context.payload.pull_request
  if (!pr.merged) { core.info('PR closed unmerged — nothing to do.'); return 0 }

  // #1021 defence-in-depth: only act on merges into the default branch or an epic/* branch.
  const base = pr.base.ref
  const defaultBranch = context.payload.repository.default_branch
  if (base !== defaultBranch && !/^epic\//.test(base)) {
    core.info(`PR merged into '${base}' (not ${defaultBranch}/epic/*) — not a close-driving merge.`); return 0
  }

  // #1021 root fix: match `Closes #NN` the way GitHub's native auto-close does — NEVER inside
  // code (the #839 incident: a quoted example closed a real issue).
  const prose = (pr.body || '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  const closes = [...prose.matchAll(/\bCloses\s+#(\d+)/gi)].map(x => Number(x[1]))
  if (!closes.length) { core.info('Merged PR has no `Closes #NN` (in prose) — nothing to do.'); return 0 }
  let closed = 0
  for (const n of closes) {
    try {
      const gi = await github.rest.issues.get({ owner, repo, issue_number: n })
      if (gi.data.state === 'closed') continue
      const ownerLogin = process.env.OWNER_LOGIN || 'pmcp'
      const check = (ownerGo = false) => mayCloseHeldIssue({ labels: gi.data.labels, prLabels: pr.labels, mergedBy: pr.merged_by?.login, owner: ownerLogin, ownerGo })
      // #3368: a bot merge driven by the owner's `ok` on the PR is the human step too.
      const may = check() || check(await ownerOkOnPr(ctx, pr, n, ownerLogin))
      if (!may) {
        core.info(`#${n} is status:blocked (held for a human) — NOT auto-closing.`); continue
      }
      await github.rest.issues.update({ owner, repo, issue_number: n, state: 'closed', state_reason: 'completed' })
      closed++
      core.info(`Closed #${n} (its PR merged into ${base}) — release runs on the issues:closed event.`)
    } catch (e) { core.warning(`Could not close #${n}: ${e.message}`) }
  }
  return closed
}
