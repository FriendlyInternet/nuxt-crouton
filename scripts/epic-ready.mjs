#!/usr/bin/env node
// epic-ready.mjs — the pure "is this epic assembled and ready to PR into main?" decision (#1815).
//
// WHY a pure module. The GitHub I/O lives in scripts/epic-ready-pr.mjs, called by the epic-ready-pr
// job in .github/workflows/on-issue-close.yml; this file is the deterministic predicate it calls, so the
// rule is unit-tested in isolation (mirrors apply-decompose-plan.mjs's pure-core / thin-executor
// split). The workflow fires on `issues: closed` — by then schedule-waves.yml has already closed
// the child whose sub-PR merged (a non-default-branch merge does NOT auto-close its `Closes #NN`,
// so schedule-waves closes it explicitly), which is why "all sub-issues closed" is the correct
// completeness signal and racing `pull_request: closed` is not — except a `tickets:rolling` epic
// (#3846), whose later tickets don't exist yet: there `stepsPending` (lib/epic-steps.mjs) must also be 0.

/** epic/<n>-<slug> → n (number), else null. */
export function parseEpicNumber(ref) {
  const m = /^epic\/(\d+)-/.exec(ref || '')
  return m ? Number(m[1]) : null
}

/**
 * Resolve which issue number to treat as "the epic" for a just-closed pipeline issue, and
 * whether it's a genuine multi-child epic or a SOLO LEAF using itself as its own integration
 * branch (#1686's single-use worker: `EPIC="${EPIC:-$ISSUE}"`, the same default every other
 * pipeline step already applies when a target has no parent). PURE — #2152.
 *
 * A solo leaf's pipeline-block `epic=` field (when it survives to close-time at all — often
 * absent, #2152) equals its OWN issue number, exactly like a genuine multi-child epic closing
 * directly instead of via `/close-epic`. The only thing that tells them apart is whether the
 * resolved epic number actually has real GitHub sub-issues — a solo leaf never does.
 *
 *   closedIssueNumber: number        — the issue whose `issues: closed` event fired this
 *   blockEpicNumber:   number|null   — `epic=` from its pipeline block, if any
 *   subIssueCount:     number        — real sub-issues already fetched for the resolved epic number
 *
 * Returns { epicNumber, isSolo }. When isSolo is true, the caller should treat the closed issue
 * itself as its epic's one completed child (`subIssues = [{ state: 'closed' }]`) rather than
 * skipping — that's the #2152 fix. When isSolo is false and epicNumber === closedIssueNumber,
 * the caller should keep the original #1815 behaviour: skip, defer to `/close-epic` (#856).
 */
export function resolveEpicTarget({ closedIssueNumber, blockEpicNumber = null, subIssueCount = 0 }) {
  const epicNumber = blockEpicNumber ?? closedIssueNumber
  const isSolo = epicNumber === closedIssueNumber && subIssueCount === 0
  return { epicNumber, isSolo }
}

/**
 * Decide whether to open the epic→main PR. PURE.
 *   subIssues:           [{ state: 'open'|'closed' }]  — the epic's DIRECT sub-issues
 *   existingEpicMainPrs: [ ... ]                        — OPEN PRs already head=epic-branch base=main
 *   changedFiles:        number                         — files that differ between the epic branch and main
 *                                                         (NOT commits ahead: the pipeline's own "merge main
 *                                                         into epic" commits are ahead with nothing to land —
 *                                                         empty PRs #4063, #4034, #3628)
 *   pendingSteps:        number                         — steps of a rolling epic not finished yet
 *                                                         (lib/epic-steps.mjs stepsPending; 0 = not rolling)
 * Open iff the epic HAS children, ALL are closed, the branch differs from main, no step of a
 * rolling epic is still pending, and no PR exists.
 * Any miss returns a human-readable `reason` (logged, never thrown — a false skip is safe, a false
 * open is not, so the predicate is deliberately conservative).
 */
export function decideOpen({ subIssues = [], existingEpicMainPrs = [], changedFiles = 0, pendingSteps = 0 } = {}) {
  if (existingEpicMainPrs.length > 0) return { open: false, reason: 'epic→main PR already open' }
  if (subIssues.length === 0) return { open: false, reason: 'epic has no sub-issues' }
  if (pendingSteps > 0) return { open: false, reason: `${pendingSteps} step(s) of the step list not finished yet (rolling epic)` }
  const openChildren = subIssues.filter(s => s.state !== 'closed').length
  if (openChildren > 0) return { open: false, reason: `${openChildren} child issue(s) still open` }
  if (changedFiles <= 0) return { open: false, reason: 'no file differs from main (nothing to land)' }
  return { open: true, reason: `all ${subIssues.length} children closed + ${changedFiles} file(s) differ from main` }
}

// ── Shared-code sign-off carry (#2494) ─────────────────────────────────────────────
import { packagesTouched, ATTESTATION_RE } from './packages-guard.mjs'
import { isApproval } from './approval.mjs'
import { ticketOutcome } from './lib/epic-steps.mjs'
import { okAsk } from './lib/ok-ask.mjs'

/** `Closes #NN` in prose only — never inside code (the #1021 rule, same as schedule-waves). */
export function closesNumbers(body = '') {
  const prose = String(body || '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  return [...prose.matchAll(/\bCloses\s+#(\d+)/gi)].map(m => Number(m[1]))
}

/**
 * Did the OWNER sign off this sub-PR? PURE (#2494).
 *   comments: [{ login, body }]   — comments on the PR and on its `Closes #NN` issue, merged
 *   reviews:  [{ login, state }]  — the PR's reviews
 * An owner comment that `isApproval` (approval.mjs — the one definition, #2051) or an owner
 * review in state APPROVED. Anyone else's approval does not count: the guard exists so the
 * OWNER declares shared-code edits, and a bot can type `lgtm` too.
 */
export function ownerApproved({ comments = [], reviews = [], owner } = {}) {
  const mine = x => x && typeof x.login === 'string' && x.login.toLowerCase() === String(owner || '').toLowerCase()
  if (reviews.some(r => mine(r.user ?? r) && String(r.state || '').toUpperCase() === 'APPROVED')) return true
  return comments.some(c => mine(c.user ?? c) && isApproval(c.body))
}

/**
 * Carry the owner's sub-PR approvals onto the epic→main PR so packages-guard passes on its own
 * (#2494). PURE — the caller fetches each merged sub-PR's files + comments + reviews.
 *   subPrs: [{ number, files: string[], comments: [{login, body}], reviews: [{login, state}] }]
 * Returns { packagesPrs, approved, unapproved, line }:
 *   - `line` is the `Packages-approved:` body line when EVERY packages-touching sub-PR was
 *     owner-approved — it satisfies packages-guard's ATTESTATION_RE (pinned by a test).
 *   - `line` is null when none touched packages (nothing to declare) or when any was NOT
 *     approved, so the guard still asks; `unapproved` names those PRs for the body.
 */
export function packagesApprovalCarry({ subPrs = [], owner } = {}) {
  const packagesPrs = subPrs.filter(p => packagesTouched(p.files || []).length > 0).map(p => p.number)
  const approved = [], unapproved = []
  for (const p of subPrs) {
    if (!packagesPrs.includes(p.number)) continue
    ;(ownerApproved({ comments: p.comments, reviews: p.reviews, owner }) ? approved : unapproved).push(p.number)
  }
  const line = packagesPrs.length > 0 && unapproved.length === 0
    ? `Packages-approved: owner approved ${approved.map(n => `#${n}`).join(', ')} (sub-PR sign-off carried by epic-ready-pr, #2494)`
    : null
  return { packagesPrs, approved, unapproved, line }
}

// `collectApprovalLines` (#2748) now lives in packages-guard.mjs (#3701) so the pi finish step
// and the run-time notice share one parser; re-exported here for epic-ready-pr.mjs + its tests.
export { collectApprovalLines } from './packages-guard.mjs'

// GitHub's compare API returns at most this many files; a list this long may be cut off.
const COMPARE_FILE_CAP = 300

/**
 * #5000: which `.github/workflows/` files the epic branch changes against main, from the compare
 * response (`main...<epic branch>`), read once when the epic PR is opened. PURE.
 * Returns { files } or { files, error } when the list could not be read (fully).
 */
export function workflowFilesFromCompare(cmp) {
  if (!cmp || !Array.isArray(cmp.files)) return { files: [], error: 'GitHub returned no file list' }
  const files = [...new Set(cmp.files.flatMap(f => [f.filename, f.previous_filename]).filter(f => String(f || '').startsWith('.github/workflows/')))]
  if (cmp.files.length >= COMPARE_FILE_CAP) return { files, error: `GitHub lists only the first ${COMPARE_FILE_CAP} changed files` }
  return { files }
}

/**
 * #5000: the "Workflow files changed" section that opens the epic PR body. PURE.
 * No files and no error → '' (no section). An error is said in the section, never hidden.
 */
export function workflowFilesSection(wf) {
  if (!wf) return ''
  const files = wf.files || []
  if (!files.length && !wf.error) return ''
  const list = files.map(f => `- \`${f}\``).join('\n')
  const head = '## ⚙️ Workflow files changed\n'
  const lead = files.length
    ? `This epic changes ${files.length} workflow file${files.length === 1 ? '' : 's'}. They merged into the epic branch on the build review's go — look at them here before you reply \`ok\`:\n${list}\n`
    : ''
  const err = wf.error
    ? `${files.length ? '\n' : ''}⚠️ Could not read the full list of changed files (${wf.error}) — check the diff for \`.github/workflows/\` yourself.\n`
    : ''
  return `${head}${lead}${err}\n`
}

/**
 * Build the epic→main PR title + body. PURE (#3619 — moved verbatim from the workflow).
 *   subIssues: [{ number, title }]; carry: packagesApprovalCarry() result;
 *   declared:  collectApprovalLines() result (the carry line is de-duplicated here).
 *   summary:   optional epic-steps.mjs stepSummary() (#4316) — names what was built and dropped.
 *   workflowFiles: optional workflowFilesFromCompare() result (#5000) — listed at the very top.
 */
export function buildEpicMainPr({ epicNumber, epicBranch, epicTitle, subIssues = [], carry, declared = [], owner, summary, workflowFiles }) {
  const OWNER = owner
  declared = declared.filter(l => l !== carry.line)
  const declaredSection = declared.length ? `\n\n${declared.join('\n')}\n` : ''
  const carrySection = declaredSection + (carry.packagesPrs.length === 0 ? '' :
    carry.line
      ? `\n\n${carry.line}\n`
      : `\n\n## 🔒 Shared code not yet signed off\n` +
        `These sub-PRs changed \`packages/**\` without an approval from @${OWNER} on the PR or its issue: ` +
        `${carry.unapproved.map(n => `#${n}`).join(', ')}. The "Packages edit declared" check stays red until you ` +
        `add the \`packages:approved\` label here or a \`Packages-approved:\` line. (#2494)\n`)
  const childList = subIssues.map(s => `- #${s.number} ${s.title}${ticketOutcome(s) === 'not_planned' ? ' — not planned' : ''}`).join('\n')
  const droppedLine = summary?.dropped?.length
    ? `\n\n**Dropped steps (not planned, not built):** ${summary.dropped.map(d => `step ${d.step} — ${d.tickets.map(n => `#${n}`).join(', ')}`).join(', ')}`
    : ''
  const firstLine = summary
    ? `Assembles epic #${epicNumber} into \`main\` — ${summary.line}.\n\n`
    : `Assembles epic #${epicNumber} — all ${subIssues.length} children closed and merged into ` +
      `\`${epicBranch}\`, ready for \`main\`.\n\n`
  const cleanTitle = epicTitle.replace(/^Epic:\s*/i, '')
  const title = `Epic #${epicNumber}: ${cleanTitle}`.slice(0, 250)
  const body =
    workflowFilesSection(workflowFiles) +
    firstLine +
    `> Referenced, not \`Closes\` — the epic closes via the \`/close-epic\` postmortem flow (#856), ` +
    `not on this merge.\n\n` +
    `## 👤 For humans\n${cleanTitle}\n\n**Children (${subIssues.length}):**\n${childList}${droppedLine}\n\n` +
    `## 🧪 How to test\nReview the assembled \`${epicBranch}\` → \`main\` diff; CI runs on this PR. ` +
    `${okAsk('merges the epic into main once green', { notOk: "what's wrong" })} — you are the review gate.` + carrySection + `\n\n` +
    `<sub>🤖 agent pipeline (CI) · epic→main assembler (#1815) · review requested from @${OWNER}</sub>`
  return { title, body }
}

// The guard and the carry must agree on the attestation shape — asserted at import time too,
// so a future edit to either regex or the line can't silently un-declare every epic PR.
if (!ATTESTATION_RE.test(packagesApprovalCarry({ subPrs: [{ number: 1, files: ['packages/x/a.ts'], comments: [{ login: 'o', body: 'lgtm' }] }], owner: 'o' }).line)) {
  throw new Error('epic-ready.mjs: the Packages-approved line no longer matches packages-guard ATTESTATION_RE')
}
