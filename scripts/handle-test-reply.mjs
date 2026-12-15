#!/usr/bin/env node
/**
 * Handle the owner's reply to an epic test card (#2542, epic #2519).
 *
 *   `ok`              → status:to-test or status:failed (and status:blocked) → status:verified (#5067)
 *   `not ok: <note>`  → status:to-test → status:failed + a new sub-issue of the epic carrying <note>
 *                       (also on an already-failed epic: another fix task, status:failed stays)
 *
 * Parsing is parseTestReply() in approval.mjs; the decision here is the pure decideTestReply().
 * Labels are removed THEN added so the label events fire (adding one an issue already has is a no-op).
 *
 * Env: GITHUB_TOKEN · ISSUE_NUMBER · COMMENT_BODY · COMMENT_AUTHOR_ASSOCIATION · APPLY · DIGEST_REPO
 */
import { pathToFileURL } from 'node:url'
import { parseTestReply } from './approval.mjs'
import { decideAutoClose } from './epic-auto-close.mjs'
import { epicMainState, allPages } from './lib/epic-on-main.mjs'
import { pendingDetail } from './lib/epic-steps.mjs'

const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

/**
 * @returns {{ act: false, reason: string } | { act: true, result: 'ok'|'not-ok', note: string }}
 */
export function decideTestReply({ labels = [], body = '', association = '' } = {}) {
  if (!labels.includes('status:to-test') && !labels.includes('status:failed')) return { act: false, reason: 'not awaiting a test' }
  if (!TRUSTED.has(association)) return { act: false, reason: 'commenter is not the owner/a collaborator' }
  const { result, note } = parseTestReply(body)
  if (!result) return { act: false, reason: 'comment is not an ok / not ok reply' }
  return { act: true, result, note }
}

// Why a skipped reply did nothing, for the ok-receipt job (#5109): `skipped:<plain words>`, or null
// when there is nothing to tell (it acted, or the commenter is not someone we answer).
const SKIP_WORDS = {
  'not awaiting a test': "this ticket isn't waiting for a test result any more",
  'comment is not an ok / not ok reply': "I couldn't read your reply as `ok` or `not ok`",
}
/** @param {{ act: boolean, reason?: string }} d decideTestReply()'s result @returns {string|null} */
export function skipOutcome(d) {
  if (!d || d.act) return null
  if (d.reason === 'commenter is not the owner/a collaborator') return null
  return `skipped:${SKIP_WORDS[d.reason] ?? d.reason}`
}

/** Body of the follow-up sub-issue created from a `not ok` note. */
export function buildFailureIssue({ epicNumber, note }) {
  const what = note || '(no detail given — owner replied `not ok`; ask what is wrong)'
  return {
    title: `Fix: test of #${epicNumber} failed — ${what.split('\n')[0].slice(0, 70)}`,
    body: [
      `Part of #${epicNumber}.`,
      '',
      '## 👤 For humans',
      `Your test of #${epicNumber} did not pass. What you wrote:`,
      '',
      ...what.split('\n').map(l => `> ${l}`),
      '',
      '## 🤖 For agents',
      `Reproduce the failure above on staging, fix it, and land it on the epic branch of #${epicNumber}.`,
      '',
      '## 🧪 How to test',
      'Re-run the epic test card; the reported problem no longer happens.',
      '',
      `Dedup-checked: created from the owner's \`not ok\` reply on #${epicNumber}; one per reply.`
    ].join('\n')
  }
}

export const PROV = '> 🤖 **pi.dev harness** · agent pipeline (CI) · _test-card reply handler (#2542)_'

/**
 * The note posted after a verified `ok`: what is still left before the epic closes (#5052).
 * Reads main the way the auto-close does (epicMainState, #4912) and passes the pending steps.
 *   gh(path, init?) → parsed JSON · repo 'owner/name' · issue: the epic · labels: its current labels
 */
export async function verifiedNote({ gh, repo, number, issue, labels }) {
  const [owner] = repo.split('/')
  const base = `/repos/${repo}/issues/${number}`
  const all = path => allPages(page => gh(`${path}${path.includes('?') ? '&' : '?'}page=${page}`))
  const subIssues = await all(`${base}/sub_issues?per_page=100`)
  const comments = await all(`${base}/comments?per_page=100`)
  const main = await epicMainState({
    epicNumber: number,
    subIssues,
    timeline: n => all(`/repos/${repo}/issues/${n}/timeline?per_page=100`),
    pull: n => gh(`/repos/${repo}/pulls/${n}`),
    listByHead: n => all(`/repos/${repo}/pulls?head=${owner}:work-${n}&state=closed&per_page=100`)
  })
  const prFiles = []
  for (const p of main.prs) {
    prFiles.push(...(await all(`/repos/${repo}/pulls/${p.number}/files?per_page=100`)).map(f => f.filename))
  }
  const pending = pendingDetail({ labels, comments, subIssues, body: issue.body || '' })
  const d = decideAutoClose({
    state: issue.state, labels, subIssues, main, comments, prFiles,
    pendingSteps: pending.pending, pendingReason: pending.reason
  })
  const left = d.waiting.filter(w => !/^postmortem /.test(w))
  return { body: left.length ? `Verified — closing once: ${left.join(', ')}.` : 'Verified — closing now.', reason: d.reason }
}

/**
 * A verified epic closes once it is on main and its postmortem is posted (#3012). The close itself
 * happens in postmortem.yml's `auto-close` job (Harness App token, so the follow-up workflows run —
 * a close made with this job's GITHUB_TOKEN would start none, #572). Here: say what is left, then
 * dispatch postmortem.yml (the one event GITHUB_TOKEN may trigger); it writes a missing postmortem
 * and its auto-close job decides. If the note's reads fail, no note is posted but the dispatch still
 * runs, so the real close is never skipped (#5052).
 */
export async function handOffEpic({ gh, repo, number, issue, labels, dispatch, log = console }) {
  let reason = 'note skipped'
  try {
    const note = await verifiedNote({ gh, repo, number, issue, labels })
    reason = note.reason
    await gh(`/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: `<!-- pipeline-note -->\n${note.body}\n\n${PROV}` }) })
  } catch (err) {
    log.warn(`::warning::handle-test-reply: no verified note for #${number} — ${err.message}`)
  }
  await dispatch({ kind: 'dispatch', issue: number, workflow: 'postmortem.yml', inputs: { epic: String(number) } })
  log.log(`handle-test-reply: #${number} verified — ${reason}; postmortem.yml dispatched`)
}

const CLEARED_ON_OK = ['status:to-test', 'status:failed', 'status:blocked']

/**
 * Apply a decided test reply: labels, the follow-up fix task, the note, and (on `ok`) the hand-off.
 *   gh(path, init?) → parsed JSON · repo 'owner/name' · labels: the epic's current labels
 *   decision: an acting decideTestReply() result · handOff(labels) → the verified hand-off
 * An `ok` clears status:to-test, status:failed and status:blocked — the `ok` is the owner's answer (#5067).
 * A `not ok` leaves status:blocked alone. Removing a missing label is fine (`.catch`).
 */
export async function applyTestReply({ gh, repo, number, labels = [], decision, handOff }) {
  const base = `/repos/${repo}/issues/${number}`
  const del = label => Promise.resolve()
    .then(() => gh(`${base}/labels/${encodeURIComponent(label)}`, { method: 'DELETE' }))
    .catch(() => {})
  let child = null
  if (decision.result === 'not-ok') {
    const { title, body } = buildFailureIssue({ epicNumber: number, note: decision.note })
    child = await gh(`/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify({ title, body, labels: ['type:fix'] }) })
    await gh(`${base}/sub_issues`, { method: 'POST', body: JSON.stringify({ sub_issue_id: child.id }) })
    await del('status:to-test')
    await gh(`${base}/labels`, { method: 'POST', body: JSON.stringify({ labels: ['status:failed'] }) })
    await gh(`${base}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: `❌ Marked **failed**. Your note became a new task: #${child.number}\n\n${PROV}` })
    })
    return { child }
  }
  for (const label of CLEARED_ON_OK) await del(label)
  await gh(`${base}/labels`, { method: 'POST', body: JSON.stringify({ labels: ['status:verified'] }) })
  await gh(`${base}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body: `✅ Marked **verified** — thanks for testing.\n\n${PROV}` })
  })
  await handOff([...labels.filter(l => !CLEARED_ON_OK.includes(l)), 'status:verified'])
  return { child }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const token = process.env.GITHUB_TOKEN
  const number = Number(process.env.ISSUE_NUMBER)
  const REPO = process.env.DIGEST_REPO || 'FriendlyInternet/nuxt-crouton'
  const APPLY = process.env.APPLY === 'true'
  if (!token || !number) {
    console.error('handle-test-reply.mjs: GITHUB_TOKEN and ISSUE_NUMBER are required')
    process.exit(1)
  }
  const gh = async (path, init) => {
    const res = await fetch('https://api.github.com' + path, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'handle-test-reply',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {})
      }
    })
    if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}: ${await res.text()}`)
    return res.status === 204 ? null : res.json()
  }
  const base = `/repos/${REPO}/issues/${number}`
  const issue = await gh(base)
  const labels = (issue.labels || []).map(l => (typeof l === 'string' ? l : l.name))
  const handOff = async (currentLabels) => {
    const { handoffExec } = await import('./handoff-exec.mjs')
    await handOffEpic({ gh, repo: REPO, number, issue, labels: currentLabels, dispatch: handoffExec })
  }
  // Backfill: re-check an already-verified epic (CLOSE_VERIFIED=true, APPLY=true).
  if (process.env.CLOSE_VERIFIED === 'true' && labels.includes('status:verified') && issue.state === 'open') {
    if (APPLY) await handOff(labels)
    process.exit(0)
  }
  const d = decideTestReply({
    labels,
    body: process.env.COMMENT_BODY,
    association: process.env.COMMENT_AUTHOR_ASSOCIATION
  })
  if (!d.act) {
    console.log(`handle-test-reply: skip #${number} — ${d.reason}`)
    const outcome = skipOutcome(d)
    if (outcome && process.env.GITHUB_OUTPUT) (await import('node:fs')).appendFileSync(process.env.GITHUB_OUTPUT, `outcome=${outcome}\n`)
    process.exit(0)
  }
  const next = d.result === 'ok' ? 'status:verified' : 'status:failed'
  console.log(`handle-test-reply: #${number} ${d.result} → ${next}${APPLY ? '' : ' (dry-run)'}`)
  if (!APPLY) process.exit(0)

  const { child } = await applyTestReply({ gh, repo: REPO, number, labels, decision: d, handOff })
  if (child) console.log(`handle-test-reply: #${number} fix task #${child.number} created`)
}
