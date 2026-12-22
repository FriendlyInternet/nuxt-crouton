#!/usr/bin/env node
// record-run.mjs — write ONE record per workflow RUN to the `pipeline-data` branch (#3251).
//
// Called by the final `record-outcome` job of each agent workflow (`needs:` every other job,
// `if: always()`). Read-only against issues/PRs: it only GETs, then PUTs one file
//   records/<yyyy-mm-dd>/<run_id>-<attempt>.json
// on an orphan branch. Distinct paths never conflict, and main/epic branches are untouched.
//
// Silent no-op guard: the record job's output says what it wrote (or why it could not). A ledger
// failure NEVER fails the run — this script always exits 0.
//
// Env: REPO, RUN_ID, RUN_ATTEMPT, WORKFLOW_FILE, STAGE, ISSUE | PR | BRANCH, NEEDS_JSON, RL_START,
//      TOKEN_KIND, GH_TOKEN (read), DATA_TOKEN (contents:write on the data branch).
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { validate } from './schema.mjs'
import { classify, joinRuns, legacyClassifyComment } from '../lib/run-outcome.mjs'
import { readRateLimit, diffRateLimit } from '../lib/rate-limit.mjs'
import { noCommitReason } from '../lib/fix-bot-precheck.mjs'
import { waitingFetch } from '../lib/github-fetch.mjs'

const BOT = 'nuxt-harness[bot]'
export const DATA_BRANCH = 'pipeline-data'

/** Model for a tier from `.claude/pipeline-models.json` (the file every workflow resolves from); 'unknown' if unreadable. */
export function tierModel(tier, path = '.claude/pipeline-models.json') {
  try { return JSON.parse(readFileSync(path, 'utf8'))[tier || 'default'] || 'unknown' } catch { return 'unknown' }
}

export function conclusionOf(needsJson) {
  let needs = {}
  try { needs = JSON.parse(needsJson || '{}') } catch { /* unreadable → unknown */ }
  const results = Object.values(needs).map((n) => n?.result)
  if (results.includes('cancelled')) return 'cancelled'
  if (results.includes('failure')) return 'failure'
  if (results.includes('success')) return 'success'
  return results.length ? 'skipped' : 'unknown'
}

/**
 * Is an in-flight workflow run about the same ticket as ours? Agent runs all run on `main` with an
 * empty `pull_requests`, so branch/PR matching alone never fires (#3364). Match on:
 *  1. a non-comment run whose title names one of our subjects as `#N` (every dispatch run-name);
 *     comment runs are skipped here — their title is the issue's free text, which can cite others;
 *  2. a comment-triggered run whose title equals the subject issue's title;
 *  3. fallback: its head branch is our work branch, or it lists our PR.
 */
export function runMatchesSubject(run, { subjects = [], title = null, branch = null, pr = null } = {}) {
  if (!run) return false
  const display = String(run.display_title ?? '')
  const byTitle = run.event === 'issue_comment' ? Boolean(title) && display === title : titleNamesSubject(display, subjects)
  return byTitle || onWorkBranchOrPr(run, branch, pr)
}

const titleNamesSubject = (display, subjects) =>
  [...display.matchAll(/#(\d+)\b/g)].some((m) => subjects.includes(Number(m[1])))

const onWorkBranchOrPr = (run, branch, pr) =>
  Boolean(branch && run.head_branch === branch) || Boolean(pr && (run.pull_requests || []).some((p) => p.number === pr))

/** The subject issue/PR title (comment-triggered runs carry it as their run title); null if unreadable. */
export async function subjectTitle(api, repo, n) {
  if (!n) return null
  try {
    const t = (await api(`/repos/${repo}/issues/${n}`))?.title
    return typeof t === 'string' && t ? t : null
  } catch { return null }
}

/**
 * Build the record. `api(path)` → parsed JSON (GET); `listRecords(date)` → sibling records.
 * Everything is injectable so the tests never touch the network.
 */
// fallow-ignore-next-line complexity -- one flat field-by-field assembly of the outcome record from run/PR/comment facts; each branch is a distinct fallback, covered by run-outcome.test.mjs (#3251)
export async function buildRecord({ env, api, listRecords, rlEnd, now = new Date() }) {
  const repo = env.REPO
  const run = await api(`/repos/${repo}/actions/runs/${env.RUN_ID}`)
  const start = run.run_started_at || run.created_at
  const end = now.toISOString()
  // (backfill passes the run's own end time as `now`)
  const win = { start, end }

  // Subjects: the issue, and the PR whose head is the work branch.
  let issue = env.ISSUE ? Number(env.ISSUE) : null
  let pr = env.PR ? Number(env.PR) : null
  const branch = env.BRANCH || (issue ? `work-${issue}` : null)
  if (!pr && branch) {
    try {
      const [owner] = repo.split('/')
      const prs = await api(`/repos/${repo}/pulls?state=all&head=${owner}:${encodeURIComponent(branch)}&per_page=5`)
      pr = prs?.[0]?.number ?? null
    } catch { /* no PR yet */ }
  }
  const subjects = [...new Set([issue, pr].filter(Boolean))]

  const comments = []
  for (const n of subjects) {
    try {
      const list = await api(`/repos/${repo}/issues/${n}/comments?since=${encodeURIComponent(start)}&per_page=100`)
      comments.push(...list.filter((c) => c.user?.login === BOT))
    } catch { /* unreadable subject → counted as no comments */ }
  }
  let reviews = []
  if (pr) {
    try { reviews = (await api(`/repos/${repo}/pulls/${pr}/reviews?per_page=100`)).filter((r) => r.user?.login === BOT) } catch { /* ignore */ }
  }
  let commits = []
  try {
    commits = pr
      ? await api(`/repos/${repo}/pulls/${pr}/commits?per_page=100`)
      : branch ? await api(`/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&since=${encodeURIComponent(start)}&per_page=100`) : []
  } catch { /* ignore */ }

  // Overlap: sibling records for the same workflow + subject whose window intersects ours.
  let siblings = []
  try {
    siblings = (await listRecords(start.slice(0, 10)))
      .filter((r) => r.workflow === env.WORKFLOW_FILE && ((issue && r.issue === issue) || (pr && r.pr === pr)))
      .map((r) => ({ run_id: r.run_id, start: r.started_at, end: r.ended_at }))
  } catch { /* ignore */ }
  // Runs still in flight have no record yet, so also list the workflow's runs: each of two
  // overlapping runs sees the other here, so BOTH rows are flagged (not only the later one).
  const title = await subjectTitle(api, repo, issue || pr)
  try {
    const wf = await api(`/repos/${repo}/actions/workflows/${env.WORKFLOW_FILE}/runs?created=%3E%3D${encodeURIComponent(start.slice(0, 10))}&per_page=100`)
    for (const r of wf?.workflow_runs || []) {
      // Same subject only (title `#N`, comment-run issue title, or branch/PR fallback).
      if (!runMatchesSubject(r, { subjects, title, branch, pr }) || String(r.id) === String(env.RUN_ID) || siblings.some((x) => String(x.run_id) === String(r.id))) continue
      siblings.push({ run_id: r.id, start: r.run_started_at || r.created_at, end: r.updated_at || end })
    }
  } catch { /* ignore */ }
  const joined = joinRuns({ run_id: env.RUN_ID, start, end }, siblings, comments)
  const mine = comments.filter((c) => !joined.excludeIds.includes(c.id))

  const { produced, produced_ids, produced_refs } = classify({ comments: mine, reviews, commits }, win, env.RULE === 'legacy' ? legacyClassifyComment : undefined)
  const rl = diffRateLimit(env.RL_START ? safeJson(env.RL_START) : null, rlEnd)

  const record = {
    ts: end,
    flow: env.WORKFLOW_FILE,
    harness: env.HARNESS || 'pi',
    model: env.MODEL || tierModel(env.MODEL_TIER),
    issue, pr,
    stage: env.STAGE || 'unknown',
    run_id: env.RUN_ID,
    attempt: env.RUN_ATTEMPT || '1',
    workflow: env.WORKFLOW_FILE,
    started_at: start,
    ended_at: end,
    conclusion: conclusionOf(env.NEEDS_JSON),
    produced,
    produced_ids,
    produced_refs,
    overlap: joined.overlap,
    attribution: joined.attribution,
    source: env.SOURCE || 'live',
    rule: env.RULE === 'legacy' ? 'legacy' : 'marker',
    api_calls: rl.api_calls,
    api_calls_reason: rl.reason,
    token: env.TOKEN_KIND === 'app' ? 'app' : 'github_token',
    ref: `https://github.com/${repo}/actions/runs/${env.RUN_ID}`,
  }
  // #5478: the pi job's token split (work-pi / decompose-pi `usage` output); null when absent.
  const usage = tokensFromNeeds(env.NEEDS_JSON)
  record.tokens = usage.tokens
  if (typeof usage.turns === 'number') record.turns = usage.turns
  // #4317: a fixer run that pushed no fix names one reason; `precheck` is the still-red verdict.
  if (env.STAGE === 'fix-ci') {
    const needs = safeJson(env.NEEDS_JSON) || {}
    record.no_commit_reason = noCommitReason(needs)
    record.precheck = needs.fixbot?.outputs?.precheck || null
  }
  const res = validate(record)
  if (!res.ok) throw new Error(`record invalid: ${res.errors.join('; ')}`)
  return res.record
}

const safeJson = (s) => { try { return JSON.parse(s) } catch { return null } }

/**
 * The run's token split from the needed jobs' outputs (#5478): the first `outputs.usage` that
 * parses to {input,output,cacheRead,cacheWrite} with all four finite and ≥ 0. Never zeros: a
 * missing or unreadable usage gives `{ tokens: null, turns: null }`.
 */
export function tokensFromNeeds(needsJson) {
  const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  for (const job of Object.values(safeJson(needsJson) || {})) {
    const u = safeJson(job?.outputs?.usage)
    if (!u || typeof u !== 'object' || ![u.input, u.output, u.cacheRead, u.cacheWrite].every(ok)) continue
    return {
      tokens: { input: u.input, output: u.output, cache_read: u.cacheRead, cache_write: u.cacheWrite },
      turns: ok(u.turns) ? u.turns : null,
    }
  }
  return { tokens: null, turns: null }
}

/**
 * Write one file via the contents API. Creates the orphan branch on first use. Retries 409/422.
 * `overwrite` (#3253): update the file if it exists — each attempt GETs its current `sha` (GitHub answers
 * 422 to an update without one), so a parallel writer's update is picked up on retry. Default false:
 * the per-run records are always new files.
 */
// fallow-ignore-next-line complexity -- contents-API write with bounded 409/422 retry and first-use branch creation; the branches are the retry policy (#3251)
export async function writeRecord({ repo, token, record, path: customPath, message, overwrite = false, fetchImpl = waitingFetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const base = process.env.GITHUB_API_URL || 'https://api.github.com'
  const call = async (method, path, body) => {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    let json = null
    try { json = await res.json() } catch { /* empty body */ }
    return { status: res.status, json }
  }

  const ref = await call('GET', `/repos/${repo}/git/ref/heads/${DATA_BRANCH}`)
  if (ref.status === 404) {
    const blob = await call('POST', `/repos/${repo}/git/trees`, { tree: [{ path: 'README.md', mode: '100644', type: 'blob', content: 'Per-run pipeline records (#3251). One JSON file per workflow run under records/<date>/. Machine-written; do not edit.\n' }] })
    if (blob.status >= 300) throw new Error(`could not create data tree: HTTP ${blob.status}`)
    const commit = await call('POST', `/repos/${repo}/git/commits`, { message: 'chore(data): init pipeline-data', tree: blob.json.sha, parents: [] })
    if (commit.status >= 300) throw new Error(`could not create data commit: HTTP ${commit.status}`)
    const mk = await call('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${DATA_BRANCH}`, sha: commit.json.sha })
    if (mk.status >= 300 && mk.status !== 422) throw new Error(`could not create ${DATA_BRANCH}: HTTP ${mk.status}`) // 422 = a parallel run made it first
  } else if (ref.status >= 300) {
    throw new Error(`could not read ${DATA_BRANCH}: HTTP ${ref.status}`)
  }

  const path = customPath || `records/${record.started_at.slice(0, 10)}/${record.run_id}-${record.attempt}.json`
  const content = Buffer.from(JSON.stringify(record, null, 2) + '\n').toString('base64')
  for (let attempt = 1; attempt <= 3; attempt++) {
    let sha
    if (overwrite) {
      const cur = await call('GET', `/repos/${repo}/contents/${path}?ref=${DATA_BRANCH}`)
      if (cur.status === 200 && cur.json?.sha) sha = cur.json.sha // 404 = a new file, no sha
    }
    const put = await call('PUT', `/repos/${repo}/contents/${path}`, { message: message || `data: run ${record.run_id} (${record.workflow})`, content, branch: DATA_BRANCH, ...(sha ? { sha } : {}) })
    if (put.status < 300) return path
    if ((put.status === 409 || put.status === 422) && attempt < 3) { await sleep(200 + Math.random() * 800 * attempt); continue }
    throw new Error(`write ${path} failed: HTTP ${put.status}`)
  }
  return path
}

async function main() {
  const env = process.env
  try {
    const base = env.GITHUB_API_URL || 'https://api.github.com'
    const api = async (path) => {
      const res = await waitingFetch(`${base}${path}`, { headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json' } })
      if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`)
      return res.json()
    }
    const listRecords = async (date) => {
      const res = await waitingFetch(`${base}/repos/${env.REPO}/contents/records/${date}?ref=${DATA_BRANCH}`, { headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json' } })
      if (!res.ok) return []
      const files = await res.json()
      const out = []
      for (const f of files.slice(-50)) {
        try { out.push(await (await fetch(f.download_url)).json()) } catch { /* skip */ }
      }
      return out
    }
    const rlEnd = await readRateLimit(env.GH_TOKEN)
    const record = await buildRecord({ env, api, listRecords, rlEnd })
    if (!env.DATA_TOKEN) {
      console.log(`::notice::run record not written (no data token). Would have been: ${JSON.stringify(record)}`)
      return
    }
    const path = await writeRecord({ repo: env.REPO, token: env.DATA_TOKEN, record })
    console.log(`recorded run ${record.run_id} → ${DATA_BRANCH}:${path} produced=${record.produced.join(',')} api_calls=${record.api_calls}`)
  } catch (e) {
    console.log(`::notice::run record skipped: ${e?.message || e}`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await main()
  process.exit(0)
}
