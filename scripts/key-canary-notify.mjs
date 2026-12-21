#!/usr/bin/env node
/**
 * key-canary-notify.mjs (#5503) — one delivered mail per change, never silence, never hourly spam.
 *
 * WHY: the key check now runs every hour (pi-key-canary.yml). The old workflow steps edited the
 * standing issue first and mailed after (with `curl` without `-f`, green when the mail settings
 * were missing), so a failed mail was never retried — and an hourly run would have mailed the same
 * "limit reached" 24 times a day. This script owns that decision so the workflow only calls it.
 *
 * THE RULE: each key's state is reduced to a `stateKey` ('ok', 'limit:seven_day',
 * 'near-limit:seven_day', 'auth', 'dry', 'error', 'missing-token' — the percentage is never part
 * of it) and saved in a hidden marker in the standing issue's body. A mail is due when a key's
 * stateKey changes, EXCEPT a step down from a limit to near-limit (saved, no mail) and a change to
 * ok. Mail FIRST, save AFTER: a failed mail (non-2xx, or mail settings missing) exits 1 before the
 * issue is touched, so the state isn't saved and the next hour retries. All ok → close the issue
 * (no mail). A missing or broken result never closes anything.
 *
 * PURE CORE + THIN CLI: `node scripts/key-canary-notify.mjs canary.json`
 *   env: GH_TOKEN, REPO, RESEND_API_KEY, EMAIL_FROM, EMAIL_TO, RUN_URL
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isAlerting } from './provider-key-canary.mjs'

export const MARKER = '<!-- provider-key-canary -->'
const STATE_RE = /<!-- provider-key-canary-state: (\{[^\n]*?\}) -->/
// gh prints a bot author as `app/<slug>`; the REST API as `<slug>[bot]`. Accept both spellings.
const BOT_LOGINS = new Set(['github-actions[bot]', 'app/github-actions'])

/** A result → its saved state. A non-alerting result (an HTTP key's transient error, unconfigured) reads as ok. */
export function stateKey(r) {
  if (!r || !isAlerting(r)) return 'ok'
  if (r.state === 'limit' || r.state === 'near-limit') return `${r.state}:${r.limit || 'unknown'}`
  return r.state
}

export function readMarker(body) {
  const m = String(body || '').match(STATE_RE)
  if (!m) return null
  try {
    const j = JSON.parse(m[1])
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null
  } catch {
    return null
  }
}

export function writeMarker(states) {
  return `<!-- provider-key-canary-state: ${JSON.stringify(states)} -->`
}

/** The open issue that is ours: carries the marker AND was opened by the workflow's bot. */
export function pickStandingIssue(issues) {
  return (issues || []).find((i) => String(i?.body || '').includes(MARKER) && BOT_LOGINS.has(i?.author?.login)) || null
}

const WINDOW = { seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet', five_hour: '5-hour' }
const windowName = (l) => WINDOW[l] || (l && l !== 'unknown' ? l : 'plan')

const resetsText = (r) => (r.resets ? ` — resets ${r.resets}` : '')
const usedText = (r) => (typeof r.percent === 'number' ? `${r.percent}% used` : 'nearly used')
const errorCause = (r) => r.cause || (/can't tell/.test(r.detail || '') ? '' : r.detail || '')

const SUBSCRIPTION_TEXT = {
  limit: (r) => `Claude subscription: ${windowName(r.limit)} limit reached${resetsText(r)}`,
  'near-limit': (r) => `Claude subscription: ${windowName(r.limit)} limit ${usedText(r)}${resetsText(r)}`,
  'missing-token': () => 'CLAUDE_CODE_OAUTH_TOKEN is not set — every pi run needs it',
  auth: () => 'Claude subscription: the token was refused — mint a new one with `claude setup-token` and update the repo secret',
  error: (r) => `Claude subscription: the check can't tell whether the subscription works${errorCause(r) ? ` (${errorCause(r)})` : ''}`,
}

const KEY_TEXT = {
  dry: (r) => `${r.id} API key: credit balance too low — top up`,
  auth: (r) => `${r.id} API key: refused — check the secret`,
}

/** One plain line per alerting result. */
export function describe(r) {
  const isSub = r.kind === 'subscription' || r.id === 'claude-subscription'
  const table = isSub ? SUBSCRIPTION_TEXT : KEY_TEXT
  if (Object.hasOwn(table, r.state)) return table[r.state](r)
  return `${r.id}: ${r.state}${r.detail ? ` (${r.detail})` : ''}`
}

function render(summary, newStates, runUrl) {
  const lines = summary.results.filter(isAlerting).map((r) => `- ${describe(r)}`)
  const detail = JSON.stringify(summary.results, null, 2)
  const body = [
    MARKER,
    writeMarker(newStates),
    '> 🤖 **pi.dev harness** · agent pipeline (CI) · _provider key check (#1327, #5503)_',
    '',
    '**A key the pipeline runs on needs attention:**',
    '',
    ...lines,
    '',
    'The check runs every hour and mails once per change. This issue closes by itself when every key is healthy again.',
    '',
    '<details><summary>check results</summary>',
    '',
    '```json',
    detail,
    '```',
    '</details>',
    '',
    runUrl ? `🔗 ${runUrl}` : '',
  ].join('\n')
  const first = summary.results.filter(isAlerting).map(describe)[0] || 'a key needs attention'
  const subject = `🔑 ${first}`
  const text = [...lines.map((l) => l.slice(2)), '', runUrl ? `Run: ${runUrl}` : ''].join('\n').trim()
  return { body, subject, text }
}

/**
 * PURE. `prevStates` is the saved marker of the open standing issue ({} when it has none), or
 * null when no issue is open. → { action: 'mail'|'update'|'close'|'none'|'refuse', newStates, subject, text, body }
 */
export function decide(prevStates, summary, { runUrl = '' } = {}) {
  if (!summary || typeof summary !== 'object' || !Array.isArray(summary.results)) {
    return { action: 'refuse', reason: 'the check result is missing or broken — nothing was closed' }
  }
  const newStates = {}
  for (const r of summary.results) if (r?.id) newStates[r.id] = stateKey(r)
  const allOk = Object.values(newStates).every((s) => s === 'ok')
  if (allOk) return { action: prevStates ? 'close' : 'none', newStates }
  const prev = prevStates || {}
  const mailDue = Object.entries(newStates).some(([id, now]) => {
    const was = prev[id] || 'ok'
    if (now === was || now === 'ok') return false
    if (was.startsWith('limit:') && now.startsWith('near-limit:')) return false
    return true
  })
  return { action: mailDue ? 'mail' : 'update', newStates, ...render(summary, newStates, runUrl) }
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function defaultGh(args, env) {
  return execFileSync('gh', args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'] })
}

const HEADER = '> 🤖 **pi.dev harness** · agent pipeline (CI) · _provider key check_'
const NOT_SAVED = 'the state is not saved, so the next hour tries again.'

function loadSummary(readFile, path) {
  try {
    return JSON.parse(readFile(path))
  } catch {
    return null
  }
}

/** Send the mail. → null when Resend accepted it, else the reason it was not sent. */
async function sendMail(d, env, fetchFn) {
  const { RESEND_API_KEY: key, EMAIL_FROM: from, EMAIL_TO: to } = env
  if (!key || !from || !to) return 'RESEND_API_KEY / RESEND_FROM / DIGEST_REPORT_EMAIL not set — the alert was not mailed'
  try {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: to.split(',').map((s) => s.trim()).filter(Boolean), subject: d.subject, text: d.text }),
    })
    return res?.ok ? null : `mail send answered HTTP ${res?.status}`
  } catch (e) {
    return `mail send failed (${e.message})`
  }
}

// One handler per decision. Each gets { d, issue, run, repo, env, fetchFn } and returns the exit code.
const ACTIONS = {
  refuse: ({ d }) => {
    console.error(`::error::${d.reason}`)
    return 1
  },
  none: () => 0,
  close: ({ issue, run, repo, env }) => {
    const link = env.RUN_URL ? `\n\n🔗 ${env.RUN_URL}` : ''
    run(['issue', 'comment', String(issue.number), ...repo, '--body', `${HEADER}\n\nEvery key is healthy again. Closing.${link}`])
    run(['issue', 'close', String(issue.number), ...repo])
    return 0
  },
  // Mail FIRST; only a delivered mail saves the new state on the issue.
  mail: async ({ d, issue, run, repo, env, fetchFn }) => {
    const failed = await sendMail(d, env, fetchFn)
    if (failed) {
      console.error(`::error::${failed} — ${NOT_SAVED}`)
      return 1
    }
    if (!issue) {
      run(['issue', 'create', ...repo, '--title', '🔑 Provider key check: a key the pipeline runs on needs attention', '--body', d.body])
      return 0
    }
    run(['issue', 'edit', String(issue.number), ...repo, '--body', d.body])
    run(['issue', 'comment', String(issue.number), ...repo, '--body', `${HEADER}\n\nChanged, mailed: ${d.subject.replace(/^🔑 /, '')}`])
    return 0
  },
  // Nothing new to say — refresh the body (saves e.g. a limit → near-limit step), no comment.
  update: ({ d, issue, run, repo }) => {
    run(['issue', 'edit', String(issue.number), ...repo, '--body', d.body])
    return 0
  },
}

/** Exit code. Injected `gh(args)`, `fetch`, `readFile` and `env` keep it testable. */
export async function main(argv, { gh, fetch: fetchFn = globalThis.fetch, readFile = (p) => readFileSync(p, 'utf8'), env = process.env, log = console.log } = {}) {
  const run = gh || ((args) => defaultGh(args, env))
  const repo = env.REPO ? ['-R', env.REPO] : []
  const summary = loadSummary(readFile, argv[0])
  const issues = JSON.parse(run(['issue', 'list', ...repo, '--state', 'open', '--search', `"${MARKER}" in:body`, '--json', 'number,body,author', '--limit', '50']) || '[]')
  const issue = pickStandingIssue(issues)
  const prev = issue ? readMarker(issue.body) || {} : null
  const d = decide(prev, summary, { runUrl: env.RUN_URL || '' })
  log(`key-canary-notify: ${d.action} ${JSON.stringify(d.newStates || {})}`)
  return ACTIONS[d.action]({ d, issue, run, repo, env, fetchFn })
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exit(await main(process.argv.slice(2)))
}
