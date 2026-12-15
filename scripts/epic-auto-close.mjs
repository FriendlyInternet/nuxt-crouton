// epic-auto-close.mjs — close a finished epic by itself (#3012). An epic closes only when ALL hold:
//   1. it is on main: its epic/<N>-… → main PR merged, or (no epic PR) every completed ticket's
//      work-<n> PR merged into main (#4912);
//   2. its staging test card got the owner's `ok` (status:verified) — or it never gets a card
//      (the merged PR touched nothing Deploy Apps deploys, e.g. a pipeline-only epic);
//   3. its postmortem is posted (<!-- postmortem:done -->; a `skipped` one waits — re-run or /close-epic).
// Plus guards: every sub-issue is closed, and no step is pending (bot step list or epic text, #4936). `/close-epic` stays as the owner's fallback.
//
// decideAutoClose() is pure; runAutoClose() does the I/O with the github-script context. It runs
// from the `auto-close` job in postmortem.yml (Harness App token, so the close cascades into
// on-issue-close.yml). That workflow starts on the merge, on a sub-issue close, after a postmortem
// posts, and by dispatch from the test-card `ok` handler — so whichever moment is last closes it.
import { postmortemState, isPipelineAuthor } from './postmortem.mjs'
import { CARD_MARKER } from './test-card.mjs'
import { fileMatchesAny } from './deploy-detect.mjs'
import { pendingDetail } from './lib/epic-steps.mjs'
import { epicOnMain, findEpicPrs, findTicketPrs } from './lib/epic-on-main.mjs'

/** Copy of `on.push.paths` in .github/workflows/deploy-apps.yml (drift-guarded by the test). */
export const DEPLOY_PATHS = [
  'apps/**',
  'packages/**',
  'pnpm-lock.yaml',
  '.github/workflows/deploy-apps.yml',
  '.github/workflows/deploy-app.yml'
]

const labelNames = ls => (ls || []).map(l => (typeof l === 'string' ? l : l.name))

/**
 * @param {{ state?: string, labels?: string[], subIssues?: object[], prs?: object[], main?: object, comments?: object[], prFiles?: string[], pendingSteps?: number, pendingReason?: string }} input
 *   prs: the epic's epic/<N>- → main PRs · main: epicOnMain()'s result (#4912; derived from prs
 *   when missing) · prFiles: the files of the PRs that put it on main
 *   pendingSteps: steps of a `tickets:rolling` epic not finished yet (#3846; a second safety net —
 *   the epic→main PR already waits for them; since #4936 also steps listed in the epic text)
 *   pendingReason: pendingDetail()'s reason, shown instead of the default text when given
 * @returns {{ action: 'none'|'wait'|'close', reason: string, waiting: string[] }}
 */
export function decideAutoClose({ state = 'open', labels = [], subIssues = [], prs = [], main, comments = [], prFiles = [], pendingSteps = 0, pendingReason = '' } = {}) {
  if (state === 'closed') return { action: 'none', reason: 'epic already closed', waiting: [] }
  if (!labels.includes('epic')) return { action: 'none', reason: 'not an epic', waiting: [] }
  const m = main || mainFromPrs(prs)
  const waiting = [
    ...waitOnSubIssues(subIssues),
    ...(pendingSteps > 0 ? [pendingReason || `${pendingSteps} step(s) not finished (rolling epic)`] : []),
    ...waitOnMain(m),
    ...waitOnTestCard({ labels, comments, prFiles, merged: m.onMain }),
    ...waitOnPostmortem(comments)
  ]
  if (waiting.length) return { action: 'wait', reason: waiting.join(', '), waiting }
  return { action: 'close', reason: 'on main, test card ok (or none needed), postmortem posted', waiting: [] }
}

/** Guard: every sub-issue is closed. */
function waitOnSubIssues(subIssues) {
  const waiting = []
  for (const k of subIssues || []) if (k.state !== 'closed') waiting.push(`#${k.number} (sub-issue still open)`)
  return waiting
}

/** Without an epicOnMain() result: the epic/<N>- → main PRs alone decide, exactly as before #4912. */
function mainFromPrs(prs) {
  const merged = (prs || []).filter(p => p.merged_at)
  return { onMain: merged.length > 0, via: merged.length ? 'epic-pr' : null, prs: merged, open: (prs || []).filter(p => p.state === 'open') }
}

/** Rule 1: the work is on main (an open epic→main PR is named). */
function waitOnMain(main) {
  const waiting = []
  for (const p of main.open || []) waiting.push(`#${p.number} (epic→main PR still open)`)
  if (!main.onMain && !(main.open || []).length) waiting.push('not on main yet')
  return waiting
}

/** Rule 2: the staging test card got `ok` — or none is coming (the merge deployed nothing). */
function waitOnTestCard({ labels, comments, prFiles, merged }) {
  const waiting = []
  if (labels.includes('status:failed')) waiting.push('test card answered not ok — fix sub-issue')
  else if (labels.includes('status:to-test')) waiting.push('test card waiting on your ok')
  else if (labels.includes('status:verified')) return waiting
  // A posted card without the `ok` label still waits: the label lands in a second call after the
  // card, and a closed-then-reopened epic keeps its card but loses every status:* label.
  else if (hasPipelineCard(comments)) waiting.push('test card waiting on your ok')
  else if (merged && (prFiles || []).some(f => fileMatchesAny(f, DEPLOY_PATHS))) {
    waiting.push('test card not posted yet — waits for the staging deploy')
  }
  return waiting
}

const hasPipelineCard = comments =>
  (comments || []).some(c => isPipelineAuthor(c) && String(c.body || '').includes(CARD_MARKER))

/** Rule 3: the postmortem is posted (a `skipped` one waits). */
function waitOnPostmortem(comments) {
  const waiting = []
  const pm = postmortemState(comments)
  if (pm === null) waiting.push('postmortem not posted')
  else if (pm === 'skipped') waiting.push("postmortem didn't run — re-run postmortem.yml or /close-epic")
  return waiting
}

/** Every input decideAutoClose needs, read with the github-script octokit. */
export async function readAutoCloseInputs({ github, context }, n) {
  const repo = context.repo
  const issue = (await github.rest.issues.get({ ...repo, issue_number: n })).data
  const subIssues = await github.paginate('GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues', { ...repo, issue_number: n, per_page: 100 })
  const comments = await github.paginate(github.rest.issues.listComments, { ...repo, issue_number: n, per_page: 100 })
  // The epic PR comes from the epic's timeline (every page), not the newest 100 PRs into main (#4912).
  const prs = await findEpicPrs({
    epicNumber: n,
    timeline: num => github.paginate('GET /repos/{owner}/{repo}/issues/{issue_number}/timeline', { ...repo, issue_number: num, per_page: 100 }),
    pull: async num => (await github.rest.pulls.get({ ...repo, pull_number: num })).data
  })
  // No merged epic PR → the tickets' own work-<n> PRs may have gone straight to main.
  const ticketPrs = prs.some(p => p.merged_at)
    ? {}
    : await findTicketPrs({ subIssues, listByHead: t => github.paginate(github.rest.pulls.list, { ...repo, head: `${repo.owner}:work-${t}`, state: 'closed', per_page: 100 }) })
  const main = epicOnMain({ epicNumber: n, mainPrs: prs, subIssues, ticketPrs })
  const prFiles = []
  for (const p of main.prs) {
    const files = await github.paginate(github.rest.pulls.listFiles, { ...repo, pull_number: p.number, per_page: 100 })
    prFiles.push(...files.map(f => f.filename))
  }
  const labels = labelNames(issue.labels)
  const pending = pendingDetail({ labels, comments, subIssues, body: issue.body || '' })
  return { issue, input: { state: issue.state, labels, subIssues, prs, main, comments, prFiles, pendingSteps: pending.pending, pendingReason: pending.reason } }
}

/** Decide, and on `close` close the epic as completed + strip its status:* labels + say so once. */
export async function runAutoClose({ github, context, core }, { epic, via = 'dispatch' }) {
  const n = Number(epic)
  if (!n) return core.info('epic-auto-close: no epic number — nothing to do.')
  const repo = context.repo
  const { issue, input } = await readAutoCloseInputs({ github, context }, n)
  const d = decideAutoClose(input)
  if (d.action !== 'close') return core.info(`epic-auto-close: #${n} ${d.action} — ${d.reason}`)
  // Two runs can race (merge + sub-issue close): re-read right before closing.
  const now = (await github.rest.issues.get({ ...repo, issue_number: n })).data
  if (now.state !== 'open') return core.info(`epic-auto-close: #${n} is already closed.`)
  await github.rest.issues.update({ ...repo, issue_number: n, state: 'closed', state_reason: 'completed' })
  for (const name of labelNames(now.labels || issue.labels).filter(l => l.startsWith('status:'))) {
    try { await github.rest.issues.removeLabel({ ...repo, issue_number: n, name }) } catch { /* already gone */ }
  }
  await github.rest.issues.createComment({ ...repo, issue_number: n,
    body: `<!-- pipeline-note -->\n✅ **Epic closed by itself** — on main, test card ok (or none needed), postmortem posted. _(checked on: ${via})_` })
  core.info(`epic-auto-close: closed #${n} (${via}).`)
}
