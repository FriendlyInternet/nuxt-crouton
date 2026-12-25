#!/usr/bin/env node
// epic-ready-pr.mjs — the GitHub I/O executor for the `epic-ready-pr` job in
// .github/workflows/on-issue-close.yml (#3619, moved verbatim out of the inline script so it is
// testable; #3452 keeps decisions out of workflow YAML). The pure decisions live in epic-ready.mjs.
// Functions take the github-script `{ github, context, core }` (same shape as wave-release.mjs).
import { parsePipelineBlock } from './pipeline-context.mjs'
import { parseEpicNumber, decideOpen, resolveEpicTarget, packagesApprovalCarry, closesNumbers, collectApprovalLines, buildEpicMainPr, workflowFilesFromCompare } from './epic-ready.mjs'
import { stepsPending, stepSummary, stepsToWrite, nextStepMarker, isHarnessBot } from './lib/epic-steps.mjs'
import { walkAncestors, chooseEpicBase } from './epic-base.mjs'

/**
 * #4828/#5741: when the pipeline line has no branch and no base, ask GitHub's parent link (the
 * same rule as the worker, #3504). An `epic=` in the line no longer stops the lookup, because
 * split children name the epic above their real parent. Returns { epic, epic_branch } or null;
 * never throws.
 */
async function epicFromParentLink({ github, core }, owner, repo, closed, block) {
  if (block.epic_branch || block.base) return null
  const labels = (closed.labels || []).map(l => (typeof l === 'string' ? l : l?.name))
  if (labels.includes('epic')) return null
  const api = async (path) => {
    try { return (await github.request('GET /' + path)).data } catch (e) {
      throw new Error(e.status ? `HTTP ${e.status} ${e.message}` : e.message)
    }
  }
  try {
    const { ancestors, readError } = await walkAncestors(closed.number, `${owner}/${repo}`, api)
    const r = chooseEpicBase({ block, ancestors, readError })
    if (r.source === 'parent') {
      core.info(`epic from parent link: #${r.epic} (${r.epic_branch})`)
      return { epic: r.epic, epic_branch: r.epic_branch }
    }
    if (readError) core.info(`parent link not used: ${r.log}`)
  } catch (e) { core.warning(`parent link lookup for #${closed.number}: ${e.message}`) }
  return null
}

/**
 * Resolve (epicNumber, epicBranch) from either the closed child's pipeline block
 * or a manual dispatch's branch input. When no block/epic is recorded, default
 * epicNumber to the closed issue's OWN number — mirrors the EPIC="${EPIC:-$ISSUE}"
 * convention every other pipeline step uses for a solo leaf dispatched directly via
 * `work-this` (#1686) rather than through a real multi-child epic. Resolution must
 * not depend on the pipeline block surviving to close-time — empirically it often
 * doesn't (#2152).
 * Returns { epicNumber, epicBranch, closedIssueNumber, blockEpicNumber } or { skip }.
 */
export async function resolveEpicAndBranch({ github, context, core }, { dispatchBranch } = {}) {
  const { owner, repo } = context.repo
  let epicNumber, epicBranch, closedIssueNumber = null, blockEpicNumber = null
  if (context.eventName === 'workflow_dispatch') {
    epicBranch = dispatchBranch
    epicNumber = parseEpicNumber(epicBranch)
    if (!epicNumber) { core.info(`could not resolve an epic number from ${epicBranch}; skip.`); return { skip: 'no epic number' } }
  } else {
    const closed = context.payload.issue
    closedIssueNumber = closed.number
    const block = parsePipelineBlock(closed.body || '')
    blockEpicNumber = block.epic
    epicNumber = block.epic ?? closed.number
    epicBranch = block.epic_branch
    const parent = await epicFromParentLink({ github, core }, owner, repo, closed, block)
    if (parent) { epicNumber = parent.epic; epicBranch = parent.epic_branch }
  }

  // Fall back to matching-refs if the block carried no branch (older children, or a
  // solo leaf whose block never persisted).
  if (!epicBranch) {
    try {
      const refs = await github.paginate('GET /repos/{owner}/{repo}/git/matching-refs/heads/{prefix}',
        { owner, repo, prefix: `epic/${epicNumber}-` })
      epicBranch = refs[0] ? refs[0].ref.replace('refs/heads/', '') : null
    } catch (e) { core.warning(`matching-refs epic/${epicNumber}-: ${e.message}`) }
  }
  if (!epicBranch) { core.info(`no epic branch for #${epicNumber}; skip.`); return { skip: 'no epic branch' } }
  return { epicNumber, epicBranch, closedIssueNumber, blockEpicNumber }
}

/**
 * Gather every merged sub-PR into the epic branch with its files/comments/reviews (#2494).
 * Returns { subPrs, complete, unchecked }. Any lookup failure warns and returns what was
 * collected so far with complete=false and `unchecked` = the merged PRs not gathered (#3659),
 * so the caller can withhold the declaration instead of approving a partial list.
 */
export async function gatherCarryInput({ github, core, context }, epicBranch) {
  const { owner, repo } = context.repo
  const carryInput = []
  let merged = []
  try {
    merged = (await github.paginate(github.rest.pulls.list,
      { owner, repo, state: 'closed', base: epicBranch, per_page: 100 })).filter(p => p.merged_at)
    for (const p of merged) {
      const files = (await github.paginate(github.rest.pulls.listFiles,
        { owner, repo, pull_number: p.number, per_page: 100 })).map(f => f.filename)
      const comments = []
      const pick = c => comments.push({ login: c.user?.login, body: c.body })
      ;(await github.paginate(github.rest.issues.listComments,
        { owner, repo, issue_number: p.number, per_page: 100 })).forEach(pick)
      for (const n of closesNumbers(p.body)) {
        try {
          ;(await github.paginate(github.rest.issues.listComments,
            { owner, repo, issue_number: n, per_page: 100 })).forEach(pick)
        } catch (e) { core.warning(`comments on #${n} (closed by #${p.number}): ${e.message}`) }
      }
      const reviews = (await github.paginate(github.rest.pulls.listReviews,
        { owner, repo, pull_number: p.number, per_page: 100 })).map(r => ({ login: r.user?.login, state: r.state }))
      carryInput.push({ number: p.number, files, comments, reviews })
    }
  } catch (e) {
    core.warning(`sub-PR approval gather for ${epicBranch}: ${e.message} — the shared-code check will ask`)
    const got = new Set(carryInput.map(p => p.number))
    return { subPrs: carryInput, complete: false, unchecked: merged.map(p => p.number).filter(n => !got.has(n)) }
  }
  return { subPrs: carryInput, complete: true, unchecked: [] }
}

/**
 * PURE (#4163). The note posted on a rolling epic when step k becomes ready (blockers closed, no
 * ticket yet). No `@` — an FYI-shaped action note must not ping anyone.
 */
export function nextStepComment(epic, s) {
  const cmd = `gh workflow ${'run'} ticket-review.yml -f epic=${epic} -f subject=<ticket>`
  return [
    '<!-- pipeline-note -->',
    `🛠 **Step ${s.step} is next: ${s.title}** — its ticket isn't written yet.`,
    `Write a ticket with \`<!-- pipeline: epic=${epic} step=${s.step} -->\` in its body, add it as a sub-issue of #${epic}, then run \`${cmd}\`.`,
    '',
    `<details><summary>Step ${s.step} goal</summary>`,
    '',
    String(s.goal || ''),
    '',
    '</details>',
    '',
    '> 🤖 **pi.dev harness** · agent pipeline (CI) · _next step (#4163)_',
    nextStepMarker(epic, s.step),
  ].join('\n')
}

const hasNote = (comments, epic, step) =>
  (comments || []).some((c) => isHarnessBot(c) && String(c.body || '').includes(nextStepMarker(epic, step)))

/** #4163: post one next-step note per ready step of a rolling epic. Never fails the run. */
async function noteStepsToWrite({ github, core, owner, repo, epicNumber, labels, comments, subIssues }) {
  try {
    let ready = stepsToWrite({ labels, comments, subIssues }).filter((s) => !hasNote(comments, epicNumber, s.step))
    if (!ready.length) return
    // Re-read the comments just before posting: a concurrent run may have posted one meanwhile.
    const fresh = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: epicNumber, per_page: 100 })
    ready = ready.filter((s) => !hasNote(fresh, epicNumber, s.step))
    for (const s of ready) {
      try {
        await github.rest.issues.createComment({ owner, repo, issue_number: epicNumber, body: nextStepComment(epicNumber, s) })
        core.info(`epic #${epicNumber}: posted next-step note for step ${s.step}`)
      } catch (e) { core.warning(`epic #${epicNumber}: next-step note for step ${s.step} failed: ${e.message}`) }
    }
  } catch (e) { core.warning(`epic #${epicNumber}: next-step notes: ${e.message}`) }
}

function adjustForSoloLeaf({ core, epicNumber, closedIssueNumber, blockEpicNumber, subIssues }) {
  if (closedIssueNumber === null || epicNumber !== closedIssueNumber) return subIssues
  const { isSolo } = resolveEpicTarget({ closedIssueNumber, blockEpicNumber, subIssueCount: subIssues.length })
  if (!isSolo) { core.info(`#${closedIssueNumber} is a genuine epic (${subIssues.length} sub-issue(s)) — closed via /close-epic, not here; skip.`); return null }
  core.info(`#${closedIssueNumber} is a solo leaf (its own epic branch, no real sub-issues) — treating its own closure as the completion signal.`)
  return [{ number: closedIssueNumber, state: 'closed' }]
}

export async function runEpicReadyPr({ github, context, core }, { ownerLogin, dispatchBranch } = {}) {
  const { owner, repo } = context.repo
  const OWNER = ownerLogin || 'pmcp'

  const r = await resolveEpicAndBranch({ github, context, core }, { dispatchBranch })
  if (r.skip) return
  const { epicNumber, epicBranch, closedIssueNumber, blockEpicNumber } = r

  // 0) the epic itself (labels) + its comments: a `tickets:rolling` epic is finished only when its
  //    step list is (#3846). Fetched once, reused for the PR body below.
  let epic, epicComments = []
  try {
    epic = (await github.rest.issues.get({ owner, repo, issue_number: epicNumber })).data
    epicComments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: epicNumber, per_page: 100 })
  } catch (e) { core.warning(`epic #${epicNumber}: ${e.message}`); return }

  // 1) the epic's DIRECT sub-issues
  let subIssues = []
  try {
    subIssues = await github.paginate('GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues',
      { owner, repo, issue_number: epicNumber, per_page: 100 })
  } catch (e) { core.warning(`sub-issues for #${epicNumber}: ${e.message}`); return }

  // #2152: a genuine multi-child epic that closed directly (not via a sub-issue's PR
  // merging) is NOT this workflow's job — it closes via /close-epic (#856), so keep the
  // original skip. But a SOLO leaf using itself as its own integration branch (#1686) also
  // resolves epicNumber to its own number, with zero real sub-issues — that used to be
  // indistinguishable from the genuine-epic case and always skipped. Treat it as its
  // epic's one completed child instead.
  const adjusted = adjustForSoloLeaf({ core, epicNumber, closedIssueNumber, blockEpicNumber, subIssues })
  if (adjusted === null) return
  subIssues = adjusted

  // 1b) a rolling epic whose next step is ready but has no ticket yet gets one note (#4163).
  const epicLabels = (epic.labels || []).map(l => (typeof l === 'string' ? l : l.name))
  await noteStepsToWrite({ github, core, owner, repo, epicNumber, labels: epicLabels, comments: epicComments, subIssues })

  // 2) any existing OPEN epic→main PR (idempotency guard)
  const existing = await github.paginate(github.rest.pulls.list,
    { owner, repo, state: 'open', head: `${owner}:${epicBranch}`, base: 'main', per_page: 100 })

  // 3) files that differ between the epic branch and main (what a PR would show). Not `ahead_by`:
  //    the bot's "merge main into epic" commits are ahead with an empty diff.
  //    #5000: the same compare gives the workflow files the epic changes, listed at the top of the PR body.
  let changedFiles = 0, workflowFiles
  try {
    const cmp = (await github.rest.repos.compareCommitsWithBasehead(
      { owner, repo, basehead: `main...${epicBranch}` })).data
    changedFiles = (cmp.files || []).length
    workflowFiles = workflowFilesFromCompare(cmp)
  } catch (e) { core.warning(`compare main...${epicBranch}: ${e.message}`); return }

  // #4936: steps listed in the epic's own text count too (the bot step list wins on a rolling epic).
  const pendingSteps = stepsPending({ labels: epicLabels, comments: epicComments, subIssues, body: epic.body || '' })
  const { open, reason } = decideOpen({ subIssues, existingEpicMainPrs: existing, changedFiles, pendingSteps })
  core.info(`epic #${epicNumber} (${epicBranch}): ${open ? 'OPEN' : 'skip'} — ${reason}`)
  if (!open) return

  // ── Shared-code sign-off carry (#2494) ─────────────────────────────────────────
  // #2481 failed "Packages edit declared" although the owner had approved all four
  // sub-PRs, and the attestation line had to be added by hand. Gather every merged
  // sub-PR into this epic branch; for the ones that touched packages/**, look for the
  // owner's approval on the PR (comment or APPROVED review) or on its `Closes #NN`
  // issue. The decision is the pure, unit-tested packagesApprovalCarry(); only the
  // fetching lives here. Any lookup failure degrades to "not approved" (the guard then
  // asks, as before) — never to a false declaration.
  const epicBody = epic.body || ''
  const { subPrs: carryInput, complete, unchecked } = await gatherCarryInput({ github, context, core }, epicBranch)
  let carry = packagesApprovalCarry({ subPrs: carryInput, owner: OWNER })
  // #3659: a partial gather never declares — the unchecked PRs are listed as not signed off.
  if (!complete) carry = { ...carry, line: null, unapproved: [...carry.unapproved, ...unchecked] }
  core.info(`packages sign-off carry: touched=${JSON.stringify(carry.packagesPrs)} approved=${JSON.stringify(carry.approved)} unapproved=${JSON.stringify(carry.unapproved)} incomplete=${!complete}`)
  // #2748: approvals already written as `Packages-approved:` lines on the epic or its
  // children are copied too (de-duplicated), so a hand-approved epic passes the guard.
  const declared = collectApprovalLines([epicBody, ...subIssues.map(s => s.body)])

  // Reference the epic WITHOUT closing it (postmortem gate, #856).
  // #4316: the body names what was built and what was dropped (not planned), never "all merged".
  const summary = stepSummary({ labels: epicLabels, comments: epicComments, subIssues })
  const { title, body } = buildEpicMainPr({ epicNumber, epicBranch, epicTitle: epic.title, subIssues, carry, declared, owner: OWNER, summary, workflowFiles })

  let pr
  try {
    pr = (await github.rest.pulls.create({ owner, repo, head: epicBranch, base: 'main', title, body })).data
  } catch (e) { core.setFailed(`create epic→main PR failed: ${e.message}`); return }
  core.info(`Opened epic→main PR #${pr.number} (${epicBranch} → main).`)

  try {
    await github.rest.pulls.requestReviewers({ owner, repo, pull_number: pr.number, reviewers: [OWNER] })
    core.info(`Requested review from @${OWNER}.`)
  } catch (e) { core.warning(`requestReviewers @${OWNER}: ${e.message}`) }
}
