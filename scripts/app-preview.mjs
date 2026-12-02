#!/usr/bin/env node
/**
 * app-preview — one command to LOOK AT a change (#1777).
 *
 *   pnpm preview kassa
 *
 * Boots the app's dev server, seeds the demo content, mints a disposable review
 * login attached to the seeded review team (`reviewTeam` in deploy.config.json,
 * default `test1`, #4141), and prints the PREFILLED one-click
 * URL. The dev server stays in the foreground — Ctrl-C stops everything.
 *
 * Why this exists: an ordinary `packages/*` PR gets NO deploy preview by design
 * (scripts/deploy-detect.mjs matches only `apps/<app>/**` on a pull_request, unless
 * the PR carries the UI-sign-off marker — #2140), so the only way to see most
 * package changes was four manual steps — boot, seed, create a user, attach it to
 * the seeded team. Sessions skipped them and fell back on a stale fixed account
 * plus hand-written SQL test data.
 *
 * Deliberately reuses the deploy path's pieces rather than re-implementing them:
 * the app's own `db:seed` script (crouton-seed writes `.data/db/sqlite.db`, the
 * file `nuxt dev` reads — #1612), `seed-review-login.mjs` (real HTTP auth, so
 * better-auth hashes the password exactly like a signup) and its `buildLoginUrl`
 * (URL-encoding included). Same `reviewLogin.landing` key from deploy.config.json
 * as CI, so local and preview land on the same surface.
 *
 * Flags:
 *   --no-seed        skip the content seed (faster re-runs on an already-seeded DB)
 *   --no-login       skip minting the review login (just boot + seed)
 *   --email/--password/--landing   override the defaults
 */

import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { buildLoginUrl } from './seed-review-login.mjs'
import { teamForAppDir, DEFAULT_REVIEW_TEAM } from './review-team.mjs'

const APP_DIRS = ['apps', 'pocs']
// Deterministic + obviously disposable. Local-only: this account exists in a
// gitignored sqlite file on one laptop, so a fixed password is not a secret.
export const DEFAULT_EMAIL = 'review+local@example.com'
export const DEFAULT_PASSWORD = 'ReviewLocal2026' // gitleaks:allow — local throwaway login, never deployed (#2376)
const BOOT_TIMEOUT_MS = 180_000
// Nuxt prints its URL, then answers 503 while modules set up (a minute+ on a cold
// checkout); only a non-503 answer counts as ready, so a hot start still ends at once.
const READY_TIMEOUT_MS = 120_000
// NuxtHub creates + migrates `.data/db/sqlite.db` a moment after the URL answers on a
// brand-new app (#4538); the seed + login need that database.
const DB_TIMEOUT_MS = 60_000

function parseArgs(argv) {
  const out = { app: null, seed: true, login: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--no-seed') out.seed = false
    else if (a === '--no-login') out.login = false
    else if (a === '--email') out.email = argv[++i]
    else if (a === '--password') out.password = argv[++i]
    else if (a === '--landing') out.landing = argv[++i]
    else if (!a.startsWith('-')) out.app ||= a
  }
  return out
}

const log = msg => console.log(`\x1b[36m[preview]\x1b[0m ${msg}`)
const warn = msg => console.warn(`\x1b[33m[preview] ⚠\x1b[0m ${msg}`)

/** Locate <workspace>/<app> across the app-bearing workspaces. */
export function resolveApp(app, exists = existsSync) {
  for (const ws of APP_DIRS) {
    if (exists(`${ws}/${app}/package.json`)) return { workspace: ws, dir: `${ws}/${app}` }
  }
  return null
}

/** `reviewLogin.landing` from the app's deploy.config.json — the surface worth reviewing. */
export function readLanding(dir, read = p => readFileSync(p, 'utf8')) {
  try {
    return JSON.parse(read(`${dir}/deploy.config.json`)).reviewLogin?.landing || ''
  } catch {
    return ''
  }
}

/**
 * The `pnpm` argv that seeds `team` for `app` locally (#4141). The default team keeps the
 * app's own `db:seed` exactly as before. Another team runs `crouton-seed --db <db> --team`
 * with the db the app's `db:seed` (or the `pnpm db:seed:local` it delegates to) names; an
 * app whose script names no `--db` gets the flag passed through to `db:seed` instead.
 */
export function seedCommand(app, team, scripts = {}) {
  if (team === DEFAULT_REVIEW_TEAM) return ['--filter', app, 'db:seed']
  let script = scripts['db:seed'] || ''
  const delegate = /^pnpm (?:run )?(\S+)$/.exec(script.trim())
  if (delegate) script = scripts[delegate[1]] || ''
  const db = /crouton-seed\b.*?--db[= ](\S+)/.exec(script)?.[1]
  if (db) return ['--filter', app, 'exec', 'crouton-seed', '--db', db, '--team', team]
  return ['--filter', app, 'db:seed', '--team', team]
}

function readScripts(dir) {
  try { return JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).scripts || {} } catch { return {} }
}

/**
 * Poll `check` until it returns something truthy or the timeout elapses; resolves
 * to the last value either way, so the caller decides what a timeout means.
 * (One helper for the three waits here — the printed URL, then a non-503 answer,
 * then the migrated local database.)
 */
export async function waitFor(check, { timeoutMs, intervalMs, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const deadline = now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value || now() >= deadline) return value
    await sleep(intervalMs)
  }
}

/** First dev-server URL Nuxt prints. The port is per-app (devServer in nuxt.config). */
export function findDevUrl(chunk) {
  return chunk.match(/https?:\/\/localhost:\d+/)?.[0] || null
}

/**
 * The env for the dev spawn (#4081). crouton-auth throws without a BETTER_AUTH_SECRET,
 * so a checkout with neither an env var nor one in the app's `.env` (a fresh CI runner)
 * gets a throwaway secret for this run only. A `.env` secret is left alone: Nuxt's dotenv
 * never overrides an existing env var, so injecting would shadow the developer's own.
 * Returns `env` itself when nothing is injected; never mutates it.
 */
export function devSpawnEnv(env, dir, read = p => readFileSync(p, 'utf8'), makeSecret = () => randomBytes(32).toString('hex')) {
  if (env.BETTER_AUTH_SECRET) return env
  let dotenv = ''
  try { dotenv = read(`${dir}/.env`) } catch { dotenv = '' }
  if (/^[ \t]*(?:export[ \t]+)?BETTER_AUTH_SECRET[ \t]*=[ \t]*['"]?[^\s'"#]/m.test(dotenv)) return env
  return { ...env, BETTER_AUTH_SECRET: makeSecret() }
}

/**
 * A readiness check for `url` (#4538, #4734): ready means it answered with any status
 * but 503 (Nuxt's "Setting up modules" answer). A redirect counts (not followed), and
 * so does another 5xx — the app is up and its error shows in the dev log. A 503 or a
 * network error means not ready yet.
 */
export function makeReadyProbe(url, fetchImpl = fetch) {
  return () => fetchImpl(url, { redirect: 'manual' }).then(res => res.status !== 503).catch(() => false)
}

function openSqliteReadOnly(path) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  return new DatabaseSync(path, { readOnly: true })
}

/**
 * True once the local db at `path` exists and holds a `user` table — the sign NuxtHub
 * ran its migrations (it applies them in one pass at startup). Checks the file exists
 * first and opens it read-only, so the probe never creates or writes it. Never throws.
 */
export function isDbReady(path, { exists = existsSync, open = openSqliteReadOnly } = {}) {
  if (!exists(path)) return false
  let db
  try {
    db = open(path)
    return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='user'`).get()
  }
  catch {
    return false
  }
  finally {
    try { db?.close() } catch { /* already closed */ }
  }
}

/**
 * Which of the post-boot steps run. `dbReady` undefined means "not probed yet": the
 * caller asks once to learn `waitDb`, then again with the probe result.
 */
export function planSteps({ ready, dbReady, seed, login }) {
  if (ready === false || (!seed && !login)) return { waitDb: false, seed: false, login: false }
  if (dbReady === false) return { waitDb: true, seed: false, login: false }
  return { waitDb: true, seed: !!seed, login: !!login }
}

/** The closing message: the one-click block only when the login was made (#4538). */
export function loginSummary({ ok, dir, devUrl, loginUrl, landing, rerun }) {
  if (!ok) return `\n  \x1b[33mno review login was made\x1b[0m — re-run it with: ${rerun}\n`
  return `
  \x1b[32m\x1b[1m  ${dir} is up:\x1b[0m ${devUrl}

    \x1b[1mOne-click login\x1b[0m (prefilled, one click on Sign in):
    \x1b[36m${loginUrl}\x1b[0m
  ${landing ? `\n  Lands on: ${landing}` : ''}
    Ctrl-C to stop.
  `
}

function listApps() {
  return APP_DIRS.flatMap(ws => (existsSync(ws) ? readdirSync(ws) : []).filter(a => existsSync(`${ws}/${a}/package.json`)))
}

function resolveTarget(args) {
  if (!args.app) {
    console.error('Usage: pnpm preview <app> [--no-seed] [--no-login]\n')
    console.error(`Apps: ${listApps().join(', ')}`)
    process.exit(2)
  }
  const target = resolveApp(args.app)
  if (!target) {
    console.error(`No such app "${args.app}" — looked in ${APP_DIRS.map(w => `${w}/`).join(', ')}`)
    process.exit(2)
  }
  return target
}

// The seeded team the seed creates and the login joins (#4141). A local tool never
// refuses to boot: a resolve error warns and keeps the default team.
function resolveTeam(dir) {
  const resolved = teamForAppDir(dir)
  if (resolved.error) warn(`${resolved.error} — using ${DEFAULT_REVIEW_TEAM}.`)
  else if (resolved.warning) warn(resolved.warning)
  return resolved.error ? DEFAULT_REVIEW_TEAM : resolved.team
}

/** Spawn `pnpm dev` with full log passthrough; resolves to the URL it prints, or null. */
async function bootDev(args, target) {
  log(`booting ${target.dir}`)
  const devEnv = devSpawnEnv(process.env, target.dir)
  if (devEnv !== process.env) log('no BETTER_AUTH_SECRET set — using a throwaway one for this run')
  const dev = spawn('pnpm', ['--filter', args.app, 'dev'], { stdio: ['inherit', 'pipe', 'inherit'], env: devEnv })
  let devUrl = null

  const onExit = () => { if (!dev.killed) dev.kill('SIGTERM') }
  process.on('SIGINT', () => { onExit(); process.exit(0) })
  process.on('exit', onExit)

  dev.stdout.on('data', (buf) => {
    const chunk = buf.toString()
    process.stdout.write(chunk) // stay a normal dev server — full log passthrough
    if (!devUrl) devUrl = findDevUrl(chunk)
  })
  dev.on('exit', code => process.exit(code ?? 0))

  await waitFor(() => devUrl, { timeoutMs: BOOT_TIMEOUT_MS, intervalMs: 250 })
  return devUrl
}

/** Wait for a non-503 answer, then (when a step needs it) the migrated db; returns the plan. */
async function planAfterBoot(args, devUrl, dbPath) {
  // The app answers 503 while modules set up; only a non-503 answer is ready.
  const ready = !!(await waitFor(makeReadyProbe(devUrl), { timeoutMs: READY_TIMEOUT_MS, intervalMs: 500 }))
  const plan = planSteps({ ready, seed: args.seed, login: args.login })
  if (!ready && (args.seed || args.login)) {
    warn(`dev server still not ready after ${READY_TIMEOUT_MS / 1000}s — skipping seed + login.`)
  }
  if (!plan.waitDb) return plan

  // The seed + login need the DB dev creates + migrates on its first run.
  const dbReady = !!(await waitFor(() => isDbReady(dbPath), { timeoutMs: DB_TIMEOUT_MS, intervalMs: 500 }))
  if (!dbReady) {
    const missing = existsSync(dbPath) ? 'it has no `user` table (migrations have not run)' : 'the file does not exist'
    warn(`local database not ready after ${DB_TIMEOUT_MS / 1000}s — ${dbPath}: ${missing}. Skipping seed + login.`)
  }
  return planSteps({ ready, dbReady, seed: args.seed, login: args.login })
}

// ── 2. Seed the demo content (crouton-seed → .data/db/sqlite.db) ─────────────
// AFTER boot on purpose: the local seed needs the DB dev creates + migrates on
// its first run (crouton-cli asserts this and errors otherwise).
function runSeed(app, team, dir) {
  const seedArgv = seedCommand(app, team, readScripts(dir))
  log(`seeding demo content (team ${team}): pnpm ${seedArgv.join(' ')}`)
  try {
    execFileSync('pnpm', seedArgv, { stdio: 'inherit' })
  } catch {
    warn('db:seed failed (or the app has no db:seed) — continuing; the login below still works.')
  }
}

// ── 3. Mint the disposable review login ───────────────────────────────────────
function runLogin({ args, team, dir, devUrl, dbPath }) {
  const email = args.email || DEFAULT_EMAIL
  const password = args.password || DEFAULT_PASSWORD
  const loginArgv = [
    'scripts/seed-review-login.mjs',
    '--url', devUrl,
    '--email', email,
    '--password', password,
    '--seed-team', team,
    '--sqlite', dbPath
  ]
  log(`minting review login ${email}`)
  let loginOk = false
  try {
    // NODE_NO_WARNINGS: the local attach uses node:sqlite, which prints an
    // ExperimentalWarning that would be the loudest line in this output.
    execFileSync('node', loginArgv, { stdio: 'inherit', env: { ...process.env, NODE_NO_WARNINGS: '1' } })
    loginOk = true
  } catch {
    warn('review-login seed failed — see the output above.')
  }

  const landing = args.landing ?? readLanding(dir)
  const loginUrl = buildLoginUrl({ url: devUrl, email, password, landing })
  console.log(loginSummary({ ok: loginOk, dir, devUrl, loginUrl, landing, rerun: `node ${loginArgv.join(' ')}` }))
}

// One small function per step (#4538) — main only wires them in order.
async function main() {
  const args = parseArgs(process.argv.slice(2))
  const target = resolveTarget(args)
  const team = resolveTeam(target.dir)

  // ── 1. Boot dev, wait for the URL it prints, then for the app + db ──────────
  const devUrl = await bootDev(args, target)
  if (!devUrl) {
    warn(`no dev URL after ${BOOT_TIMEOUT_MS / 1000}s — leaving the server running, skipping seed + login.`)
    return
  }
  const dbPath = `${target.dir}/.data/db/sqlite.db`
  const plan = await planAfterBoot(args, devUrl, dbPath)
  if (plan.seed) runSeed(args.app, team, target.dir)
  if (plan.login) runLogin({ args, team, dir: target.dir, devUrl, dbPath })
}

// Import-safe: the helpers above are unit-tested, so booting only happens as a CLI.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main()
