#!/usr/bin/env node
// `check-log` label → one comment with that visit's browser-console errors and warnings (#5334, step 3 of #5159).
// The label router runs this in its own step, so the Cloudflare token stays here and no model is called. It reads the
// ticket's newest log line (packages/crouton-feedback/src/runtime/shared/logLine.mjs), asks Cloudflare once per level
// for that visit's entries, posts or updates ONE `<!-- check-log -->` comment, then removes the label and reads the
// labels back. Bare node: imports only cf-logs-core.mjs, the log-line file and node: builtins.
//
//   node scripts/check-log.mjs <issue>
//
// Env: GH_TOKEN (Harness App token), GITHUB_REPOSITORY, STATUS_CF_LOGS_TOKEN + CLOUDFLARE_ACCOUNT_ID.
// Public-ticket rule: only counts for info/log; only error and warn text, inside a ```text fence it cannot leave
// (backtick runs → ', newlines → ⏎), so page text can't mention anyone. Never throws; the CLI always exits 0.
import { pathToFileURL } from 'node:url'
import { LOGS_LIMIT, buildLogsQuery, cfErrorText, mapLogsResponse, scrub, workerNameFor } from './lib/cf-logs-core.mjs'
import { parseLogLine } from '../packages/crouton-feedback/src/runtime/shared/logLine.mjs'

export const MARKER = '<!-- check-log -->'
export const LABEL = 'check-log'
/** Cloudflare is asked in this order, one query each, so one busy level can't hide another behind the 200 cap. */
export const QUERY_LEVELS = /** @type {const} */ (['error', 'warn', 'info', 'log'])
export const MAX_LINES = 20
export const MAX_LINE = 300
const MARGIN_MS = 60_000

export const NO_LOG_LINE = 'No log line on this ticket, nothing to fetch.'
export const NO_TOKEN = 'No Cloudflare logs token on this run, nothing fetched.'
export const NO_ENTRIES = 'No console entries for that visit (older than 7 days, or nothing logged).'

/**
 * The comment's last line: what to ask a chat for the full log (#5341). app/key/session were validated by parseLogLine
 * (APP_RE / KEY_RE / SESSION_RE), so no backtick can get in.
 * @param {{ app: string, key: string, session: string }} line
 */
export function lastLine({ app, key, session }) {
  const where = key === 'staging' ? 'staging' : `pr: ${key.replace(/^pr/, '')}`
  return `Full log: ask a chat for \`read_console_logs\` — app \`${app}\`, ${where}, session \`${session}\`.`
}

/** @typedef {import('./lib/cf-logs-core.mjs').LogEntry} LogEntry */
/** @typedef {{ app: string, key: string, session: string, from: number, to: number }} LogLine */
/** @typedef {{ status: number, ok: boolean, json: any }} GhAnswer */
/** @typedef {(path: string, opts?: { method?: string, body?: unknown }) => Promise<GhAnswer>} Gh */

/**
 * Page text made safe for one line inside a ```text fence: newlines → ⏎, every backtick run → '.
 * @param {string} s
 */
const fenceSafe = s => String(s).replace(/\r?\n/g, ' ⏎ ').replace(/`+/g, "'")

/**
 * One output line per entry, cut at MAX_LINE characters.
 * @param {LogEntry} e
 */
export function entryLine(e) {
  const line = `[${e.level}] ${fenceSafe(e.path)} · ${fenceSafe(e.msg)}${e.repeat > 1 ? ` (×${e.repeat})` : ''}`
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line
}

/**
 * Error entries then warn entries, each newest first, one per level+msg+path (the newest kept), at most MAX_LINES.
 * @param {LogEntry[]} errors
 * @param {LogEntry[]} warns
 * @returns {LogEntry[]}
 */
export function pickLines(errors, warns) {
  const seen = new Set()
  /** @type {LogEntry[]} */
  const out = []
  for (const list of [errors, warns]) {
    for (const e of [...list].sort((a, b) => b.t - a.t)) {
      const k = JSON.stringify([e.level, e.msg, e.path])
      if (seen.has(k)) continue
      seen.add(k)
      out.push(e)
    }
  }
  return out.slice(0, MAX_LINES)
}

/**
 * The comment body for a visit's entries per level.
 * @param {{ app: string, key: string, session: string }} line
 * @param {Record<string, LogEntry[]>} byLevel
 */
export function renderComment(line, byLevel) {
  const total = QUERY_LEVELS.reduce((n, l) => n + (byLevel[l]?.length || 0), 0)
  if (!total) return `${MARKER}\n${NO_ENTRIES}`
  const count = (/** @type {string} */ l) => {
    const n = byLevel[l]?.length || 0
    return n >= LOGS_LIMIT ? `${LOGS_LIMIT}+` : String(n)
  }
  const lines = pickLines(byLevel.error || [], byLevel.warn || []).map(entryLine)
  const out = [
    MARKER,
    `### Console log: \`${line.app}\` · \`${line.key}\` · visit \`${line.session}\``,
    '',
    QUERY_LEVELS.map(l => `${l} ${count(l)}`).join(' · '),
    ''
  ]
  if (lines.length) out.push('```text', ...lines, '```', '')
  out.push(lastLine(line))
  return out.join('\n')
}

/** @param {{ body?: string | null } | null | undefined} c */
const isMine = c => String(c?.body || '').includes(MARKER)

/**
 * The newest log line on the ticket: comments newest first (skipping this script's own), then the issue body.
 * @param {{ body?: string | null }} issue
 * @param {Array<{ body?: string | null }>} comments oldest first, as GitHub lists them
 * @returns {LogLine | null}
 */
export function findLogLine(issue, comments) {
  const sources = [...comments].reverse().filter(c => !isMine(c)).map(c => c?.body)
  sources.push(issue?.body)
  for (const body of sources) {
    const { data } = parseLogLine(body)
    if (data) return data
  }
  return null
}

/** @param {{ json: () => Promise<unknown> }} res */
async function jsonOf(res) {
  try {
    return await res.json()
  } catch {
    return null
  }
}

/**
 * One Cloudflare query for one level → its entries, or an error text.
 * @param {string} level
 * @param {LogLine} line
 * @param {{ token: string, account: string, fetch: typeof globalThis.fetch }} cf
 * @returns {Promise<{ entries: LogEntry[], error: string | null }>}
 */
async function queryLevel(level, line, { token, account, fetch }) {
  const worker = /** @type {string} */ (workerNameFor(line.app, line.key))
  try {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(buildLogsQuery({ worker, level, session: line.session, from: line.from - MARGIN_MS, to: line.to + MARGIN_MS, limit: LOGS_LIMIT }))
    })
    const mapped = mapLogsResponse(await jsonOf(res))
    if (mapped.error) return mapped
    return res.ok ? mapped : { entries: [], error: `HTTP ${res.status}` }
  } catch (e) {
    return { entries: [], error: cfErrorText(e) }
  }
}

/**
 * Asks Cloudflare once per level (always four calls). The entries per level, or the first error (token scrubbed).
 * @param {LogLine} line
 * @param {{ token: string, account: string, fetch: typeof globalThis.fetch }} cf
 * @returns {Promise<{ byLevel: Record<string, LogEntry[]> | null, error: string | null }>}
 */
async function readVisit(line, cf) {
  /** @type {Record<string, LogEntry[]>} */
  const byLevel = {}
  /** @type {string[]} */
  const errors = []
  for (const level of QUERY_LEVELS) {
    const { entries, error } = await queryLevel(level, line, cf)
    if (error) errors.push(error)
    byLevel[level] = entries
  }
  return errors.length ? { byLevel: null, error: scrub(errors[0], cf.token) } : { byLevel, error: null }
}

/**
 * The comment text for this ticket.
 * @param {LogLine | null} line
 * @param {Record<string, string | undefined>} env
 * @param {typeof globalThis.fetch} fetch
 */
async function composeBody(line, env, fetch) {
  if (!line) return `${MARKER}\n${NO_LOG_LINE}`
  const token = env.STATUS_CF_LOGS_TOKEN || ''
  const account = env.CLOUDFLARE_ACCOUNT_ID || ''
  if (!token || !account) return `${MARKER}\n${NO_TOKEN}`
  const { byLevel, error } = await readVisit(line, { token, account, fetch })
  return byLevel ? renderComment(line, byLevel) : `${MARKER}\nCloudflare error: ${error}`
}

/**
 * A tiny GitHub REST client over the given fetch.
 * @param {typeof globalThis.fetch} fetch
 * @param {string} token
 * @returns {Gh}
 */
function githubClient(fetch, token) {
  return async (path, opts = {}) => {
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'crouton-check-log', 'content-type': 'application/json' }
    const init = opts.body ? { method: opts.method, headers, body: JSON.stringify(opts.body) } : { method: opts.method || 'GET', headers }
    const res = await fetch(`https://api.github.com${path}`, init)
    return { status: res.status, ok: res.ok, json: await jsonOf(res) }
  }
}

/**
 * The issue and all its comments (oldest first), or an error text.
 * @param {Gh} gh
 * @param {string} base `/repos/<repo>/issues/<n>`
 * @returns {Promise<{ issue: any, comments: any[], error: string | null }>}
 */
async function readTicket(gh, base) {
  const iss = await gh(base)
  if (!iss.ok) return { issue: null, comments: [], error: `reading the issue failed: HTTP ${iss.status}` }
  const comments = []
  for (let page = 1; ; page++) {
    const r = await gh(`${base}/comments?per_page=100&page=${page}`)
    if (!r.ok || !Array.isArray(r.json)) return { issue: null, comments: [], error: `reading the comments failed: HTTP ${r.status}` }
    comments.push(...r.json)
    if (r.json.length < 100) return { issue: iss.json || {}, comments, error: null }
  }
}

/** `/repos/o/r/issues/7` → `#7`. @param {string} base */
const issueRef = base => `#${base.split('/').pop()}`

/**
 * PATCH this script's newest comment, or POST a new one. One log line.
 * @param {Gh} gh
 * @param {string} repoName
 * @param {string} base
 * @param {Array<{ id: number, body?: string | null }>} comments
 * @param {string} body
 */
async function saveComment(gh, repoName, base, comments, body) {
  const mine = [...comments].reverse().find(isMine)
  const saved = mine
    ? await gh(`/repos/${repoName}/issues/comments/${mine.id}`, { method: 'PATCH', body: { body } })
    : await gh(`${base}/comments`, { method: 'POST', body: { body } })
  if (!saved.ok) return `::warning::check-log: saving the comment failed: HTTP ${saved.status}`
  return `check-log: ${mine ? 'updated' : 'posted'} the comment on ${issueRef(base)}`
}

/**
 * Takes the label off (a 404 is fine), then reads the labels back. Warning lines only.
 * @param {Gh} gh
 * @param {string} base
 * @returns {Promise<string[]>}
 */
async function removeLabel(gh, base) {
  const out = []
  const del = await gh(`${base}/labels/${LABEL}`, { method: 'DELETE' })
  if (!del.ok && del.status !== 404) out.push(`::warning::check-log: removing the label failed: HTTP ${del.status}`)
  const labels = await gh(`${base}/labels`)
  const names = Array.isArray(labels.json) ? labels.json.map((/** @type {any} */ l) => l?.name) : [LABEL]
  if (names.includes(LABEL)) out.push(`::warning::check-log: the ${LABEL} label is still on ${issueRef(base)}`)
  return out
}

/**
 * Issue number, repo and GitHub token, or a reason they are unusable.
 * @param {string | number} issue
 * @param {string | undefined} repo
 * @param {Record<string, string | undefined>} env
 */
function setup(issue, repo, env) {
  const n = String(issue)
  const repoName = repo || env.GITHUB_REPOSITORY || ''
  const token = env.GH_TOKEN || ''
  if (!/^[1-9]\d*$/.test(n)) return { error: `bad issue number: ${issue}` }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repoName) || !token) return { error: 'GH_TOKEN or GITHUB_REPOSITORY missing, nothing done' }
  return { error: null, repoName, token, base: `/repos/${repoName}/issues/${n}` }
}

/**
 * The whole run. Never throws; returns the comment it wrote (or null) and the lines it printed.
 * @param {{ issue: string | number, repo?: string, env: Record<string, string | undefined>, fetch: typeof globalThis.fetch }} opts
 * @returns {Promise<{ body: string | null, log: string[] }>}
 */
export async function checkLog({ issue, repo, env = {}, fetch }) {
  const s = setup(issue, repo, env)
  if (s.error !== null) return { body: null, log: [`::warning::check-log: ${s.error}`] }
  const { repoName, token, base } = /** @type {{ repoName: string, token: string, base: string }} */ (s)
  const hide = (/** @type {unknown} */ text) => scrub(scrub(String(text), token), env.STATUS_CF_LOGS_TOKEN || '')
  const gh = githubClient(fetch, token)
  /** @type {string | null} */
  let body = null
  try {
    const ticket = await readTicket(gh, base)
    if (ticket.error) return { body: null, log: [`::warning::check-log: ${hide(ticket.error)}`] }
    body = await composeBody(findLogLine(ticket.issue, ticket.comments), env, fetch)
    const saved = await saveComment(gh, repoName, base, ticket.comments, body)
    return { body, log: [saved, ...(await removeLabel(gh, base))] }
  } catch (e) {
    return { body, log: [`::warning::check-log: GitHub API failed: ${hide(e instanceof Error ? e.message : e)}`] }
  }
}

async function main() {
  const { log } = await checkLog({ issue: process.argv[2] || '', env: process.env, fetch: globalThis.fetch })
  for (const l of log) console.log(l)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => console.log(`::warning::check-log: ${e instanceof Error ? e.message : e}`)).finally(() => process.exit(0))
}
