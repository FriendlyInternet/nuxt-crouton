// Start the conflict resolver for an epic → main PR, or a single-ticket work-<N> → main PR (#4260),
// that conflicts with main (#2875, #3227).
// ONE place for the sweep (automerge-epic-subpr.yml) and the owner-`ok` job (on-comment.yml
// approve-epic), so the marker, the 30-minute guard and the dispatch cannot drift apart.
// GitHub runs no checks on a conflicting PR, so without this an `ok` waits forever.

import { brusselsTime } from './reply-receipt.mjs'

/** `mergeable_state`, re-read while GitHub still says `unknown` (it computes it lazily). */
export async function mergeableState({ github, owner, repo, pull_number, tries = 6, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  let pr
  for (let i = 0; i < tries; i++) {
    pr = (await github.rest.pulls.get({ owner, repo, pull_number })).data
    if (pr.merged || pr.state !== 'open') break
    if (pr.mergeable_state && pr.mergeable_state !== 'unknown') break
    if (i < tries - 1) await sleep(5000)
  }
  return { pr, state: pr?.mergeable_state }
}

/** The pipeline's own bot accounts: the ONE list (the sweep imports it too). */
export const PIPELINE_BOTS = ['claude[bot]', 'nuxt-harness[bot]']

/**
 * The issue a pipeline PR belongs to. The branch name goes into a worker shell line: only a
 * pipeline-authored `epic/…` PR, or a single-ticket `work-<N>` PR straight into main (#4260),
 * may start the resolver. Both are 0 for any other PR.
 */
function pipelineIssue(pr) {
  if (!PIPELINE_BOTS.includes(pr.user?.login)) return { epicIssue: 0, leafIssue: 0 }
  const ref = String(pr.head?.ref ?? '')
  const epicIssue = Number(/^epic\/(\d+)-[\w.\/-]*$/.exec(ref)?.[1]) || 0
  const leafIssue = pr.base?.ref === 'main' ? Number(/^work-(\d+)$/.exec(ref)?.[1]) || 0 : 0
  return { epicIssue, leafIssue }
}

const newest = (list) => list.reduce((a, c) => (!a || Date.parse(c.created_at) > Date.parse(a.created_at) ? c : a), null)
const withText = (list, text) => list.filter(x => (x.body || '').includes(text))

/**
 * What an earlier resolver run on this PR says, or null when none should hold off a new one.
 * Concurrent callers all see "no marker yet" for the same head (#2914), so also hold off
 * while ANY resolver note on this PR is under 30 minutes old: one run per branch at a time.
 */
function priorRun(prior, sha, now) {
  const anyNote = newest(withText(prior, '<!-- epic-conflict-resolve:'))
  if (anyNote && now - Date.parse(anyNote.created_at) < 30 * 60 * 1000) return { status: 'recent', at: anyNote.created_at }
  const note = newest(withText(prior, `<!-- epic-conflict-resolve:${sha} -->`))
  if (!note) return null
  // The worker's merge guard refuses a bad merge and posts this marker on the PR (#4825).
  // Same string as revise-merge-guard.mjs `markerFor` — inlined, because importing that module
  // pulls node:child_process into a helper both workflows import.
  const refusal = newest(withText(prior, `<!-- revise-merge-refused:${sha} -->`)
    .filter(c => PIPELINE_BOTS.includes(c.user?.login) && Date.parse(c.created_at) > Date.parse(note.created_at)))
  if (refusal) return { status: 'refused', at: refusal.created_at, url: refusal.html_url }
  // 2 hours = the worker's 45-minute job limit (work-issue-pidev.yml timeout-minutes) plus room
  // for a queued run: a note older than that whose head is unchanged means the run ended without
  // bringing the branch up to date.
  if (now - Date.parse(note.created_at) > 2 * 3600e3) return { status: 'stale', at: note.created_at }
  return { status: 'already', at: note.created_at }
}

/**
 * If `state` is `dirty`, start the resolver once per head. Returns
 * `{ status }`: not-dirty | not-pipeline | started | error (+ `error`), or, when a resolver
 * note already exists (#4825): recent | already | stale (+ `at`, the note's time) |
 * refused (+ `at`, `url` of the bot's refusal posted after the note).
 * `handoffGuard` is injected: (descriptor, fn) => Promise.
 */
export async function startConflictResolver({ github, owner, repo, pull_number, pr, state, handoffGuard, now = Date.now() }) {
  if (state !== 'dirty') return { status: 'not-dirty' }
  const { epicIssue, leafIssue } = pipelineIssue(pr)
  if (!epicIssue && !leafIssue) return { status: 'not-pipeline' }
  const marker = `<!-- epic-conflict-resolve:${pr.head.sha} -->`
  const prior = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pull_number, per_page: 100 })
  const earlier = priorRun(prior, pr.head.sha, now)
  if (earlier) return earlier
  try {
    const note = await github.rest.issues.createComment({ owner, repo, issue_number: pull_number,
      body: `${marker}\n<!-- pipeline-note -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _PR conflicts with main (#2875)_\n\n`
        + `🔧 **This PR conflicts with \`main\`.** The pi worker is merging \`main\` into \`${pr.head.ref}\` and resolving the conflicts (a merge, never a rebase). Instruction: bring this branch up to date with main.` })
    // A work-<N> PR takes the normal revise path: no `branch` input means work-<issue>, base = the PR's own.
    const inputs = epicIssue
      ? { issue: String(epicIssue), feedback: String(note.data.id), branch: pr.head.ref }
      : { issue: String(leafIssue), feedback: String(note.data.id) }
    await handoffGuard({ kind: 'dispatch', issue: pull_number, workflow: 'work-issue-pidev.yml', inputs },
      () => github.rest.actions.createWorkflowDispatch({ owner, repo, workflow_id: 'work-issue-pidev.yml', ref: 'main', inputs }))
    return { status: 'started' }
  } catch (e) { return { status: 'error', error: e.message } }
}

/** The owner-facing reply for a resolver result (never "merges when the checks finish"). */
// `head` is still passed by callers; the wording no longer needs it.
export function resolverReply({ status, error, at, url }, head) {
  if (status === 'started') return '🔧 **Approved — this PR conflicts with `main`, so the pipeline is merging `main` in first.** It merges itself once the checks pass after that, while your `ok` stands.'
  if (status === 'refused') return `🔴 **Approved, but this PR conflicts with \`main\`, and the last try to merge \`main\` in was refused at ${brusselsTime(at)}** ([why](${url})). Nothing is running. To retry, comment \`**Worker:** bring this branch up to date with main\`, or resolve the conflict by hand. Your \`ok\` stands.`
  if (status === 'stale') return `🔴 **Approved, but this PR conflicts with \`main\`, and the last try to merge \`main\` in (started ${brusselsTime(at)}) did not bring the branch up to date.** Nothing is running. Your \`ok\` stands.`
  if (status === 'already' || status === 'recent') return `🔧 **Approved — this PR conflicts with \`main\`, and the pipeline is already merging \`main\` in** (started ${brusselsTime(at)}). It merges itself once the checks pass after that.`
  if (status === 'not-pipeline') return '🔴 **Approved, but this PR conflicts with `main` and it is not a pipeline PR — resolve the conflict by hand.** Nothing was started; your `ok` stands.'
  return `🔴 **Approved, but this PR conflicts with \`main\` and the resolver could not be started** (${error || 'unknown error'}). Checks cannot run until the conflict is resolved; your \`ok\` stands.`
}

/** The owner-`ok` entry (#3227): true when the PR conflicts and the reply has been said. */
export async function replyIfConflicting({ github, owner, repo, pull_number, handoffGuard, say, sleep }) {
  handoffGuard ??= (await import('../handoff-exec.mjs')).handoffGuard
  const { pr, state } = await mergeableState({ github, owner, repo, pull_number, sleep })
  if (state !== 'dirty') return false
  await say(resolverReply(await startConflictResolver({ github, owner, repo, pull_number, pr, state, handoffGuard }), pr.head.ref))
  return true
}
