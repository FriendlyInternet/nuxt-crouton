#!/usr/bin/env node
/**
 * deploy-detect — decide which apps deploy-apps.yml should deploy, and to which env.
 *
 * Extracted from the inline `detect` bash in .github/workflows/deploy-apps.yml so the
 * decision is a pure, unit-tested function (mirrors scripts/packages-guard.mjs). It fixes
 * #1499: the old bash computed the changed-file set with `git diff … 2>/dev/null || true`,
 * which laundered a *failed* diff into an empty one — indistinguishable from a legitimate
 * "nothing changed" — so a merge that should have deployed was silently skipped while the
 * run reported success ("green but it didn't happen").
 *
 * Two guarantees here:
 *   1. `resolveChangedFiles` NEVER swallows a diff failure. On push-to-main it counts every
 *      change since the LAST FULLY SUCCESSFUL push run of the same workflow (`<base>..head`,
 *      #5761) — so a site touched only by a cancelled or failed earlier push still deploys.
 *      With no successful run to diff from it deploys every opted-in site; when the run list
 *      cannot be read it throws (a fallback to the push's own range would make this run the
 *      next base and hide what was missed).
 *   2. An EMPTY changed-file set on a triggered push/PR is treated as a compute failure,
 *      not "deploy nothing": the workflow's own `paths:` filter guarantees ≥1 watched file
 *      changed, so empty ⇒ the diff broke ⇒ fail loud (red run → report-failed-deploy
 *      fires) instead of a silent green skip. (An empty *matrix* is still fine — e.g. a
 *      workflow-only change matches no app — that's a non-empty file set with no app hit.)
 *
 *   CLI (used by the workflow):
 *     EVENT=push HEAD_SHA=… GH_TOKEN=… GITHUB_REPOSITORY=… GITHUB_RUN_ID=… node scripts/deploy-detect.mjs
 *     EVENT=pull_request BASE_SHA=… HEAD_SHA=… node scripts/deploy-detect.mjs
 *       → appends `matrix=…` and `any=…` to $GITHUB_OUTPUT; exit 1 (loud) on a broken diff.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, existsSync, readFileSync, appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { touchesPieces } from './gallery-links.mjs'
import { waitingFetch } from './lib/github-fetch.mjs'

export class DetectError extends Error {}

// Translate a watchPath pattern into a RegExp with the SAME semantics as bash `[[ $f == $pat ]]`
// (used by the old detect job): `*` matches any run of characters INCLUDING `/` and empty, so
// `packages/crouton/**` matches `packages/crouton/<anything>` but not `packages/crouton-core/x`,
// and `pnpm-lock.yaml` is an exact match. Escape every regex metachar EXCEPT `*`, then `*`→`.*`.
export function watchPathToRegExp(pattern) {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`)
}

export function fileMatchesAny(file, patterns = []) {
  return patterns.some(p => p && watchPathToRegExp(p).test(file))
}

/**
 * Compute the deploy matrix. PURE — no git, no fs. `apps` is the list of opted-in apps
 * (each: { app, stagingUrl, productionUrl, layerPackages, requireWorkerSecrets,
 * stagingReviewTools, watchPaths }). `stagingReviewTools` (#5295) is the app's opt-in to
 * review tools on a non-PR staging deploy; deploy-app.yml ignores it on any PR-tied run.
 *
 * - workflow_dispatch: the single named app, at the requested env (only the explicit
 *   "production" choice reaches production; anything else → staging — the #318 whitelist).
 * - push / pull_request: STAGING only (#318). ONE rule for both: an app/POC is picked if the
 *   change touches its own folder, `pnpm-lock.yaml`, or any `@fyit/*` package it uses directly or
 *   transitively (its derived watchPaths, #2397). This reverses #1297's PR-only-own-folder rule
 *   (#3475): a package PR now previews its consumers, so the preview and status cards match.
 * - `workspace: 'pocs'` (deploy-pocs.yml): dispatch is always staging; a PR that touches a shared
 *   UI piece also picks `gallery` (#2462).
 */
function toEntry(a, environment) {
  return {
    app: a.app,
    environment,
    stagingUrl: a.stagingUrl || '',
    productionUrl: a.productionUrl || '',
    layerPackages: a.layerPackages || '',
    requireWorkerSecrets: a.requireWorkerSecrets ?? false,
    stagingReviewTools: a.stagingReviewTools ?? false
  }
}

// workflow_dispatch → the single named app at the requested env (production only for the
// explicit choice — the #318 whitelist).
function dispatchInclude(dispatchApp, dispatchEnv, apps, workspace) {
  const a = apps.find(x => x.app === dispatchApp)
  if (!a) return []
  // POCs are staging-only; production is never reachable for them.
  return [toEntry(a, workspace !== 'pocs' && dispatchEnv === 'production' ? 'production' : 'staging')]
}

// push / pull_request → STAGING only. Same rule for both: match the derived watchPaths.
function changeInclude(event, changedFiles, apps, workspace) {
  const include = []
  const galleryPr = workspace === 'pocs' && event === 'pull_request' && touchesPieces(changedFiles)
  for (const a of apps) {
    const hit = changedFiles.some(f => f && fileMatchesAny(f, a.watchPaths || []))
    if (hit || (galleryPr && a.app === 'gallery')) include.push(toEntry(a, 'staging'))
  }
  return include
}

// `all` (#5761): a push with no successful earlier run to diff from deploys every opted-in site.
export function computeMatrix({ event, changedFiles = [], dispatchApp = '', dispatchEnv = '', apps = [], workspace = 'apps', all = false }) {
  let include
  if (event === 'workflow_dispatch') include = dispatchInclude(dispatchApp, dispatchEnv, apps, workspace)
  else if (all) include = apps.map(a => toEntry(a, 'staging'))
  else include = changeInclude(event, changedFiles, apps, workspace)
  return { include, any: include.length > 0 }
}

/**
 * Pick the diff base for a push (#5761): the closest ANCESTOR of `headSha` among the
 * successful push runs of this workflow, never this run itself and never `headSha` itself.
 * Chosen by ancestry, never by date — a re-run changes dates. Unfinished runs never count, so
 * a list that is a moment behind only yields an OLDER base (more sites), never fewer. PURE:
 * `isAncestor(a, b)` is injected. Returns the run ({ id, head_sha, conclusion }) or null.
 */
export function pickPushBase({ runs = [], headSha, runId, isAncestor }) {
  const candidates = runs.filter(r => r
    && r.conclusion === 'success'
    && r.id !== runId
    && r.head_sha
    && r.head_sha !== headSha
    && isAncestor(r.head_sha, headSha))
  let best = null
  for (const c of candidates) {
    if (!best || isAncestor(best.head_sha, c.head_sha)) best = c
  }
  return best
}

// The log and the diff overlap almost entirely; keep each path once.
const unique = list => [...new Set(list.filter(Boolean))]

/**
 * Resolve the changed-file list for a push/PR — the #1499 fix. `git` is injected so it's
 * testable: { isResolvable, isAncestor, hasMergeBase, diff, diffFrom, log }. `runs` (push only)
 * are this workflow's push runs on main. Throws DetectError rather than ever returning a silent
 * empty list on failure. A push with no successful base returns `{ files: [], all: true }`.
 */
export function resolveChangedFiles({ event, baseSha, headSha, git, runs, runId }) {
  if (event === 'pull_request') {
    // A PR's base.sha is always a real, fetched commit — if it won't resolve, something is
    // genuinely wrong; don't paper over it.
    if (!git.isResolvable(baseSha)) throw new DetectError(`PR base sha not resolvable: ${baseSha || '(empty)'}`)
    // THREE-dot (#2087). `git diff A B` is the symmetric difference of two TREES, so a branch
    // that has fallen behind `main` reports everything that landed on main meanwhile as its
    // own change — in reverse. #2080 changed two files under packages/crouton-cli and the
    // two-dot diff reported 21, including apps/{kassa,triage,velo}/nuxt.config.ts (which
    // #2074 had just added to main). That scheduled all three app deploys for a PR that
    // touches no app, and they went red — the visible cost is spurious failures on unrelated
    // PRs. `A...B` diffs from the MERGE BASE, which is what "what did this PR change" means.
    //
    // It can only ever over-deploy, never under — so nothing was silently skipped, and the
    // fix cannot introduce a missed deploy either.
    if (!git.hasMergeBase(baseSha, headSha)) {
      // No merge base (a shallow checkout that doesn't reach it). Fail loud rather than
      // silently falling back to two-dot — that fallback IS this bug, and #1499's rule is
      // that an unresolvable diff must never quietly become a wrong answer.
      throw new DetectError(
        `PR merge-base not resolvable for ${baseSha}...${headSha} — the checkout is probably too `
        + `shallow. Refusing to fall back to a two-dot diff, which reports every commit that `
        + `landed on the base branch since this one forked as if this PR made it (#2087).`,
      )
    }
    return { files: git.diffFrom(baseSha, headSha), source: 'pr:base...head' }
  }
  // push-to-main (#5761): count every change since the last FULLY SUCCESSFUL push run of this
  // workflow. Diffing only this push (`before..after`, #2396) lost changes: the concurrency
  // group keeps ONE waiting push run and GitHub cancels the older one, so the range of a
  // cancelled queued run belonged to nobody and its sites stayed on old code. The log keeps a
  // change made and reverted in between; the diff keeps what an unusual merge dropped.
  if (!Array.isArray(runs)) {
    throw new DetectError('cannot read the deploy run list — refusing to guess a base on push (#5761)')
  }
  const base = pickPushBase({ runs, headSha, runId, isAncestor: (a, b) => git.isAncestor(a, b) })
  if (!base) return { files: [], all: true, source: 'push:no-successful-base' }
  return {
    files: unique([...git.log(base.head_sha, headSha), ...git.diff(base.head_sha, headSha)]),
    source: 'push:last-success..head',
    base
  }
}

// ── CLI ───────────────────────────────────────────────────────────────────────
// `cwd` is injectable so the test can run it on a throwaway repo. maxBuffer well above Node's
// 1 MB: a base several merges back can list thousands of files.
export function realGit(cwd) {
  const run = args => execFileSync('git', args, { encoding: 'utf8', cwd, maxBuffer: 256 * 1024 * 1024 })
  const lines = out => out.split('\n').map(s => s.trim()).filter(Boolean)
  return {
    isResolvable(ref) {
      try {
        run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
        return true
      } catch {
        return false
      }
    },
    // `--no-renames` so a moved file names BOTH paths (the site it left deploys too).
    diff(a, b) {
      return lines(run(['diff', '--name-only', '--no-renames', a, b]))
    },
    // Every file any first-parent step touched between a and b (#5761) — keeps a change that
    // was made and reverted in between, which the tree diff alone would miss.
    log(a, b) {
      return lines(run(['log', '-m', '--first-parent', '--name-only', '--no-renames', '--format=', `${a}..${b}`]))
    },
    // THREE-dot: from the merge base of a and b (#2087). A separate method, not a flag on
    // `diff`, so the injected fake can answer the two differently — the old fake returned one
    // canned list for `diff(a, b)` and therefore could not express the distinction at all,
    // which is why every existing test passed against the wrong diff form.
    diffFrom(a, b) {
      return run(['diff', '--name-only', `${a}...${b}`]).split('\n').map(s => s.trim()).filter(Boolean)
    },
    // `git merge-base` is the only honest way to ask this. NOT `isResolvable('a...b')` —
    // that runs `rev-parse --verify 'a...b^{commit}'`, which a RANGE can never satisfy, so
    // the guard threw on every PR. The unit fake happily declared the range resolvable, so
    // the tests agreed with the code and both were wrong; only running it against the real
    // repo showed it. Twice in one change, the same lesson.
    // `--is-ancestor` exits 0 when a is an ancestor of b, 1 when not (force-push).
    isAncestor(a, b) {
      try {
        run(['merge-base', '--is-ancestor', a, b])
        return true
      } catch {
        return false
      }
    },
    hasMergeBase(a, b) {
      try {
        run(['merge-base', a, b])
        return true
      } catch {
        return false
      }
    }
  }
}

/**
 * Derive an app's watchPaths from what it actually depends on (#2397). The hand-written
 * `watchPaths` in deploy.config.json was authored once at setup and never re-derived, so a
 * package added to the app later (velo → crouton-maps, crouton-devtools) silently never
 * triggered a staging redeploy. The app's package.json already names every `@fyit/<pkg>` it
 * consumes, so the watch list is: the app itself, the lockfile, one `packages/<pkg>/**` per
 * `@fyit/*` dependency (deps + devDeps), plus anything still listed explicitly. PURE.
 */
export function deriveWatchPaths({ app, root = 'apps', pkg = {}, explicit = [], readPkg = () => null }) {
  // Walk @fyit/* deps transitively: velo never lists crouton-auth itself, it comes in through
  // crouton-core, yet an auth change must still redeploy velo. `readPkg(name)` returns the
  // package.json of a workspace package (null if unknown); injected so the walk stays pure.
  const seen = new Set()
  const visit = (p) => {
    const deps = { ...(p?.dependencies || {}), ...(p?.devDependencies || {}) }
    for (const n of Object.keys(deps)) {
      if (!n.startsWith('@fyit/') || seen.has(n)) continue
      seen.add(n)
      visit(readPkg(n))
    }
  }
  visit(pkg)
  const fromDeps = [...seen].map(n => `packages/${n.slice('@fyit/'.length)}/**`)
  const all = [`${root}/${app}/**`, 'pnpm-lock.yaml', ...fromDeps, ...explicit.filter(Boolean)]
  return [...new Set(all)]
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

export function loadApps(root = 'apps') {
  if (!existsSync(root)) return []
  const out = []
  for (const name of readdirSync(root)) {
    const cfgPath = `${root}/${name}/deploy.config.json`
    if (!existsSync(cfgPath)) continue // not opted in
    const cfg = readJson(cfgPath)
    if (!cfg) continue
    const pkg = readJson(`${root}/${name}/package.json`) || {}
    out.push({
      app: name,
      stagingUrl: cfg.stagingUrl || '',
      productionUrl: cfg.productionUrl || '',
      layerPackages: cfg.layerPackages || '',
      requireWorkerSecrets: cfg.secrets?.required ?? false,
      stagingReviewTools: cfg.stagingReviewTools === true,
      watchPaths: deriveWatchPaths({
        app: name,
        root,
        pkg,
        explicit: Array.isArray(cfg.watchPaths) ? cfg.watchPaths : [],
        readPkg: n => readJson(`packages/${n.slice('@fyit/'.length)}/package.json`)
      })
    })
  }
  return out
}

/**
 * Read this workflow's push runs on main (#5761) — one page of 100. Waits out the rate limit
 * (waitingFetch), 3 tries on a 5xx or a network error, then throws. The timeout lives in
 * `fetchImpl` so every try gets its own (waitingFetch reuses `init`).
 */
export async function realListRuns(env, { fetchImpl = fetch, tries = 3 } = {}) {
  const file = env.WORKSPACE === 'pocs' ? 'deploy-pocs.yml' : 'deploy-apps.yml'
  const url = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/${file}/runs?event=push&branch=main&per_page=100`
  const init = { headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json' } }
  const deps = { env, fetchImpl: (u, i) => fetchImpl(u, { ...i, signal: AbortSignal.timeout(30000) }) }
  let last = null
  for (let i = 0; i < tries; i++) {
    try {
      const res = await waitingFetch(url, init, deps)
      if (res.ok) {
        const { workflow_runs = [] } = await res.json()
        return workflow_runs.map(({ id, head_sha, conclusion }) => ({ id, head_sha, conclusion }))
      }
      last = new Error(`GET ${file} runs -> ${res.status}`)
      if (res.status < 500) break
    } catch (err) {
      last = err
    }
  }
  throw new DetectError(`cannot read the deploy run list: ${last?.message || 'unknown error'}`)
}

/**
 * The CLI decision, injectable (#5761): returns `{ include, any }`. Reads the run list only on
 * a push — pull requests and manual starts never ask for it.
 */
function logChanges(r) {
  if (r.base) console.log(`Diff base: run ${r.base.id} at ${r.base.head_sha} (last fully successful push run)`)
  if (r.all) console.log('No successful earlier push run to diff from — deploying every opted-in site.')
  console.log(`Changed files (${r.source}):`)
  for (const f of r.files) console.log(`  ${f}`)
}

// push / pull_request: the changed files (or `all`), logged. Throws on a silent empty (#1499).
async function changesFor({ env, event, workspace, git, listRuns }) {
  const runs = event === 'push' ? await listRuns(env) : undefined
  const r = resolveChangedFiles({
    event,
    baseSha: env.BASE_SHA || '',
    headSha: env.HEAD_SHA || '',
    git,
    runs,
    runId: Number(env.GITHUB_RUN_ID)
  })
  const all = r.all === true
  logChanges({ ...r, all })
  // The trigger's own paths: filter guarantees a watched file changed, so an empty set can
  // only mean the diff failed to compute — fail loud instead of a silent green no-deploy.
  if (r.files.length === 0 && !all) {
    const name = workspace === 'pocs' ? 'pocs' : 'apps'
    throw new DetectError(
      `${event} triggered deploy-${name} but the changed-file set is EMPTY — the diff failed to `
      + `compute (see #1499). Refusing to report success with no deploy.`
    )
  }
  return { changedFiles: r.files, all }
}

export async function detect({ env, git, listRuns, apps }) {
  const event = env.EVENT || ''
  const workspace = env.WORKSPACE || 'apps'
  const { changedFiles, all } = event === 'workflow_dispatch'
    ? { changedFiles: [], all: false }
    : await changesFor({ env, event, workspace, git, listRuns })

  return computeMatrix({
    event,
    changedFiles,
    dispatchApp: env.DISPATCH_APP || '',
    dispatchEnv: env.DISPATCH_ENV || '',
    apps,
    workspace,
    all
  })
}

async function main() {
  const workspace = process.env.WORKSPACE || 'apps'
  const { include, any } = await detect({
    env: process.env,
    git: realGit(),
    listRuns: realListRuns,
    apps: loadApps(workspace)
  })
  const matrix = JSON.stringify({ include })
  const out = process.env.GITHUB_OUTPUT
  if (out) appendFileSync(out, `matrix=${matrix}\nany=${any}\n`)
  console.log(`Detected matrix: ${matrix}`)
  console.log(`any=${any}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  // ::error:: surfaces in the run summary; a non-zero exit makes the run RED so the
  // post-merge watchdog (report-failed-deploy.yml) engages — the whole point of #1499.
  main().catch((err) => {
    console.error(`::error::deploy-detect: ${err.message}`)
    process.exit(1)
  })
}
