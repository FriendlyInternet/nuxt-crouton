#!/usr/bin/env node
/**
 * teardown-app.mjs — delete a crouton app's Cloudflare resources (Worker + D1 + KV + R2, then
 * checks the address).
 *
 * The inverse of a `/deploy` bootstrap: where deploy auto-provisions a Worker and
 * its D1 + KV, this removes them. It's the destructive half of the `/remove-app`
 * skill — the part the interactive agent CANNOT do (no Cloudflare creds), so it
 * runs in CI via teardown-app.yml (same pattern as db-clone.yml).
 *
 *   node scripts/teardown-app.mjs --app library-catalog --scope staging --dry-run
 *   node scripts/teardown-app.mjs --app library-catalog --scope staging
 *   node scripts/teardown-app.mjs --app velo --scope both --confirm velo   # prod guarded
 *
 * Scope → which env's resources to remove:
 *   staging  → Worker <name>-staging, D1 <name>-staging-db, KV <name>-staging-kv
 *   prod     → Worker <name>,         D1 <name>-db,         KV <name>-kv
 *   both     → both of the above (prod half is guarded — see below)
 *
 * Resource names come from the app's wrangler.jsonc when it still exists; once the
 * code is deleted they come from the last commit that had that FILE (git history,
 * #2864, #5897). Staging names come from `env.staging` when present (POCs too), and
 * deploy.config.json `"collab": true` adds the live-sync Worker + D1. Only if no
 * history exists do they fall back to the crouton naming CONVENTION above — and that
 * is flagged loudly. Such a never-in-repo site's staging scope also gets the guessed file
 * bucket (<name>-staging-blob), address (<name>.pmcp.dev) and live-sync Worker + D1, each
 * tried under its usual name and reported like any other part (#5989).
 *
 * Safety (#2864): every D1 is exported (`wrangler d1 export`) BEFORE anything is
 * deleted — if an export fails, nothing is deleted. After deleting, each resource is
 * looked up again by exact name; anything still there is "NOT DELETED" and the exit
 * code is non-zero. A bucket Cloudflare refuses to delete (e.g. not empty) is `left`, an
 * address that still serves after the Worker is gone is `left`, and finding nothing at all
 * under the planned names is a failure too (#5901) — a green no-op is how a removed site kept
 * serving. `--results <file>` writes the outcome as JSON for the PR comment
 * (scripts/teardown-report.mjs).
 *
 * Guardrails (mirror db-clone's prod guard):
 *   - `--dry-run` prints the planned wrangler commands and exits WITHOUT invoking
 *     wrangler (needs no Cloudflare credentials) — always run this first.
 *   - Deleting a PROD scope requires a typed confirmation: pass --confirm <name>
 *     (must equal the prod worker name) or the prod half aborts. `pocs/` apps have
 *     no prod scope by convention, so staging teardown is the safe default.
 *
 * A real run needs CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN in the env (the
 * same token the deploy workflows use — Workers Scripts/D1/KV Edit).
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { spawnSync } from 'node:child_process'
import { findWranglerConfig, isAlreadyGone, parseJsonc, runWrangler } from './lib/wrangler-d1.mjs'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolveScope, readLastVersion } from './lib/teardown-names.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------

const FLAGS = { '--dry-run': 'dryRun', '--yes': 'yes', '-y': 'yes', '--help': 'help', '-h': 'help' }
const VALUES = { '--app': 'app', '--scope': 'scope', '--confirm': 'confirm', '--backup-dir': 'backupDir', '--results': 'results' }

function parseArgs(argv) {
  const out = { dryRun: false, yes: false, scope: 'staging' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const [flag, inline] = a.split(/=(.*)/s, 2)
    if (FLAGS[a]) out[FLAGS[a]] = true
    else if (VALUES[flag]) out[VALUES[flag]] = inline ?? argv[++i]
    else {
      console.error(`Unknown argument: ${a}`)
      out.help = true
    }
  }
  return out
}

const HELP = `teardown-app — delete a crouton app's Cloudflare resources (Worker + D1 + KV + R2, then check the address)

Usage:
  node scripts/teardown-app.mjs --app <name> --scope <staging|prod|both> [--dry-run] [--confirm <name>]

Options:
  --app <name>      App to tear down (matches its wrangler.jsonc name / crouton naming convention)
  --scope <scope>   Which env's resources to delete: staging (default) | prod | both
  --dry-run         Print the planned wrangler deletes and exit; touches nothing, needs no creds
  --confirm <name>  Required to delete a PROD scope: must equal the prod worker name
  --backup-dir <d>  Where D1 exports are written before deletion (default: teardown-backups)
  --results <file>  Write what happened per part as JSON (for the PR comment); not on --dry-run
  --yes, -y         Skip the typed prod confirmation (still only for explicit prod teardown)
  -h, --help        Show this help

Examples:
  node scripts/teardown-app.mjs --app library-catalog --scope staging --dry-run
  node scripts/teardown-app.mjs --app library-catalog --scope staging
  node scripts/teardown-app.mjs --app velo --scope both --confirm velo
`

const SCOPES = new Set(['staging', 'prod', 'both'])

// ---------------------------------------------------------------------------
// resolve resources
// ---------------------------------------------------------------------------

/** Read an app's parsed wrangler.jsonc, or null if its code is already gone. */
function loadWrangler(app) {
  const p = findWranglerConfig(app, repoRoot)
  if (!p) return null
  try {
    return parseJsonc(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** Parsed JSON file, or null when missing/unparseable. */
function loadJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Is `app` a POC or a launched app? (#1894)
 *
 * It matters because a POC has no production counterpart: it has ONE deploy and no prod guard.
 * That deploy goes through deploy-app.yml with `wrangler deploy --env staging`, so a POC whose
 * config has an `env.staging` block runs as Worker `<name>-staging` with that block's names
 * (#5897). Only a config WITHOUT `env.staging` (bookmark-stash, #1894) deployed at the base
 * name. Resolving the wrong one targets a worker that never existed, so the teardown silently
 * no-ops and the site keeps serving — see scripts/lib/teardown-names.mjs.
 *
 * Pure — the caller supplies the facts. A live directory outranks history (a promoted POC's old
 * history says `pocs/`); `historyKind` is what survives once the code is gone (#2864), read from
 * the path of the app's last commit — never from labels.yml. Unknown stays UNKNOWN and is
 * treated conservatively.
 */
export function detectAppKind({ hasPocDir = false, hasAppDir = false, historyKind = null } = {}) {
  if (hasAppDir) return 'app'
  if (hasPocDir) return 'poc'
  if (historyKind === 'app' || historyKind === 'poc') return historyKind
  return 'unknown'
}

const KIND_DIRS = [['poc', 'pocs'], ['app', 'apps']]

/**
 * Find the app's last life in git history (#2864): the newest commit touching `pocs/<app>/` or
 * `apps/<app>/` gives the kind; wrangler.jsonc and deploy.config.json are each read from the
 * last commit that touched THAT FILE (#5897 — the folder's last commit may not have).
 * `git(args)` returns stdout or throws — injectable.
 * Returns { kind, sha, path, config, deployConfig } (null when absent/unparseable) or null.
 */
export function findAppHistory(app, git) {
  let best = null
  for (const [kind, dir] of KIND_DIRS) {
    const prefix = `${dir}/${app}/`
    let out = ''
    try { out = git(['log', '-1', '--format=%H %ct', '--', prefix]).trim() } catch { continue }
    if (!out) continue
    const [sha, ts] = out.split(' ')
    if (!best || Number(ts) > best.ts) best = { kind, sha, ts: Number(ts), dir }
  }
  if (!best) return null
  const path = `${best.dir}/${app}/wrangler.jsonc`
  const parse = (fn, text) => {
    if (text == null) return null
    try { return fn(text) } catch { return null }
  }
  const config = parse(parseJsonc, readLastVersion(path, git))
  const deployConfig = parse(JSON.parse, readLastVersion(`${best.dir}/${app}/deploy.config.json`, git))
  return { kind: best.kind, sha: best.sha, path, config, deployConfig }
}

const gitInRepo = args => {
  const r = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed`)
  return r.stdout
}

/** Which envs a scope actually expands to. A POC has one deploy, whatever was asked for. */
export function plannedEnvs(kind, scope) {
  if (kind === 'poc') return ['staging']
  return scope === 'both' ? ['staging', 'prod'] : [scope]
}

/**
 * Does this teardown need the typed prod confirmation? A POC has no production to protect, so
 * demanding one there teaches an operator to type prod confirmations as routine — which is the
 * guard defeated. Anything not positively identified as a POC keeps the guard (fail closed).
 */
export function needsProdGuard(kind, scope) {
  if (kind === 'poc') return false
  return scope === 'prod' || scope === 'both'
}

/**
 * Resolve the names for one env scope — lives in scripts/lib/teardown-names.mjs so the manual
 * teardown and the auto-removal plan share ONE rule (#5897). Re-exported for existing imports.
 */
export { resolveScope }

// ---------------------------------------------------------------------------
// wrangler wrappers (tolerant — a missing resource is reported, not fatal)
// ---------------------------------------------------------------------------

const wrangler = (args, opts) => runWrangler(args, { cwd: repoRoot, ...opts })

function printCmd(args) {
  console.log(`    $ npx wrangler ${args.join(' ')}`)
}

/** Run a delete, treating "doesn't exist" as a no-op so reruns are idempotent. */
function tryDelete(label, args, run = wrangler, log = console) {
  try {
    run(args)
    log.log(`    ✓ deleted ${label}`)
    return 'deleted'
  } catch (err) {
    const msg = String(err.message || '')
    if (isAlreadyGone(msg)) {
      log.log(`    – ${label} not found`)
      return 'absent'
    }
    log.error(`    ✗ failed to delete ${label}: ${msg}`)
    return 'failed'
  }
}

/**
 * The useful line of a wrangler error: the one carrying Cloudflare's `[code: …]`, else the last
 * non-blank line that is not the generic "wrangler exited …" wrapper.
 */
export function errorReason(msg) {
  const lines = String(msg ?? '').split('\n').map(l => l.replace(/^[✘\s]*(\[ERROR\]\s*)?/, '').trim()).filter(Boolean)
  return lines.find(l => /\[code: \d+\]/.test(l))
    ?? lines.filter(l => !/^wrangler exited with code/.test(l)).at(-1)
    ?? lines[0]
    ?? 'unknown error'
}

/**
 * Delete one R2 bucket (#5901). Gone already → absent; any other refusal (most often "not empty
 * [code: 10008]") → left, with Cloudflare's reason and how to finish by hand.
 */
export function deleteBucket(b, run = wrangler, log = console) {
  try {
    run(['r2', 'bucket', 'delete', b])
    log.log(`    ✓ deleted bucket ${b}`)
    return { status: 'deleted' }
  } catch (err) {
    const msg = String(err.message || '')
    if (isAlreadyGone(msg)) {
      log.log(`    – bucket ${b} not found`)
      return { status: 'absent' }
    }
    const reason = `Cloudflare refused: ${errorReason(msg)} — empty it, then wrangler r2 bucket delete ${b}`
    log.error(`    ✗ bucket ${b} left: ${reason}`)
    return { status: 'left', reason }
  }
}

/** HTTP status of one GET (no redirects followed), 0 when nothing answers. */
export function probeAddress(url) {
  const r = spawnSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '15', url], { encoding: 'utf8' })
  return Number(String(r.stdout ?? '').trim()) || 0
}

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

const serves = code => code >= 200 && code < 400

/**
 * Does the app's address still serve once its Worker is gone? Custom-domain removal can lag the
 * Worker delete, so try up to `tries` times, stopping at the first non-serving answer.
 * `guessed` (#5989): the address came from the naming convention, not a config, so a site that
 * still serves may be someone else's — the reason says so.
 */
export function checkAddress(pattern, workerStatus, { probe = probeAddress, wait = sleepSync, tries = 3, log = console, guessed = false } = {}) {
  const host = String(pattern).replace(/\/.*$/, '')
  if (host.startsWith('*')) {
    log.error(`    ! address ${host}: wildcard route — check by hand`)
    return { type: 'address', name: host, status: 'left', reason: 'wildcard route — check by hand' }
  }
  let code = 0
  for (let i = 0; i < tries; i++) {
    if (i > 0) wait(10_000)
    code = probe(`https://${host}`)
    if (!serves(code)) break
  }
  if (serves(code)) {
    const reason = guessed
      ? `still serves (HTTP ${code}) — this address was a guess and may belong to another site: check in Cloudflare which Worker holds it before you remove anything`
      : `still serves (HTTP ${code}) — some Worker still holds this address: Cloudflare → Workers & Pages → Domains, remove ${host}`
    log.error(`    ✗ address ${host} ${reason}`)
    return { type: 'address', name: host, status: 'left', reason }
  }
  const status = workerStatus === 'deleted' ? 'deleted' : 'absent'
  log.log(`    ✓ address ${host} no longer serves (HTTP ${code || 'no answer'})`)
  return { type: 'address', name: host, status }
}

/**
 * The one verdict on a teardown (#5901): anything failed, not deleted or left is bad, and finding
 * NOTHING under the planned names is a failure too — it means the names were wrong, not that the
 * app is gone. Pure.
 */
export function teardownVerdict({ aborted = null, results = [] } = {}) {
  const bad = results.filter(r => ['failed', 'not-deleted', 'left'].includes(r.status)).length
  const nothingFound = !aborted && results.every(r => r.status === 'absent')
  const ok = !aborted && !bad && !nothingFound
  return { ok, nothingFound, bad, exitCode: ok ? 0 : 1 }
}

/** Exact-title KV lookup (case-insensitive, never a prefix match). Throws if the list fails. */
export function findKvId(kvTitle, run = wrangler) {
  const list = JSON.parse(run(['kv', 'namespace', 'list'], { capture: true }))
  const hit = list.find(n => String(n.title).toLowerCase() === kvTitle.toLowerCase())
  return hit?.id ?? null
}

/** Is a resource still present? Exact-name matching; throws if the lookup itself fails. */
export function resourceExists(type, s, run = wrangler) {
  if (type === 'd1') {
    return JSON.parse(run(['d1', 'list', '--json'], { capture: true })).some(d => d.name === s.d1)
  }
  if (type === 'kv') {
    const list = JSON.parse(run(['kv', 'namespace', 'list'], { capture: true }))
    return list.some(n => (s.kvId && n.id === s.kvId) || String(n.title).toLowerCase() === s.kvTitle.toLowerCase())
  }
  const args = type === 'bucket' ? ['r2', 'bucket', 'info', s.name] : ['deployments', 'list', '--name', s.worker]
  try {
    run(args, { capture: true })
    return true
  } catch (err) {
    if (isAlreadyGone(err.message)) return false
    throw err
  }
}

/**
 * Back up, delete, then verify. `run` is the wrangler runner (injectable — tests need no
 * Cloudflare; `probe`/`wait` make the address check network- and sleep-free). Returns
 * { aborted, results: [{type, name, status, reason?}] } with status
 * deleted | absent | failed | not-deleted | left.
 *
 * 1. Export EVERY D1 first. An export that fails for any reason except "already gone" aborts
 *    before anything is deleted (case 6).
 * 2. Delete worker, D1, KV, R2 buckets; an already-gone resource is "absent", not a failure
 *    (case 8). A bucket Cloudflare refuses to delete is "left" with the reason (#5901).
 * 3. Look each resource up again; one still present is "not-deleted" (case 7). A lookup that
 *    itself errors also counts as not verified → not-deleted, never silently OK.
 * 4. Request each custom-domain address; one that still serves is "left" (#5901). A GUESSED
 *    address (#5989) is requested once before anything is deleted: if it does not serve then,
 *    it is "absent" and not checked again.
 */
export function executeTeardown(scopes, { run = wrangler, backupDir = 'teardown-backups', log = console, probe = probeAddress, wait = sleepSync } = {}) {
  // A live-sync (collab) Worker + D1 is its own unit: backed up, deleted and verified like the
  // app's, but it has no KV (#5897).
  const units = scopes.flatMap(s => [s, ...(s.collab ? [{ env: `${s.env} (live sync)`, worker: s.collab.worker, d1: s.collab.d1, kvTitle: null, kvId: null }] : [])])
  const notServing = new Set()
  for (const s of scopes.filter(x => x.guessed)) {
    for (const host of s.routes ?? []) {
      if (serves(probe(`https://${host}`))) continue
      notServing.add(host)
      log.log(`    – address ${host} not found (does not serve)`)
    }
  }
  const aborted = backupAll(units, run, backupDir, log)
  if (aborted) return { aborted, results: [] }

  const results = []
  const targets = []
  for (const s of units) deleteUnit(s, run, log, results, targets)
  verifyAll(results, targets, run, log)

  // Address: the probe is its own verification, so it is pushed after the verify loop.
  for (const s of scopes) {
    const workerStatus = results.find(r => r.type === 'worker' && r.name === s.worker)?.status
    for (const pattern of s.routes ?? []) {
      if (s.guessed && notServing.has(pattern)) results.push({ type: 'address', name: pattern, status: 'absent' })
      else results.push(checkAddress(pattern, workerStatus, { probe, wait, log, guessed: !!s.guessed }))
    }
  }
  return { aborted: null, results }
}

/** Export every D1 first (case 6); returns the abort reason, or null when all backed up or already gone. */
function backupAll(units, run, backupDir, log) {
  for (const s of units) {
    const out = join(backupDir, `${s.d1}.sql`)
    try {
      run(['d1', 'export', s.d1, '--remote', '--output', out])
      log.log(`    ✓ exported D1 ${s.d1} → ${out}`)
    } catch (err) {
      if (!isAlreadyGone(err.message)) {
        log.error(`    ✗ could not back up D1 ${s.d1}: ${err.message}\n      Nothing was deleted.`)
        return `D1 export failed for ${s.d1}`
      }
      log.log(`    – D1 ${s.d1} not found (nothing to back up)`)
    }
  }
  return null
}

/** Delete one unit's worker, D1, buckets and KV; push each result and its verify target (index-aligned). */
function deleteUnit(s, run, log, results, targets) {
  const add = (result, target) => { results.push(result); targets.push(target) }
  log.log(`  Tearing down ${s.env} …`)
  add({ type: 'worker', name: s.worker, status: tryDelete(`worker ${s.worker}`, ['delete', '--name', s.worker], run, log) }, [s, 'worker'])
  add({ type: 'd1', name: s.d1, status: tryDelete(`D1 ${s.d1}`, ['d1', 'delete', s.d1, '-y'], run, log) }, [s, 'd1'])
  for (const b of s.buckets ?? []) {
    const { status, reason } = deleteBucket(b, run, log)
    add({ type: 'bucket', name: b, status, ...(reason ? { reason } : {}) }, [{ ...s, name: b }, 'bucket'])
  }
  if (s.kvTitle) {
    const { kvId, status } = deleteKv(s, run, log)
    add({ type: 'kv', name: s.kvTitle, status }, [{ ...s, kvId }, 'kv'])
  }
}

function deleteKv(s, run, log) {
  let kvId = s.kvId
  try { kvId ??= findKvId(s.kvTitle, run) } catch (err) { log.error(`    ! could not list KV namespaces: ${err.message}`) }
  if (!kvId) {
    log.log(`    – KV ${s.kvTitle} not found`)
    return { kvId, status: 'absent' }
  }
  return { kvId, status: tryDelete(`KV ${s.kvTitle} (${kvId})`, ['kv', 'namespace', 'delete', '--namespace-id', kvId], run, log) }
}

/** Verify: the effect, not the exit code. A lookup that errors also counts as not-deleted. */
function verifyAll(results, targets, run, log) {
  results.forEach((r, i) => {
    if (r.status === 'failed' || r.status === 'left') return
    const [s, type] = targets[i]
    try {
      if (resourceExists(type, s, run)) {
        r.status = 'not-deleted'
        log.error(`    ✗ NOT DELETED: ${type} ${r.name} is still there`)
      }
    } catch (err) {
      r.status = 'not-deleted'
      log.error(`    ✗ NOT DELETED: could not verify ${type} ${r.name}: ${err.message}`)
    }
  })
}

function confirmTyped(expected) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(`  Type the prod worker name to confirm teardown ("${expected}"): `, (answer) => {
      rl.close()
      resolve(answer.trim() === expected)
    })
  })
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

/**
 * The warning for a plan built from the crouton naming CONVENTION rather than the app's real
 * config (#1894). A guess that matches nothing used to exit 0; since #5901 it fails (exit 1),
 * so the warning says that — and says which parts are tried under usual names (#5989) and which
 * are NOT looked for at all. Pure: returns the lines.
 */
export function inferredWarning(scopes = []) {
  const lines = [
    '⚠ No wrangler.jsonc found (live or in git history; is the clone shallow?) — every name below is a GUESS from the crouton naming convention, not read from the app.',
    'A run that finds nothing under these names fails (exit 1). Verify against Cloudflare before trusting the result.',
  ]
  for (const s of scopes) {
    if (s.guessed) {
      const collab = s.collab ? `${s.collab.worker} + ${s.collab.d1}` : 'none'
      lines.push(`For ${s.env} the file bucket (${(s.buckets ?? []).join(', ')}), the address (${(s.routes ?? []).join(', ')}) and the live-sync parts (${collab}) are also tried under their usual names.`)
    } else {
      lines.push(`${s.env}: file bucket, address and live-sync parts are NOT looked for.`)
    }
  }
  return lines
}

function printBanner({ args, kind, config, liveConfig, history, scopes }) {
  const source = liveConfig
    ? findWranglerConfig(args.app, repoRoot)
    : config
      ? `${history.path} @ ${history.sha.slice(0, 8)} (git history)`
      : 'no wrangler.jsonc anywhere — using crouton naming convention'
  console.log(`\n  teardown-app: ${args.app}`)
  console.log(`    source : ${source}`)
  console.log(`    kind   : ${kind}${kind === 'poc' ? ' (no prod counterpart; names from env.staging when present)' : ''}`)
  console.log(`    scope  : ${args.scope}${kind === 'poc' && args.scope !== 'staging' ? ` → a POC has one env; treating as its single deploy` : ''}\n`)

  // A plan built from a CONVENTION is a guess (#1894); finding nothing fails since #5901.
  // Say so loudly, and say which parts are guessed or not looked for (#5989).
  if (!config) {
    const lines = inferredWarning(scopes)
    lines.forEach((l, i) => console.log(`  ${i ? '  ' : ''}${l}`))
    console.log('')
  }
  if (kind === 'unknown') {
    console.log('  ⚠ Could not tell whether this is a POC or a launched app (no directory, no')
    console.log('    poc:/app: label). Falling back to the launched-app layout and KEEPING the prod')
    console.log('    guard. If it was a POC without env.staging, its worker is at the base name.\n')
  }
}

function printPlan(scopes) {
  console.log('  Plan (delete these Cloudflare resources):')
  for (const s of scopes) {
    console.log(`  • ${s.env}${s.isProd ? ' (PROD ⚠)' : ''}:`)
    printCmd(['delete', '--name', s.worker])
    printCmd(['d1', 'delete', s.d1, '-y'])
    printCmd(['kv', 'namespace', 'delete', s.kvId ? `--namespace-id ${s.kvId}` : `(by title "${s.kvTitle}")`])
    if (s.collab) {
      console.log(`    live sync:`)
      printCmd(['delete', '--name', s.collab.worker])
      printCmd(['d1', 'delete', s.collab.d1, '-y'])
    }
    for (const b of s.buckets ?? []) printCmd(['r2', 'bucket', 'delete', b])
    for (const r of s.routes ?? []) console.log(`    check https://${String(r).replace(/\/.*$/, '')} stops serving`)
  }
  console.log('')
}

// Prod guard — mirror db-clone: typed confirmation (or --confirm in CI). Resolves true to proceed.
async function confirmProd(args, prodWorker) {
  if (args.confirm !== undefined) {
    const ok = args.confirm.trim() === prodWorker
    if (!ok) console.error(`  --confirm "${args.confirm}" does not match prod worker "${prodWorker}" — aborting.`)
    return ok
  }
  if (process.stdin.isTTY) {
    const ok = await confirmTyped(prodWorker)
    if (!ok) console.error('  Confirmation did not match — aborting.')
    return ok
  }
  console.error(`  Scope includes PROD. In a non-interactive run, pass --confirm "${prodWorker}" (or --yes) to proceed.`)
  return false
}

/** Print the outcome; returns the verdict (its exitCode is the process exit code). */
function reportResults(results) {
  const verdict = teardownVerdict({ aborted: null, results })
  const count = st => results.filter(r => r.status === st).length
  for (const r of results.filter(r => r.status === 'not-deleted' || r.status === 'failed')) {
    console.error(`  ✗ NOT DELETED: ${r.type} ${r.name}`)
  }
  for (const r of results.filter(r => r.status === 'left')) console.error(`  ✗ LEFT: ${r.type} ${r.name} — ${r.reason}`)
  const counts = `${count('deleted')} deleted (verified gone), ${count('absent')} not found, ${count('left')} left, ${count('failed')} failed, ${count('not-deleted')} NOT DELETED.`
  if (verdict.nothingFound) {
    console.log('\n  ⚠ Nothing found under these names — nothing was removed. Check the names against Cloudflare.')
    console.log(`    ${counts}\n`)
  } else {
    console.log(`\n  ${verdict.exitCode === 0 ? '✅ Done.' : '⚠ Not everything was removed.'} ${counts}\n`)
  }
  return verdict
}

/** Write the results file the PR comment is built from (scripts/teardown-report.mjs). */
function writeResults(file, app, aborted, results) {
  if (!file) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ app, aborted, results, verdict: teardownVerdict({ aborted, results }) }, null, 2)}\n`)
}

/** Live config (or git history), kind and the resolved scopes for one teardown. */
function gatherFacts(args) {
  const liveConfig = loadWrangler(args.app)
  const history = liveConfig ? null : findAppHistory(args.app, gitInRepo)
  const config = liveConfig ?? history?.config ?? null
  const kind = detectAppKind({
    hasPocDir: existsSync(join(repoRoot, 'pocs', args.app)),
    hasAppDir: existsSync(join(repoRoot, 'apps', args.app)),
    historyKind: history?.kind,
  })
  const deployConfig = liveConfig ? loadLiveDeployConfig(args.app) : (history?.deployConfig ?? null)
  const collab = deployConfig?.collab === true
  const scopes = plannedEnvs(kind, args.scope).map(env => resolveScope(args.app, env, config, kind, { collab }))
  return { liveConfig, history, config, kind, scopes }
}

/** deploy.config.json next to the app's live wrangler.jsonc, or null. */
function loadLiveDeployConfig(app) {
  const p = findWranglerConfig(app, repoRoot)
  return p ? loadJson(join(dirname(p), 'deploy.config.json')) : null
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help || !args.app || !SCOPES.has(args.scope)) {
    if (args.scope && !SCOPES.has(args.scope)) console.error(`Invalid --scope "${args.scope}" (use staging | prod | both)\n`)
    console.log(HELP)
    process.exit(args.help ? 0 : 1)
  }

  const { liveConfig, history, config, kind, scopes } = gatherFacts(args)
  const hasProd = needsProdGuard(kind, args.scope)

  printBanner({ args, kind, config, liveConfig, history, scopes })

  printPlan(scopes)

  if (args.dryRun) {
    console.log('  --dry-run: no changes made.\n')
    return
  }

  if (hasProd && !args.yes && !(await confirmProd(args, scopes.find(s => s.isProd).worker))) process.exit(1)

  const backupDir = args.backupDir || 'teardown-backups'
  mkdirSync(backupDir, { recursive: true })
  const { aborted, results } = executeTeardown(scopes, { backupDir })
  writeResults(args.results, args.app, aborted, results)
  if (aborted) {
    console.error(`\n  ✗ Aborted: ${aborted}. Nothing was deleted.\n`)
    process.exit(1)
  }

  process.exit(reportResults(results).exitCode)
}

// Run only as a CLI — importing this module (e.g. from teardown-app.test.mjs, #1894) must not
// execute a teardown. The decision helpers above are exported for that contract.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => {
    console.error(`\n  teardown-app failed: ${err.message}\n`)
    process.exit(1)
  })
}
