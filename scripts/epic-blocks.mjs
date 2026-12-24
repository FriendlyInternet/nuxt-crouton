#!/usr/bin/env node
// epic-blocks.mjs — the pipeline's numbers per 10 finished epics (#5682).
//
// Weeks can't be compared (one had 5 finished epics, another 24), so Loop Station's numbers are cut
// in periods of 10 finished epics instead. A finished epic = an issue labelled `epic`, closed as
// `completed`. From 2 Nov 2026 00:00 UTC the finished epics are sorted by closing time, then number,
// and cut in groups of 10; a period runs from the previous `to` (excluded) to its tenth epic's
// closing time (included). A leftover group of fewer than 10 is not a period yet.
//
// A period is saved only once `first-reviews.json` was read past its `to`, and a saved period is
// never rewritten: its epics are never counted again, also when one is reopened and closed again.
// A number that was not measured is `null`, never 0. Times are compared as dates, never as text.
//
//   node scripts/epic-blocks.mjs --records-dir <dir> --first-reviews <file> [--out writeups/loop-station/epic-blocks.json]
//
// Needs GH_TOKEN + GITHUB_REPOSITORY (closed issues are read with `gh api`, moving `since`).
// Exit 1 without writing on an empty/missing records folder, an unreadable --first-reviews, a
// failed `gh api` call, or an --out that is not `{ "periods": [...] }`.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadRecords } from './epic-numbers-run.mjs'
import { tokenStats, runTotal } from './lib/run-token-stats.mjs'
import { hasTokens } from './lib/token-totals.mjs'
import { median } from './lib/run-outcome.mjs'
import { readSince, PAGE } from './lib/read-since.mjs'

export const START = '2026-11-02T00:00:00Z'
export const TICKETS_FROM = '2026-12-22T08:00:00Z' // review runs save tokens only from 22 Dec 08:14 UTC
export const REPAIR = ['revise', 'fix-ci', 'conflict', 'ticket-revise']
const ISSUES_SINCE = '2026-11-01T00:00:00Z'
const SIZE = 10
const DEFAULT_OUT = 'writeups/loop-station/epic-blocks.json'

const ms = (t) => Date.parse(t || '')
const labelNames = (i) => (i?.labels || []).map((l) => (typeof l === 'string' ? l : l?.name))
const isEpic = (i) => labelNames(i).includes('epic')
const completed = (i) => i?.state_reason === 'completed' && Number.isFinite(ms(i?.closed_at))
const recTime = (r) => ms(r?.ended_at || r?.ts)
const recStart = (r) => ms(r?.started_at || r?.ts)

/** PURE. Sorted finished epics not in a saved period and closed after the last saved `to`. */
function freshEpics(epics, saved) {
  const used = new Set(saved.flatMap((p) => p.epics || []))
  const last = saved.length ? ms(saved[saved.length - 1].to) : -Infinity
  const after = Math.max(ms(START), last)
  return (epics || [])
    .filter((e) => isEpic(e) && completed(e) && !used.has(e.number) && ms(e.closed_at) > after)
    .sort((a, b) => ms(a.closed_at) - ms(b.closed_at) || a.number - b.number)
}

/** PURE. PR number → issue number, from the records that hold both. */
function prIssues(records) {
  const map = new Map()
  for (const r of records) if (r?.pr != null && r?.issue != null) map.set(Number(r.pr), Number(r.issue))
  return map
}

/** PURE. Issue number → its linked records (through `issue`, or through `pr` mapped to an issue). */
function recordsByIssue(records) {
  const prMap = prIssues(records)
  const byIssue = new Map()
  for (const r of records) {
    const n = r?.issue != null ? Number(r.issue) : r?.pr != null ? prMap.get(Number(r.pr)) : undefined
    if (n === undefined || !Number.isFinite(n)) continue
    if (!byIssue.has(n)) byIssue.set(n, [])
    byIssue.get(n).push(r)
  }
  return byIssue
}

/** PURE. `{ count, median }` of the tokens per measured ticket closed in the period. */
function ticketTokens(issues, byIssue, inPeriod) {
  const from = ms(TICKETS_FROM)
  const totals = []
  for (const i of issues || []) {
    if (isEpic(i) || !completed(i) || i.pull_request || !inPeriod(ms(i.closed_at))) continue
    const recs = byIssue.get(i.number) || []
    if (!recs.some((r) => r.stage === 'work')) continue
    const first = Math.min(...recs.map(recStart).filter(Number.isFinite))
    if (!(first >= from)) continue
    totals.push(recs.filter((r) => hasTokens(r.tokens)).reduce((s, r) => s + runTotal(r.tokens), 0))
  }
  const m = median(totals)
  return { count: totals.length, median: m === null ? null : Math.round(m) }
}

/**
 * PURE. The new periods, oldest first. Stops at the first period `firstReviews` was not read past.
 * @param {{ epics: any[], issues: any[], records: any[], firstReviews: { readUntil: string, rows?: any[], sentBack?: any[] }, saved?: any[] }} input
 */
export function epicBlocks({ epics, issues, records, firstReviews, saved = [] }) {
  const ctx = {
    issues,
    recs: (records || []).filter((r) => Number.isFinite(recTime(r))),
    byIssue: recordsByIssue(records || []),
    rows: firstReviews?.rows || [],
    back: firstReviews?.sentBack || [],
  }
  const readUntil = ms(firstReviews?.readUntil)
  const list = freshEpics(epics, saved)
  const out = []
  let from = saved.length ? saved[saved.length - 1].to : START
  for (let k = 0; k + SIZE <= list.length; k += SIZE) {
    const group = list.slice(k, k + SIZE)
    const to = group[SIZE - 1].closed_at
    if (!(readUntil > ms(to))) break
    out.push(periodRow(ctx, { n: saved.length + out.length + 1, from, to, group }))
    from = to
  }
  return out
}

/** PURE. Failed-item counts over the no-go rows. */
function countFailed(reviews) {
  const failed = {}
  for (const r of reviews.filter((x) => x.verdict === 'no-go')) {
    for (const id of r.failed || []) failed[id] = (failed[id] || 0) + 1
  }
  return failed
}

/** PURE. One period's numbers. */
function periodRow({ issues, recs, byIssue, rows, back }, { n, from, to, group }) {
  const lo = ms(from)
  const hi = ms(to)
  const inPeriod = (t) => t > lo && t <= hi
  const reviews = rows.filter((r) => inPeriod(ms(r.ts)))
  const periodRecs = recs.filter((r) => inPeriod(recTime(r)))
  const repairBy = Object.fromEntries(REPAIR.map((s) => [s, periodRecs.filter((r) => r.stage === s).length]))
  const stats = tokenStats(periodRecs)
  return {
    n,
    from,
    to,
    epics: group.map((e) => e.number),
    reviewed: reviews.length,
    approved: reviews.filter((r) => r.verdict === 'go').length,
    failed: countFailed(reviews),
    runs: stats.runs,
    repair: REPAIR.reduce((s, k) => s + repairBy[k], 0),
    repairBy,
    sentBack: back.filter((s) => inPeriod(ms(s.ts))).length,
    tickets: ticketTokens(issues, byIssue, inPeriod),
    stages: stats.stages,
    tokens: stats.withTokens === 0 ? null : stats.tokens,
  }
}

/** PURE. Saved entries are never touched; fresh periods are appended. */
export function mergeBlocks(saved, fresh) {
  return [...(saved || []), ...(fresh || [])]
}

const defaultGh = (path) =>
  JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))

/** Every closed issue (no PRs) updated since 1 Nov 2026. */
export async function readClosedIssues({ gh = defaultGh, repo = process.env.GITHUB_REPOSITORY } = {}) {
  const { items, calls } = await readSince({
    since: ISSUES_SINCE,
    gh,
    path: (s) => `repos/${repo}/issues?state=closed&sort=updated&direction=asc&per_page=${PAGE}&since=${encodeURIComponent(s)}`,
  })
  return { issues: items.filter((i) => !i.pull_request), calls }
}

/** Read everything, add the new periods to `out`, write atomically. Throws before writing on bad input. */
export async function runEpicBlocks({ recordsDir, firstReviewsPath, out = DEFAULT_OUT, gh = defaultGh, repo = process.env.GITHUB_REPOSITORY }) {
  const records = loadRecords(recordsDir)
  if (!records.length) throw new Error(`no run records in ${recordsDir}`)
  if (!firstReviewsPath) throw new Error('--first-reviews <file> is required')
  let firstReviews
  try { firstReviews = JSON.parse(readFileSync(firstReviewsPath, 'utf8')) } catch (e) { throw new Error(`cannot read ${firstReviewsPath}: ${e.message}`) }
  if (!Number.isFinite(ms(firstReviews?.readUntil)) || !Array.isArray(firstReviews?.rows)) throw new Error(`${firstReviewsPath} has no readUntil/rows`)
  let saved = []
  if (existsSync(out)) {
    const prev = JSON.parse(readFileSync(out, 'utf8'))
    if (!prev || !Array.isArray(prev.periods)) throw new Error(`${out} is not { "periods": [...] }`)
    saved = prev.periods
  }
  const { issues, calls } = await readClosedIssues({ gh, repo })
  const fresh = epicBlocks({ epics: issues, issues, records, firstReviews, saved })
  const tmp = `${out}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify({ periods: mergeBlocks(saved, fresh) }, null, 2) + '\n')
  renameSync(tmp, out)
  return { calls, added: fresh.length }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2)
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
  runEpicBlocks({ recordsDir: flag('--records-dir'), firstReviewsPath: flag('--first-reviews'), out: flag('--out') || DEFAULT_OUT })
    .then(({ calls, added }) => console.log(`epic-blocks: ${calls} calls, ${added} new period(s)`))
    .catch((e) => { console.error(`epic-blocks: ${e?.message || e}`); process.exit(1) })
}
