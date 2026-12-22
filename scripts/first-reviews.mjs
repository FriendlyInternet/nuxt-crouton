#!/usr/bin/env node
// first-reviews.mjs — save the first build-review answer of every PR (#5559).
//
// Rule: a PR counts once, by the first `go` or `no-go` our bots gave it, in the week of that
// answer. `needs-owner` is skipped (the next answer counts). A week is shown only when all of it
// has been read (it ended before `readUntil`).
//
// Reads the repo's issue comments sorted by update time, oldest first, from one day before the
// file's `readUntil` (from 2026-10-26 without a file). Paging continues with `since` = the last
// `updated_at`, never `page=2`: an edit during the read moves a comment to the end and would make a
// page skip one. Repeats are dropped by comment id. Reads with `gh api` so gh-wait covers it.
//
//   node scripts/first-reviews.mjs [--out writeups/loop-station/first-reviews.json]
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { markerValue } from './lib/marker.mjs'
import { byPipelineBot } from './lib/pipeline-author.mjs'
import { VERDICT_RE } from './lib/build-review-rounds.mjs'
import { isoWeek } from './metrics/rollup.mjs'

const START = Date.parse('2026-11-02T00:00:00Z') // first full week with build reviews
const WEEK = 7 * 864e5
const FIRST_SINCE = '2026-10-26T00:00:00Z'
const PAGE = 100

/** PURE. New rows `{ pr, ts, verdict }` for PRs not in `knownRows`, oldest first. */
export function firstReviews(comments = [], knownRows = []) {
  const seen = new Set(knownRows.map(r => r.pr))
  const answers = comments
    .filter(byPipelineBot)
    .map(c => ({ c, verdict: markerValue(c?.body, VERDICT_RE) }))
    .filter(a => a.verdict === 'go' || a.verdict === 'no-go')
    .sort((a, b) => Date.parse(a.c.created_at) - Date.parse(b.c.created_at))
  const rows = []
  for (const { c, verdict } of answers) {
    const pr = Number(String(c.issue_url || '').split('/').pop())
    if (!Number.isFinite(pr) || seen.has(pr)) continue
    seen.add(pr)
    rows.push({ pr, ts: c.created_at, verdict })
  }
  return rows
}

/** PURE. Full weeks (Mon–Sun UTC) from 2 Nov 2026 that ended before `readUntil`, oldest first. */
export function weeklyFirstReviews({ readUntil, rows = [] }) {
  const until = Date.parse(readUntil)
  const out = []
  for (let m = START; m + WEEK <= until; m += WEEK) {
    const inWeek = rows.filter(r => { const t = Date.parse(r.ts); return t >= m && t < m + WEEK })
    out.push({
      week: isoWeek(m),
      from: new Date(m).toISOString().slice(0, 10),
      reviewed: inWeek.length,
      approved: inWeek.filter(r => r.verdict === 'go').length,
    })
  }
  return out
}

const defaultGh = (path) =>
  JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))

/** Every repo issue comment updated since `since`. `gh(path)` returns one parsed page. */
export async function readComments({ since, gh = defaultGh, repo = process.env.GITHUB_REPOSITORY }) {
  const byId = new Map()
  let calls = 0
  for (;;) {
    const page = await gh(`repos/${repo}/issues/comments?sort=updated&direction=asc&per_page=${PAGE}&since=${encodeURIComponent(since)}`)
    calls++
    if (!Array.isArray(page)) throw new Error(`unexpected response at ${since}`)
    let added = 0
    for (const c of page) if (!byId.has(c.id)) { byId.set(c.id, c); added++ }
    if (page.length < PAGE) break
    const last = page[page.length - 1].updated_at
    if (last === since && added === 0) throw new Error(`page did not move forward at ${since}`)
    since = last
  }
  return { comments: [...byId.values()], calls }
}

/** The file text: one row per line. */
export function serialize({ readUntil, rows }) {
  const body = rows.map(r => `    ${JSON.stringify({ pr: r.pr, ts: r.ts, verdict: r.verdict })}`).join(',\n')
  return `{\n  "readUntil": ${JSON.stringify(readUntil)},\n  "rows": [\n${body}${rows.length ? '\n' : ''}  ]\n}\n`
}

async function main() {
  const i = process.argv.indexOf('--out')
  const out = i >= 0 ? process.argv[i + 1] : 'writeups/loop-station/first-reviews.json'
  const readUntil = new Date().toISOString()
  const prev = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null
  const known = prev?.rows || []
  const since = prev?.readUntil
    ? new Date(Date.parse(prev.readUntil) - 864e5).toISOString()
    : FIRST_SINCE
  const { comments, calls } = await readComments({ since })
  const answers = comments.filter(c => byPipelineBot(c) && /^(go|no-go)$/.test(markerValue(c?.body, VERDICT_RE) || '')).length
  const fresh = firstReviews(comments, known)
  const rows = [...known, ...fresh].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || a.pr - b.pr)
  writeFileSync(`${out}.tmp`, serialize({ readUntil, rows }))
  renameSync(`${out}.tmp`, out)
  console.log(`first-reviews: ${calls} calls, ${answers} answers, ${fresh.length} new rows`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(`first-reviews: ${e.message}`); process.exit(1) })
}
