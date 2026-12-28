#!/usr/bin/env node
/**
 * preview-sweep.mjs — delete every PR preview (Worker, D1, KV, file bucket) whose PR is no longer open.
 *
 * File buckets (R2, #5920): only names `<app>-pr<N>-blob` are touched. Cloudflare refuses to
 * delete a bucket that still holds files, so each one is emptied first with bulk deletes. Bucket
 * work is capped at 200 Cloudflare calls per run — a sixth of the 1,200 per 5 minutes the
 * deploys share — so a backlog is cleared over a few runs; buckets left waiting are not an error.
 *
 * WHY a sweep, not "delete this PR's preview". The teardown used to act only on the PR whose
 * close event started the run. Two ways that leaked (found 19 Nov: 77 databases and 126 KV
 * stores of 72 closed PRs):
 *   1. GitHub starts no `pull_request` workflow for a PR that is in conflict with its base, so
 *      a PR closed in conflict never got a teardown at all (#3177, #3610, #3613, #3767 …).
 *   2. The step printed "✓" from `wrangler … | tail -1 && echo ✓` — tail always succeeds, so a
 *      failed delete read as done.
 * So: on any PR close, list what exists, delete what belongs to a PR that is not open, then
 * LOOK AGAIN and fail with the names of anything still there.
 *
 *   node scripts/preview-sweep.mjs            (needs GH_TOKEN, GITHUB_REPOSITORY,
 *                                              CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID)
 *   node scripts/preview-sweep.mjs --dry-run  prints the plan, deletes nothing
 *   exit 0 nothing left · 1 something is still there
 *
 *   node --test scripts/preview-sweep.test.mjs
 */
import { fileURLToPath } from 'node:url'
import { runWrangler, isAlreadyGone } from './lib/wrangler-d1.mjs'
import { waitingFetch } from './lib/github-fetch.mjs'

// <app>-pr<N>, <app>-pr<N>-collab, and either with -db / -kv. Anything else is never touched.
const PREVIEW = /^.+-pr(\d+)(?:-collab)?(?:-db|-kv)?$/

/** The PR number a preview resource belongs to, or null when the name is not a preview. PURE. */
export function previewPr(name) {
  const m = PREVIEW.exec(String(name ?? ''))
  return m ? Number(m[1]) : null
}

// A preview's file bucket: <app>-pr<N>-blob (every app's R2 binding is BLOB). The only bucket rule.
const PREVIEW_BUCKET = /^.+-pr(\d+)-blob$/

/** The PR number a preview file bucket belongs to, or null when the name is not one. PURE. */
export function previewBucketPr(name) {
  const m = PREVIEW_BUCKET.exec(String(name ?? ''))
  return m ? Number(m[1]) : null
}

/** At most this many Cloudflare calls per run go to emptying and deleting buckets (#5920). */
export const BUCKET_CALL_CAP = 200

/** What to delete: every preview resource whose PR is not in `openPrs`. Buckets lowest PR first. PURE. */
export function planSweep({ workers = [], d1 = [], kv = [], r2 = [], openPrs = [] } = {}) {
  const open = new Set(openPrs.map(Number))
  const gone = (name) => { const pr = previewPr(name); return pr !== null && !open.has(pr) }
  const bucketGone = (name) => { const pr = previewBucketPr(name); return pr !== null && !open.has(pr) }
  return {
    workers: workers.filter(gone),
    d1: d1.filter(gone),
    kv: kv.filter(k => gone(k.title)),
    r2: r2.filter(bucketGone).sort((a, b) => previewBucketPr(a) - previewBucketPr(b)),
  }
}

const names = plan => [...plan.workers, ...plan.d1, ...plan.kv.map(k => k.title)]

const firstLine = e => String(e.message).split('\n')[0]

/** A delete that logs its failure (unless the thing is already gone) instead of throwing. */
const makeAttempt = log => async (name, fn) => {
  try { await fn() } catch (e) { if (!isAlreadyGone(e.message)) log.error(`delete ${name} failed: ${firstLine(e)}`) }
}

/**
 * Empty one bucket page by page, then delete it, spending calls from `budget`.
 * Returns 'attempted' (delete tried), 'failed' (emptying failed) or 'waiting' (budget ran out).
 */
async function sweepBucket(io, b, budget, attempt, log) {
  const call = (fn) => { budget.left--; return fn() }
  try {
    for (;;) {
      if (budget.left <= 0) return 'waiting'
      const keys = await call(() => io.listR2Objects(b))
      if (keys.length === 0) break
      if (budget.left <= 0) return 'waiting'
      await call(() => io.deleteR2Objects(b, keys))
    }
  } catch (e) {
    log.error(`emptying ${b} failed: ${firstLine(e)}`)
    return 'failed'
  }
  if (budget.left <= 0) return 'waiting'
  await attempt(b, () => call(() => io.deleteR2Bucket(b)))
  return 'attempted'
}

/** Buckets in plan order within `cap` calls. Returns { tried: [{ name, attempted }], waiting }. */
async function sweepBuckets(io, buckets, cap, attempt, log) {
  const budget = { left: cap }
  const tried = []
  for (const b of buckets) {
    const outcome = await sweepBucket(io, b, budget, attempt, log)
    if (outcome === 'waiting') break
    tried.push({ name: b, attempted: outcome === 'attempted' })
  }
  const waiting = buckets.slice(tried.length)
  if (waiting.length > 0) log.info(`${waiting.length} bucket(s) wait for the next run`)
  return { tried, waiting }
}

/**
 * List → plan → delete → list again. `io` does the talking (injectable, so tests need no
 * Cloudflare). A failed open-PR or resource listing throws BEFORE anything is deleted.
 * Buckets go last, within `bucketCallCap` calls; the rest wait for the next run.
 * Returns { ok, deleted, left, waiting }.
 */
export async function runSweep(io, log = console, { dryRun = false, bucketCallCap = BUCKET_CALL_CAP } = {}) {
  const list = async () => ({ workers: await io.listWorkers(), d1: await io.listD1(), kv: await io.listKv(), r2: await io.listR2() })
  const openPrs = await io.listOpenPrs()
  const plan = planSweep({ ...(await list()), openPrs })
  const planned = names(plan)
  log.info(`${openPrs.length} open PR(s); ${planned.length + plan.r2.length} preview resource(s) of closed PRs: ${plan.workers.length} worker(s), ${plan.d1.length} database(s), ${plan.kv.length} store(s), ${plan.r2.length} bucket(s)`)
  if (planned.length === 0 && plan.r2.length === 0) { log.info('nothing to delete'); return { ok: true, deleted: [], left: [], waiting: [] } }
  if (dryRun) {
    for (const n of [...planned, ...plan.r2]) log.info(`would delete ${n}`)
    return { ok: true, deleted: [], left: [...planned, ...plan.r2], waiting: [] }
  }

  const attempt = makeAttempt(log)
  // Workers first: a database or store still bound to a live Worker may refuse to go.
  for (const w of plan.workers) await attempt(w, () => io.deleteWorker(w))
  for (const d of plan.d1) await attempt(d, () => io.deleteD1(d))
  for (const k of plan.kv) await attempt(k.title, () => io.deleteKv(k))

  // Buckets last, within the call budget. A bucket must be empty before it can be deleted.
  const { tried, waiting } = await sweepBuckets(io, plan.r2, bucketCallCap, attempt, log)

  const after = await list()
  const left = names(planSweep({ ...after, openPrs })).filter(n => planned.includes(n))
  const deleted = planned.filter(n => !left.includes(n))
  for (const t of tried) {
    if (after.r2.includes(t.name)) left.push(t.name)
    else if (t.attempted) deleted.push(t.name)
  }
  for (const n of deleted) log.info(`deleted ${n}`)
  for (const n of left) log.error(`still there: ${n}`)
  return { ok: left.length === 0, deleted, left, waiting }
}

// ── real I/O ───────────────────────────────────────────────────────────────────────────
function realIo(env = process.env) {
  const need = k => { if (!env[k]) throw new Error(`${k} is not set`); return env[k] }
  // doFetch: waitingFetch for GitHub (waits out its rate limit, #4695); plain fetch for Cloudflare.
  const get = async (url, token, doFetch = fetch) => {
    const r = await doFetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
    if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`)
    return r.json()
  }
  // send: a Cloudflare call with a method and optional JSON body; throws on HTTP error or success:false.
  const send = async (method, url, token, body, doFetch = fetch) => {
    const headers = { authorization: `Bearer ${token}`, accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    const r = await doFetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (r.status === 404) throw new Error(`${url} → not found (HTTP 404)`)
    if (!r.ok || j.success === false) throw new Error(`${method} ${url} → HTTP ${r.status}${j.errors?.[0]?.message ? `: ${j.errors[0].message}` : ''}`)
    return j
  }
  const r2Url = (path = '') => `https://api.cloudflare.com/client/v4/accounts/${need('CLOUDFLARE_ACCOUNT_ID')}/r2/buckets${path}`
  const wranglerJson = (args) => JSON.parse(runWrangler(args, { capture: true }))
  return {
    async listOpenPrs() {
      const out = []
      for (let page = 1; ; page++) {
        const rows = await get(`https://api.github.com/repos/${need('GITHUB_REPOSITORY')}/pulls?state=open&per_page=100&page=${page}`, need('GH_TOKEN'), waitingFetch)
        out.push(...rows.map(p => p.number))
        if (rows.length < 100) return out
      }
    },
    async listWorkers() {
      const j = await get(`https://api.cloudflare.com/client/v4/accounts/${need('CLOUDFLARE_ACCOUNT_ID')}/workers/scripts`, need('CLOUDFLARE_API_TOKEN'))
      if (!Array.isArray(j.result)) throw new Error('Cloudflare returned no worker list')
      return j.result.map(w => w.id)
    },
    listD1: async () => wranglerJson(['d1', 'list', '--json']).map(d => d.name),
    listKv: async () => wranglerJson(['kv', 'namespace', 'list']).map(k => ({ title: k.title, id: k.id })),
    async listR2() {
      const out = []
      let cursor = ''
      for (;;) {
        const j = await get(`${r2Url()}?per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, need('CLOUDFLARE_API_TOKEN'))
        if (!Array.isArray(j.result?.buckets)) throw new Error('Cloudflare returned no bucket list')
        out.push(...j.result.buckets.map(b => b.name))
        cursor = j.result_info?.cursor
        if (!cursor) return out
      }
    },
    // First page only: each page is deleted before the next list, so the next list starts fresh.
    async listR2Objects(bucket) {
      const j = await get(`${r2Url(`/${bucket}/objects`)}?per_page=1000`, need('CLOUDFLARE_API_TOKEN'))
      if (!Array.isArray(j.result)) throw new Error(`Cloudflare returned no object list for ${bucket}`)
      return j.result.map(o => o.key)
    },
    deleteR2Objects: async (bucket, keys) => { await send('DELETE', r2Url(`/${bucket}/objects`), need('CLOUDFLARE_API_TOKEN'), keys) },
    deleteR2Bucket: async bucket => { await send('DELETE', r2Url(`/${bucket}`), need('CLOUDFLARE_API_TOKEN')) },
    deleteWorker: async name => { runWrangler(['delete', '--name', name, '--force'], { capture: true }) },
    deleteD1: async name => { runWrangler(['d1', 'delete', name, '--skip-confirmation'], { capture: true }) },
    deleteKv: async k => { runWrangler(['kv', 'namespace', 'delete', '--namespace-id', k.id, '--skip-confirmation'], { capture: true }) },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const log = { info: m => console.log(m), error: m => console.log(`::error::${m}`) }
  try {
    const r = await runSweep(realIo(), log, { dryRun: process.argv.includes('--dry-run') })
    process.exit(r.ok ? 0 : 1)
  } catch (e) {
    console.log(`::error::preview sweep stopped before deleting anything: ${e.message}`)
    process.exit(1)
  }
}
