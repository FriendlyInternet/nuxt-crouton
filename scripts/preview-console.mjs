#!/usr/bin/env node
// What did this PR's preview say in the browser console? (#4855). The fix bot runs this in a step BEFORE the
// diagnose agent, so the Cloudflare token stays in that one step and never reaches the agent; the agent only reads
// the printed lines. Same read as the status Worker's /api/status/logs — the pure code is shared in
// scripts/lib/cf-logs-core.mjs. Bare node: imports only that file and node: builtins.
//
//   node scripts/preview-console.mjs <app> <pr> [--level log|info|warn|error] [--minutes N] [--limit N]
//
// Env: STATUS_CF_LOGS_TOKEN (Workers Observability: Read) + CLOUDFLARE_ACCOUNT_ID. Prints one JSON object per
// browser entry (newest first) or one plain line saying why there are none. Never throws; always exits 0.
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { LOGS_LIMIT, MAX_MINUTES, buildLogsQuery, cfErrorText, mapLogsResponse, scrub, workerNameFor } from './lib/cf-logs-core.mjs'

const APP_RE = /^[a-z0-9-]+$/
const PR_RE = /^[1-9]\d*$/
const LEVELS = ['log', 'info', 'warn', 'error']
const MARKER_RE = /<!--\s*deploy-staging:([^\s>]+)\s*-->/g
export const NO_TOKEN = 'no Cloudflare logs token (STATUS_CF_LOGS_TOKEN / CLOUDFLARE_ACCOUNT_ID not set) — no browser entries read'

/**
 * The apps previewed on a PR: the `<!-- deploy-staging:<app> -->` markers deploy-app.yml posts as github-actions[bot].
 * Markers by anyone else, or with a name outside [a-z0-9-], are ignored. Sorted, no duplicates.
 * @param {Array<{ body?: string | null, user?: { login?: string } | null }>} comments
 * @returns {string[]}
 */
export function previewAppsFrom(comments) {
  const apps = new Set()
  for (const c of comments || []) {
    if (c?.user?.login !== 'github-actions[bot]') continue
    for (const m of String(c.body || '').matchAll(MARKER_RE)) {
      if (APP_RE.test(m[1])) apps.add(m[1])
    }
  }
  return [...apps].sort()
}

/** @param {unknown} v @param {number} lo @param {number} hi @param {number} fallback */
function clamp(v, lo, hi, fallback) {
  const n = Number(v)
  if (v === undefined || v === null || v === '' || !Number.isFinite(n)) return fallback
  return Math.min(hi, Math.max(lo, Math.round(n)))
}

/**
 * One PR preview's browser-console entries as output lines. Never throws.
 * @param {{ app: string, pr: string | number, level?: string, minutes?: number, limit?: number,
 *   env: Record<string, string | undefined>, fetch: typeof globalThis.fetch, now?: number }} opts
 * @returns {Promise<string[]>}
 */
export async function previewConsole({ app, pr, level, minutes = 120, limit = 50, env, fetch, now = Date.now() }) {
  if (typeof app !== 'string' || !APP_RE.test(app)) return [`bad app: ${app}`]
  const prText = String(pr)
  if (!PR_RE.test(prText)) return [`bad pr: ${pr}`]
  if (level !== undefined && level !== '' && !LEVELS.includes(level)) return [`bad level: ${level}`]
  const token = env?.STATUS_CF_LOGS_TOKEN || ''
  const account = env?.CLOUDFLARE_ACCOUNT_ID || ''
  if (!token || !account) return [NO_TOKEN]
  const mins = clamp(minutes, 1, MAX_MINUTES, 120)
  const max = clamp(limit, 1, LOGS_LIMIT, 50)
  const worker = /** @type {string} */ (workerNameFor(app, `pr${prText}`))
  try {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(buildLogsQuery({ worker, level: level || undefined, from: now - mins * 60_000, to: now, limit: max }))
    })
    const json = await res.json()
    const { entries, error } = mapLogsResponse(json)
    if (error) return [`cloudflare error: ${scrub(error, token)}`]
    if (!entries.length) return [`no browser entries for ${worker} in the last ${mins} minutes`]
    return entries.slice(0, max).map(entry => JSON.stringify({ app, ...entry }))
  } catch (e) {
    return [`cloudflare error: ${scrub(cfErrorText(e), token)}`]
  }
}

async function main() {
  let values = {}
  let positionals = []
  try {
    ({ values, positionals } = parseArgs({
      allowPositionals: true,
      options: { level: { type: 'string' }, minutes: { type: 'string' }, limit: { type: 'string' } }
    }))
  } catch (e) {
    console.log(`bad arguments: ${e instanceof Error ? e.message : String(e)}`)
    return
  }
  const [app, pr] = positionals
  const lines = await previewConsole({
    app: app ?? '',
    pr: pr ?? '',
    level: values.level,
    minutes: clamp(values.minutes, 1, MAX_MINUTES, 120),
    limit: clamp(values.limit, 1, LOGS_LIMIT, 50),
    env: process.env,
    fetch: globalThis.fetch
  })
  for (const line of lines) console.log(line)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => console.log(`preview-console failed: ${e instanceof Error ? e.message : String(e)}`)).finally(() => { process.exitCode = 0 })
}
