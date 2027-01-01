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
 * the same `crouton-seed --db <wrangler d1 name> --team <team>` call the staging
 * deploy makes (deploy-app.yml), honouring `"seed": false` in deploy.config.json
 * (crouton-seed writes `.data/db/sqlite.db`, the file `nuxt dev` reads — #1612, #6009),
 * `seed-review-login.mjs` (real HTTP auth, so
 * better-auth hashes the password exactly like a signup) and its `buildLoginUrl`
 * (URL-encoding included). Same `reviewLogin.landing` key from deploy.config.json
 * as CI, so local and preview land on the same surface.
 *
 * Before booting it builds the shared packages when a declared `dist/` target is
 * missing (a fresh clone, #6009). It never reports success silently: the closing
 * summary always says whether example content was loaded (and why not), and which
 * team the login actually joined.
 *
 * Flags:
 *   --no-seed        skip the content seed (faster re-runs on an already-seeded DB)
 *   --no-login       skip minting the review login (just boot + seed)
 *   --email/--password/--landing   override the defaults
 *   --check          check-and-stop mode (#6102): starts from an empty local database —
 *                    deletes only `<app>/.data/db/sqlite.db*` (the tracked
 *                    `.data/db/migrations/` copies are left alone) — runs boot, migrations,
 *                    seed and login, then stops the whole dev-server process group by
 *                    itself. Exits 0 only when every stage worked; the last stdout line is
 *                    one JSON object `{ app, ok, seconds, stage, reason }`. The housekeeping
 *                    report runs it for every app (scripts/app-start-report.mjs).
 */

import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { buildLoginUrl } from './seed-review-login.mjs'
import { teamForAppDir, DEFAULT_REVIEW_TEAM } from './review-team.mjs'
import { parseJsonc, resolveDb } from './lib/wrangler-d1.mjs'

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
  const out = { app: null, seed: true, login: true, check: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--no-seed') out.seed = false
    else if (a === '--check') out.check = true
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
 * How to seed `team` for `app` locally (#6009): the same `crouton-seed --db <name> --team`
 * call the staging deploy makes, for every team. The db name is the top-level
 * `d1_databases[0].database_name` of the app's wrangler.jsonc (what `resolveAppDb(app,
 * 'prod')` reads; locally it is only a label). Returns `{ argv }` (pnpm args) or
 * `{ skip: reason }` — `"seed": false` in deploy.config.json, no `@fyit/crouton-cli`
 * dependency, or no D1 database. Pure: the reader is injected.
 */
export function seedCommand(app, team, { dir, read = p => readFileSync(p, 'utf8') } = {}) {
  let deploy = null
  try { deploy = JSON.parse(read(`${dir}/deploy.config.json`)) } catch { deploy = null }
  if (deploy?.seed === false) return { skip: 'opted out' }

  let pkg = {}
  try { pkg = JSON.parse(read(`${dir}/package.json`)) } catch { pkg = {} }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  if (!deps['@fyit/crouton-cli']) return { skip: 'no @fyit/crouton-cli dependency' }

  let config
  try { config = parseJsonc(read(`${dir}/wrangler.jsonc`)) } catch { return { skip: 'no D1 database: no wrangler.jsonc' } }
  let name
  try { name = resolveDb(config, app, 'prod').name } catch { return { skip: 'no D1 database in wrangler.jsonc' } }
  return { argv: ['--filter', app, 'exec', 'crouton-seed', '--db', name, '--team', team] }
}

/** One closing-summary line saying whether example content was loaded, and why not (#6009). */
export function seedSummary(result) {
  if (!result) return ''
  if (result.notRun) return 'example content: not seeded this run (--no-seed)'
  if (result.ok) return `example content: loaded (team ${result.team})`
  return `\x1b[33mno example content\x1b[0m: ${result.reason}`
}

/**
 * The team the review login really joined, read from seed-review-login.mjs's stdout (#6009).
 * Every fallback path ends with `created team "<name>"` (so it is checked first, even after
 * an attach line); the seeded-team success path prints `set seeded team active for the session.`
 */
export function loginTeamFromOutput(stdout, expectedTeam) {
  const created = /created team "([^"]+)"/.exec(stdout || '')
  if (created) return { team: created[1], seeded: false }
  if ((stdout || '').includes('set seeded team active for the session.')) return { team: expectedTeam, seeded: true }
  return { team: null, seeded: false }
}

function joinedLine(joined, expectedTeam) {
  if (!joined) return ''
  if (joined.seeded) return `login team: ${joined.team}`
  if (joined.team) return `\x1b[33mlogin is in a new empty team "${joined.team}", not ${expectedTeam}\x1b[0m — the example content is not visible to it`
  return '\x1b[33mlogin team: unknown\x1b[0m — check the output above'
}

const DIST_TARGET = /^(\.\/)?dist\//

function stringsIn(value) {
  if (typeof value === 'string') return [value]
  if (value && typeof value === 'object') return Object.values(value).flatMap(stringsIn)
  return []
}

/**
 * The `packages/<p>/<target>` paths a shared package declares (non-wildcard `dist/` strings in
 * `main`, `exports`, `bin`) that are missing — i.e. packages that still need `build:packages`
 * (#6009). A package with no such target (crouton-flow) is ignored. Pure: fs is injected.
 * Known limit: an outdated `dist` counts as built.
 */
export function packagesNeedingBuild({ root = '.', readdir = readdirSync, read = p => readFileSync(p, 'utf8'), exists = existsSync } = {}) {
  let names = []
  try { names = readdir(`${root}/packages`) } catch { return [] }
  const missing = []
  for (const name of names) {
    let pkg
    try { pkg = JSON.parse(read(`${root}/packages/${name}/package.json`)) } catch { continue }
    const targets = new Set([pkg.main, pkg.exports, pkg.bin].flatMap(stringsIn).filter(t => DIST_TARGET.test(t) && !t.includes('*')))
    for (const t of targets) {
      const path = `${root}/packages/${name}/${t.replace(/^\.\//, '')}`
      if (!exists(path)) missing.push(path)
    }
  }
  return missing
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

/**
 * The closing message: the one-click block only when the login was made (#4538), plus
 * the seed result and the team the login joined in every branch (#6009).
 */
export function loginSummary({ ok, dir, devUrl, loginUrl, landing, rerun, seed, joined, expectedTeam }) {
  const seedLine = seedSummary(seed)
  if (!ok) return `\n  \x1b[33mno review login was made\x1b[0m — re-run it with: ${rerun}\n${seedLine ? `  ${seedLine}\n` : ''}`
  const extra = [seedLine, joinedLine(joined, expectedTeam)].filter(Boolean).map(l => `\n    ${l}`).join('')
  return `
  \x1b[32m\x1b[1m  ${dir} is up:\x1b[0m ${devUrl}
${extra}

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
    console.error('Usage: pnpm preview <app> [--no-seed] [--no-login] [--check]\n')
    console.error('  --check  start from an empty local database (deletes only <app>/.data/db/sqlite.db*), stop by itself,')
    console.error('           exit 0 only when boot, migrations, seed and login all worked; last stdout line is one JSON object\n')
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
  const cmd = seedCommand(app, team, { dir })
  if (cmd.skip) {
    log(`not seeding: ${cmd.skip}`)
    return { ok: false, reason: cmd.skip }
  }
  log(`seeding demo content (team ${team}): pnpm ${cmd.argv.join(' ')}`)
  try {
    execFileSync('pnpm', cmd.argv, { stdio: 'inherit' })
    return { ok: true, team }
  } catch (e) {
    warn('crouton-seed failed — continuing; the login below still works.')
    return { ok: false, reason: `crouton-seed failed (exit ${e?.status ?? '?'})` }
  }
}

// ── 0. Build the shared packages on a fresh clone (#6009) ────────────────────
// Known limit: an outdated dist counts as built — only a missing target triggers it.
function ensurePackagesBuilt() {
  if (packagesNeedingBuild().length === 0) return
  log('shared packages are not built yet, building them (about 2 minutes)')
  const res = spawnSync('pnpm', ['build:packages'], { stdio: 'inherit' })
  if (res.status !== 0) {
    warn(`pnpm build:packages failed (exit ${res.status ?? 1}) — stopping.`)
    process.exit(res.status ?? 1)
  }
}

// ── 3. Mint the disposable review login ───────────────────────────────────────
/** Run seed-review-login.mjs; returns `{ exitCode, stdout, email, password, loginArgv }`. */
function mintLogin({ args, team, devUrl, dbPath }) {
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
  let exitCode = 0
  let out = ''
  try {
    // NODE_NO_WARNINGS: the local attach uses node:sqlite, which prints an
    // ExperimentalWarning that would be the loudest line in this output.
    // stdout is captured (then echoed) to learn which team the login joined (#6009);
    // warnings go to stderr and still stream live.
    out = execFileSync('node', loginArgv, { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } })
    process.stdout.write(out)
  } catch (e) {
    exitCode = e?.status ?? 1
    out = e?.stdout ?? ''
    if (out) process.stdout.write(String(out))
    warn('review-login seed failed — see the output above.')
  }
  return { exitCode, stdout: String(out), email, password, loginArgv }
}

function runLogin({ args, team, dir, devUrl, dbPath, seed }) {
  const { exitCode, stdout, email, password, loginArgv } = mintLogin({ args, team, devUrl, dbPath })
  const joined = loginTeamFromOutput(stdout, team)

  const landing = args.landing ?? readLanding(dir)
  const loginUrl = buildLoginUrl({ url: devUrl, email, password, landing })
  console.log(loginSummary({ ok: exitCode === 0, dir, devUrl, loginUrl, landing, rerun: `node ${loginArgv.join(' ')}`, seed, joined, expectedTeam: team }))
}

// ── --check: start on an empty database, verify every stage, stop by itself (#6102) ──

/** The local NuxtHub db files of an app (`sqlite.db`, `-wal`, `-shm`) — nothing else under `.data/`. */
export function localDbFiles(dir, readdir = readdirSync) {
  let names = []
  try { names = readdir(`${dir}/.data/db`) } catch { return [] }
  return names.filter(n => /^sqlite\.db/.test(n)).map(n => `${dir}/.data/db/${n}`)
}

// Both nitro formats seen here: `[error] [nitro] RollupError: …` (#6084) and `[nitro] ERROR …`.
const BUILD_ERROR = /\[error\]\s*\[nitro\]|\[nitro\]\s*ERROR/i
export const isBuildErrorLine = line => BUILD_ERROR.test(line)
export const isMigrationErrorLine = line => /Failed to apply migration/.test(line)

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const stripAnsi = s => s.replace(ANSI, '')

/** Why the boot failed: the 5xx body's JSON `message`, else the last nitro build-error line. */
export function bootReason({ body, status, logLines = [] }) {
  try {
    const message = JSON.parse(body)?.message
    if (message) return String(message)
  } catch { /* not JSON */ }
  const last = logLines.findLast(isBuildErrorLine)
  if (last) return last.trim()
  return status ? `answered HTTP ${status}` : 'never answered'
}

function bootFailed({ answered, status, logLines }) {
  return !answered || status >= 500 || logLines.some(isBuildErrorLine)
}

function migrationFailure({ logLines, dbReady }) {
  const line = logLines.find(isMigrationErrorLine)
  if (line) return line.trim()
  if (dbReady === false) return 'the local database never got its `user` table (migrations did not run)'
  return null
}

function loginFailure(login, expectedTeam) {
  if (!login) return 'the login was not attempted'
  if (login.exitCode !== 0) return `the login script exited ${login.exitCode}`
  const { team } = loginTeamFromOutput(login.stdout, expectedTeam)
  if (team !== expectedTeam) return team ? `the login joined team "${team}", not ${expectedTeam}` : `the login did not say which team it joined (expected ${expectedTeam})`
  return null
}

/**
 * The check's verdict: `{ ok, stage, reason }`, the first failing stage wins, in the order
 * boot → migrations → seed → login. Pure.
 */
export function checkVerdict({ answered, status, body, logLines = [], dbReady, seed, seedOptOut, login, expectedTeam }) {
  if (bootFailed({ answered, status, logLines })) return { ok: false, stage: 'boot', reason: bootReason({ body, status, logLines }) }
  const migration = migrationFailure({ logLines, dbReady })
  if (migration) return { ok: false, stage: 'migrations', reason: migration }
  if (!seedOptOut && seed?.ok !== true) return { ok: false, stage: 'seed', reason: seed?.reason || 'no example content' }
  const loginProblem = loginFailure(login, expectedTeam)
  if (loginProblem) return { ok: false, stage: 'login', reason: loginProblem }
  return { ok: true, stage: null, reason: null }
}

/** The last stdout line of a check: exactly `{ app, ok, seconds, stage, reason }`. */
export function resultLine({ app, ok, seconds, stage, reason }) {
  return JSON.stringify({ app, ok: !!ok, seconds, stage: ok ? null : (stage ?? null), reason: ok ? null : (reason ?? null) })
}

function groupAlive(pid) {
  try { process.kill(-pid, 0); return true } catch { return false }
}

/** Stop a detached child's whole process group: SIGTERM, wait up to `graceMs`, then SIGKILL. */
export async function stopGroup(child, { graceMs = 5000 } = {}) {
  const pid = child?.pid
  if (!pid) return
  try { process.kill(-pid, 'SIGTERM') } catch { return }
  const gone = await waitFor(() => !groupAlive(pid), { timeoutMs: graceMs, intervalMs: 100 })
  if (!gone) {
    try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ }
    await waitFor(() => !groupAlive(pid), { timeoutMs: 2000, intervalMs: 50 })
  }
}

/**
 * A detached child does not die with our terminal, so a hang-up, Ctrl-C, a CI timeout's
 * SIGTERM or any exit of ours kills its whole group (SIGKILL; a gone group is ignored).
 */
export function installStopHandlers(child) {
  const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL') } catch { /* already gone */ } }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { killGroup(); process.exit(1) })
  process.on('exit', killGroup)
  return killGroup
}

const TAIL_LINES = 200

/** Echo a stream and keep its lines: the last TAIL_LINES, plus every error line. */
function collectLines(stream, echo, state) {
  let rest = ''
  stream.on('data', (buf) => {
    const chunk = buf.toString()
    echo.write(chunk)
    if (!state.devUrl) state.devUrl = findDevUrl(chunk)
    const parts = (rest + chunk).split('\n')
    rest = parts.pop()
    for (const raw of parts) keepLine(state, stripAnsi(raw))
  })
  stream.on('end', () => { if (rest) keepLine(state, stripAnsi(rest)) })
}

function keepLine(state, line) {
  state.tail.push(line)
  if (state.tail.length > TAIL_LINES) state.tail.shift()
  if (isBuildErrorLine(line) || isMigrationErrorLine(line)) state.errors.push(line)
}

/** Spawn `pnpm dev` in its own process group with both streams piped (and echoed). */
function bootCheck(app, target) {
  log(`booting ${target.dir} (check mode)`)
  const env = devSpawnEnv(process.env, target.dir)
  const child = spawn('pnpm', ['--filter', app, 'dev'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env })
  const state = { child, devUrl: null, exited: false, tail: [], errors: [] }
  installStopHandlers(child)
  child.on('exit', () => { state.exited = true })
  collectLines(child.stdout, process.stdout, state)
  collectLines(child.stderr, process.stderr, state)
  return state
}

const buildBroke = state => state.exited || state.errors.some(isBuildErrorLine)

function emptyLocalDb(dir) {
  const files = localDbFiles(dir)
  for (const f of files) rmSync(f, { force: true })
  log(files.length ? `empty local database: removed ${files.join(', ')}` : 'empty local database: there was none')
}

/** One request to learn what the app really answers (dev answers a 5xx with JSON `{ message }`). */
async function probeAnswer(url) {
  try {
    const res = await fetch(url, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) })
    return { status: res.status, body: await res.text() }
  } catch {
    return { status: null, body: '' }
  }
}

/** Boot → ready → one answer → db; each wait ends early on a build error or a dead server. */
async function waitStages(state) {
  await waitFor(() => state.devUrl || buildBroke(state), { timeoutMs: BOOT_TIMEOUT_MS, intervalMs: 250 })
  if (!state.devUrl || buildBroke(state)) return { answered: false }
  const probe = makeReadyProbe(state.devUrl)
  const ready = await waitFor(async () => (await probe()) || buildBroke(state), { timeoutMs: READY_TIMEOUT_MS, intervalMs: 500 })
  if (!ready || buildBroke(state)) return { answered: false }
  const { status, body } = await probeAnswer(state.devUrl)
  return { answered: status !== null, status, body }
}

async function waitDb(state, dbPath) {
  const stop = () => isDbReady(dbPath) || buildBroke(state) || state.errors.some(isMigrationErrorLine)
  await waitFor(stop, { timeoutMs: DB_TIMEOUT_MS, intervalMs: 500 })
  return isDbReady(dbPath)
}

/** Seed + login, only when the app answered and its db is migrated. */
async function checkSteps({ app, team, target, state, boot, args }) {
  const dbPath = `${target.dir}/.data/db/sqlite.db`
  if (!boot.answered || boot.status >= 500) return {}
  const dbReady = await waitDb(state, dbPath)
  if (!dbReady) return { dbReady }
  const seedOptOut = seedCommand(app, team, { dir: target.dir }).skip === 'opted out'
  const seed = runSeed(app, team, target.dir)
  const login = mintLogin({ args, team, devUrl: state.devUrl, dbPath })
  return { dbReady, seed, seedOptOut, login }
}

function readGitignore() {
  try { return readFileSync('.gitignore', 'utf8') } catch { return null }
}

// NuxtHub may append a line to the root .gitignore on boot; a check leaves the tree clean.
function restoreGitignore(before) {
  if (before === null || readGitignore() === before) return
  writeFileSync('.gitignore', before)
  log('restored the root .gitignore (the boot had changed it)')
}

async function stopAndDrain(state) {
  await stopGroup(state.child)
  // Let the pipes flush, so an error printed on the way down still becomes the reason.
  await Promise.race([new Promise(r => state.child.once('close', r)), new Promise(r => setTimeout(r, 3000))])
  state.child.stdout.destroy()
  state.child.stderr.destroy()
}

/** `--check` — every stage runs regardless of --no-seed/--no-login; only wires the helpers above. */
async function runCheck(args, target, team) {
  const started = Date.now()
  const gitignore = readGitignore()
  emptyLocalDb(target.dir)
  const state = bootCheck(args.app, target)
  const boot = await waitStages(state)
  const steps = await checkSteps({ app: args.app, team, target, state, boot, args })
  await stopAndDrain(state)
  restoreGitignore(gitignore)
  const verdict = checkVerdict({ ...boot, ...steps, logLines: state.errors, expectedTeam: team })
  const seconds = Math.round((Date.now() - started) / 1000)
  if (!verdict.ok) warn(`check failed at ${verdict.stage}: ${verdict.reason}`)
  console.log(resultLine({ app: args.app, seconds, ...verdict }))
  process.exit(verdict.ok ? 0 : 1)
}

// One small function per step (#4538) — main only wires them in order.
async function main() {
  const args = parseArgs(process.argv.slice(2))
  const target = resolveTarget(args)
  const team = resolveTeam(target.dir)
  ensurePackagesBuilt()
  if (args.check) return runCheck(args, target, team)

  // ── 1. Boot dev, wait for the URL it prints, then for the app + db ──────────
  const devUrl = await bootDev(args, target)
  if (!devUrl) {
    warn(`no dev URL after ${BOOT_TIMEOUT_MS / 1000}s — leaving the server running, skipping seed + login.`)
    return
  }
  const dbPath = `${target.dir}/.data/db/sqlite.db`
  const plan = await planAfterBoot(args, devUrl, dbPath)
  let seed
  if (!args.seed) seed = { notRun: true }
  else if (plan.seed) seed = runSeed(args.app, team, target.dir)
  else seed = { ok: false, reason: 'local database not ready' }
  if (plan.login) runLogin({ args, team, dir: target.dir, devUrl, dbPath, seed })
  else console.log(`\n  ${seedSummary(seed)}\n`)
}

// Import-safe: the helpers above are unit-tested, so booting only happens as a CLI.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main()
