#!/usr/bin/env node
/**
 * app-start-report — does every app still start and sign in? (#6102)
 *
 *   node scripts/app-start-report.mjs --json --out app-start-report.json
 *
 * Runs `pnpm preview <app> --check` (scripts/app-preview.mjs) for every `apps/*` and `pocs/*`
 * that has a `nuxt.config.ts` and a real `d1_databases` entry in its wrangler.jsonc, one after
 * the other, and writes the report file up front (every app "not checked") and again after
 * EACH app — so a step that runs out of time still leaves a readable report. Report-only: a
 * broken app does not fail this script; only a report that could not run (zero apps found)
 * exits non-zero. Read by the housekeeping digest (gather.mjs via APP_START_REPORT_FILE,
 * rendered by renderStartLines below).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseJsonc } from './lib/wrangler-d1.mjs'

const APP_DIRS = ['apps', 'pocs']
const PER_APP_TIMEOUT_MS = 8 * 60_000
const PREVIEW = fileURLToPath(new URL('./app-preview.mjs', import.meta.url))

function hasDatabase(config) {
  return Array.isArray(config?.d1_databases) && config.d1_databases.some(d => d?.database_name)
}

/** Why `dir` cannot be checked, or null when it can. */
function skipReason(dir, { exists, read }) {
  if (!exists(`${dir}/nuxt.config.ts`)) return 'no nuxt.config.ts'
  let text
  try { text = read(`${dir}/wrangler.jsonc`) } catch { return 'no wrangler.jsonc' }
  let config
  try { config = parseJsonc(text) } catch { return 'wrangler.jsonc does not parse' }
  return hasDatabase(config) ? null : 'no D1 database'
}

/**
 * Every app folder (with a package.json) under apps/ and pocs/: `{ app, dir }` when it is
 * checked, `{ app, skipped: reason }` when not. Pure: fs is injected.
 */
export function discoverStartApps(root, { readdir = readdirSync, exists = existsSync, read = p => readFileSync(p, 'utf8') } = {}) {
  const out = []
  for (const ws of APP_DIRS) {
    let names = []
    try { names = [...readdir(`${root}/${ws}`)].sort() } catch { names = [] }
    for (const app of names) {
      const dir = `${root}/${ws}/${app}`
      if (!exists(`${dir}/package.json`)) continue
      const skipped = skipReason(dir, { exists, read })
      out.push(skipped ? { app, skipped } : { app, dir })
    }
  }
  return out
}

/** The check's last non-empty stdout line, parsed; throws when it is not the JSON result. */
export function parseCheckOutput(app, stdout) {
  const last = String(stdout || '').trim().split('\n').pop() || ''
  let parsed
  try { parsed = JSON.parse(last) } catch { parsed = null }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.ok !== 'boolean') {
    throw new Error(`the check printed no result line (last line: ${last.slice(0, 200) || 'empty'})`)
  }
  return { ...parsed, app }
}

async function checkOne(app, runOne) {
  try {
    return parseCheckOutput(app, await runOne(app))
  } catch (e) {
    return { app, ok: false, seconds: null, stage: 'check', reason: e?.message || String(e) }
  }
}

/**
 * Run `runOne(app)` (→ the check's stdout) for every checkable app, one after the other;
 * `write(results)` once up front and once after each app. Zero checkable apps → throws.
 */
export async function runReport(apps, { runOne, write }) {
  const checkable = apps.filter(a => !a.skipped)
  if (!checkable.length) throw new Error('found no app with a database to check — ran from the wrong directory?')
  const results = apps.map(a => (a.skipped ? { app: a.app, skipped: a.skipped } : { app: a.app, stage: 'not checked' }))
  write(results)
  for (const a of checkable) {
    results[results.findIndex(r => r.app === a.app && r.stage === 'not checked')] = await checkOne(a.app, runOne)
    write(results)
  }
  return results
}

/** The real check: `node scripts/app-preview.mjs <app> --check`, capped at 8 minutes. */
export function defaultRunOne(app) {
  const res = spawnSync('node', [PREVIEW, app, '--check'], {
    timeout: PER_APP_TIMEOUT_MS,
    killSignal: 'SIGTERM',
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024
  })
  if (res.stdout) process.stdout.write(res.stdout)
  if (res.error?.code === 'ETIMEDOUT') throw new Error(`no result after ${PER_APP_TIMEOUT_MS / 60_000} min`)
  if (res.error) throw res.error
  return res.stdout
}

// ── Reading + rendering (used by .claude/skills/housekeeping) ────────────────

export function readStartReport(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { error: 'report could not run — see the "Apps start and sign in" step log' }
  }
}

const COULD_NOT_RUN = '⚠️ The app start check could not run this time — see the "Apps start and sign in" step in the workflow log.'
const secs = r => (typeof r.seconds === 'number' ? ` (${r.seconds}s)` : '')

/** The digest lines: failing apps first, then not-checked ones, the fine ones, and ALWAYS the counts. */
export function renderStartLines(report) {
  if (!report) return null
  if (report.error || !Array.isArray(report)) return [COULD_NOT_RUN]
  const failing = report.filter(r => r.ok === false)
  const notChecked = report.filter(r => r.stage === 'not checked')
  const fine = report.filter(r => r.ok === true)
  const skipped = report.filter(r => r.skipped)
  const lines = [
    ...failing.map(r => `- \`${r.app}\` — 🔴 ${r.stage}: ${r.reason}${secs(r)}`),
    ...notChecked.map(r => `- \`${r.app}\` — ⏸ not checked (the step ran out of time before it)`)
  ]
  if (fine.length) lines.push(`- 🟢 start and sign in: ${fine.map(r => `\`${r.app}\`${secs(r)}`).join(', ')}`)
  const skippedList = skipped.length ? ` (${skipped.map(r => `${r.app}: ${r.skipped}`).join('; ')})` : ''
  lines.push(`${failing.length + fine.length} checked, ${fine.length} fine, ${skipped.length} skipped${skippedList}`)
  return lines
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = { json: false, out: null }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') out.json = true
    else if (argv[i] === '--out') out.out = argv[++i]
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const write = results => { if (args.out) writeFileSync(args.out, `${JSON.stringify(results, null, 2)}\n`) }
  let results
  try {
    results = await runReport(discoverStartApps('.'), { runOne: defaultRunOne, write })
  } catch (e) {
    console.error(`app-start-report: ${e?.message || e}`)
    process.exit(1)
  }
  console.log(`\n${renderStartLines(results).join('\n')}`)
  if (args.json && !args.out) console.log(JSON.stringify(results, null, 2))
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main()
