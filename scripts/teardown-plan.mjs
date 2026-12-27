/**
 * #2863 — the DECISION half of auto-teardown (epic #2858): given what a merge deleted, which
 * Cloudflare app, database and storage must go. Pure — no Cloudflare, no git, no fs — so every
 * rule is unit-tested (scripts/teardown-plan.test.mjs). The workflow supplies the facts.
 *
 *   planTeardown({ deletedPaths, remainingPaths, configsByApp, deployConfigsByApp })
 *     → [{ app, kind, envs, worker, d1, kvTitle, kvId, collabWorker, collabD1, buckets, routes, notes }]
 *   branchMatchesApp(branch, app) → boolean
 *
 * `configsByApp[app]` is the app's LAST wrangler.jsonc before deletion, either parsed or as raw
 * JSONC text; `deployConfigsByApp[app]` its last deploy.config.json (parsed or raw). Names come
 * from scripts/lib/teardown-names.mjs — the same resolver the manual teardown uses (#5897).
 */
import { parseJsonc } from './lib/wrangler-d1.mjs'
import { resolveScope } from './lib/teardown-names.mjs'

const ROOTS = { pocs: 'poc', apps: 'app' }

/** `pocs/foo/x/y` → { root: 'pocs', app: 'foo' }; anything else → null. */
function appOf(path) {
  const m = /^(pocs|apps)\/([^/]+)\/./.exec(String(path))
  return m ? { root: m[1], app: m[2] } : null
}

function loadConfig(raw) {
  if (!raw) return null
  if (typeof raw !== 'string') return raw
  try {
    return parseJsonc(raw)
  } catch {
    return null
  }
}

/** Apps touched by the deletion that are gone for good (not still present, not moved under another root). */
function goneApps(deletedPaths, remainingPaths) {
  const touched = new Map() // "root/app" → { root, app }
  for (const p of deletedPaths) {
    const a = appOf(p)
    if (a) touched.set(`${a.root}/${a.app}`, a)
  }
  const stillThere = new Set()
  const nameStillThere = new Set() // same app name under ANY root (a move = promotion)
  for (const p of remainingPaths) {
    const a = appOf(p)
    if (!a) continue
    stillThere.add(`${a.root}/${a.app}`)
    nameStillThere.add(a.app)
  }
  return [...touched.values()].filter(({ root, app }) => !stillThere.has(`${root}/${app}`) && !nameStillThere.has(app))
}

export function planTeardown({ deletedPaths = [], remainingPaths = [], configsByApp = {}, deployConfigsByApp = {} } = {}) {
  const plan = []
  for (const { root, app } of goneApps(deletedPaths, remainingPaths)) {
    const kind = ROOTS[root]
    const config = loadConfig(configsByApp[app])
    const deployConfig = loadConfig(deployConfigsByApp[app])
    // Every deploy is staging (POCs included). A launched app's production is manual.
    const envs = ['staging']
    for (const env of envs) {
      const s = resolveScope(app, env, config, kind, { collab: deployConfig?.collab === true })
      plan.push(planRow(app, kind, s, config))
    }
  }
  return plan
}

/** One plan row: the resolved names plus the notes the PR comment prints. */
function planRow(app, kind, s, config) {
  const { env, worker, d1, kvTitle, kvId, buckets, routes, collab } = s
  return {
    app,
    kind,
    envs: [env],
    worker,
    d1,
    kvTitle,
    kvId,
    collabWorker: collab?.worker ?? null,
    collabD1: collab?.d1 ?? null,
    buckets,
    routes,
    notes: planNotes(kind, s, config),
  }
}

function planNotes(kind, s, config) {
  const notes = []
  if (kind === 'app') notes.push('Production is not touched. Remove it by hand with teardown-app.yml (typed confirm).')
  if (!config) notes.push('No wrangler.jsonc found — names follow the crouton naming convention.')
  if (s.collab) notes.push(`Also the live-sync worker \`${s.collab.worker}\` and its database \`${s.collab.d1}\`.`)
  for (const b of s.buckets) notes.push(`Not removed by this job yet: bucket \`${b}\` (wrangler r2 bucket delete ${b})`)
  for (const r of s.routes) notes.push(`Not removed by this job yet: address \`${r}\` (check it no longer serves)`)
  return notes
}

/** Exact app name followed by nothing, `-` or `/` — `crouton-builder` never matches `crouton-builder-demo`. */
export function branchMatchesApp(branch, app) {
  if (!branch || !app) return false
  let i = branch.indexOf(app)
  while (i !== -1) {
    const after = branch[i + app.length]
    const before = branch[i - 1]
    // Name must start a token too, so `my-foo` / `foo` isn't confused by a longer prefix word.
    if ((after === undefined || after === '-' || after === '/') && (before === undefined || before === '/' || before === '-')) {
      return true
    }
    i = branch.indexOf(app, i + 1)
  }
  return false
}
