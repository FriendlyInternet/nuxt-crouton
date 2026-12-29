/**
 * #5897 — the ONE place that decides which Cloudflare names an app's teardown targets. Both the
 * manual CLI (scripts/teardown-app.mjs) and the auto-removal plan (scripts/teardown-plan.mjs)
 * call it, so the two can never disagree again.
 *
 * Every deploy goes through deploy-app.yml → `wrangler deploy --env staging`, POCs included. With
 * no `env.staging.name`, wrangler names the Worker `<name>-staging` and the staging block holds
 * its real D1/KV/R2/routes — so a config with `env.staging` is read from that block. Only a
 * config WITHOUT `env.staging` (bookmark-stash, the Pages POCs) keeps a POC at its base name.
 *
 * Pure apart from the injected `git` runner in readLastVersion — unit-tested in
 * scripts/teardown-app.test.mjs and scripts/teardown-plan.test.mjs.
 */
import { collabWorkerName } from './collab-worker.mjs'
import { resolveStagingUrl } from '../scaffold-poc-deploy.mjs'

/**
 * Resolve { env, isProd, worker, d1, kvTitle, kvId, buckets, routes, collab } for one env.
 * Real names from the config win; the crouton naming convention fills the gaps.
 * `collab: true` (deploy.config.json `"collab": true`) adds the live-sync Worker and its D1.
 *
 * #5989 — a site the repo has NEVER seen (no config, kind `unknown`: no folder, no history) has
 * nothing to read its bucket, address or live sync from. For its STAGING scope only, those parts
 * are guessed under their usual names too — bucket `<worker>-blob`, address `<app>.pmcp.dev`,
 * live-sync `<app>-collab-staging` + `-db` — and the scope carries `guessed: true`. Kind `poc` or
 * `app` without a config (e.g. pocs/canary) and every prod scope keep exactly the base result.
 */
export function resolveScope(app, env, config, kind = 'unknown', { collab = false } = {}) {
  const isProd = kind !== 'poc' && env === 'prod'
  const { worker, block } = pickBlock(app, config, isProd, kind === 'poc')
  const scope = {
    env,
    isProd,
    worker,
    ...namesFromBlock(worker, block),
    collab: collab ? collabParts(app, isProd) : null,
  }
  if (!config && kind === 'unknown' && env === 'staging') {
    return {
      ...scope,
      buckets: [`${worker}-blob`],
      routes: [new URL(resolveStagingUrl(app, '')).host],
      collab: collabParts(app, false),
      guessed: true,
    }
  }
  return scope
}

/** Which Worker name and which config block (top-level or env.staging) one env deployed with. */
function pickBlock(app, config, isProd, isPoc) {
  const base = { worker: config?.name || app, block: config }
  if (isProd) return base
  const staging = config?.env?.staging
  if (staging) return { worker: staging.name || `${base.worker}-staging`, block: staging }
  // No staging block: a POC deployed (or would deploy) at its base name.
  return isPoc ? base : { worker: `${app}-staging`, block: null }
}

/** D1/KV/R2/route names off a block; the convention fills gaps. */
function namesFromBlock(worker, block) {
  const b = block ?? {}
  return {
    d1: b.d1_databases?.[0]?.database_name || `${worker}-db`,
    // KV auto-provisions under the title "<worker>-<binding>" (binding is KV) → lowercased.
    kvTitle: `${worker}-kv`,
    kvId: b.kv_namespaces?.[0]?.id ?? null,
    buckets: (b.r2_buckets ?? []).map(x => x?.bucket_name).filter(Boolean),
    routes: (b.routes ?? []).map(routePattern).filter(Boolean),
  }
}

const routePattern = r => (typeof r === 'string' ? r : r?.pattern)

function collabParts(app, isProd) {
  const worker = collabWorkerName({ app, environment: isProd ? 'production' : 'staging' })
  return { worker, d1: `${worker}-db` }
}

/**
 * The last version of one FILE in git history at or before `ref` — not the folder's last commit,
 * which may never have touched the file (#5897). When that commit deleted the file, its parent
 * holds the content. `git(args)` returns stdout or throws. Returns the text, or null.
 */
export function readLastVersion(path, git, ref = 'HEAD') {
  let sha = ''
  try { sha = String(git(['log', '-1', '--format=%H', ref, '--', path])).trim() } catch { return null }
  if (!sha) return null
  for (const at of [sha, `${sha}^`]) {
    try { return git(['show', `${at}:${path}`]) } catch { /* deleted in this commit — try its parent */ }
  }
  return null
}
