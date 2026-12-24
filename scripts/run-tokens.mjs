#!/usr/bin/env node
// run-tokens.mjs — tokens per run, week by week (#5667). Reads the run records from a `pipeline-data`
// checkout and appends each finished Mon–Sun (UTC) week to writeups/loop-station/run-tokens.json:
//   node scripts/run-tokens.mjs --records-dir <dir> [--out <file>]
// A run counts in the week its `ended_at` (or `ts`) falls in. A run without a `tokens` object counts
// in `runs` but not in `withTokens` or the median. Weeks already in the file are never rewritten.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { tokenStats } from './lib/run-token-stats.mjs'
import { isoWeek } from './metrics/rollup.mjs'
import { loadRecords } from './epic-numbers-run.mjs'

const DAY = 86400000
const DEFAULT_OUT = 'writeups/loop-station/run-tokens.json'

/** Monday 00:00 UTC of the week holding `ms`, in ms. */
function weekStart(ms) {
  const d = new Date(ms)
  const day = (d.getUTCDay() + 6) % 7 // Mon=0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)
}

/**
 * One row per finished week (oldest first). Pure.
 * @param {any[]} records
 * @param {{ until: Date|number|string }} opts — a week is kept only when it ended by `until`.
 */
export function weeklyRunTokens(records, { until }) {
  const weeks = groupByFinishedWeek(records, toMs(until))
  return [...weeks.keys()]
    .sort((a, b) => a - b)
    .map((from) => weekRow(from, weeks.get(from)))
    .filter((row) => row.withTokens > 0)
}

const toMs = (t) => (t instanceof Date ? t.getTime() : typeof t === 'number' ? t : Date.parse(t))

/** Week start (ms) → records, for weeks that ended by `untilMs`. Undated records are skipped. */
function groupByFinishedWeek(records, untilMs) {
  const weeks = new Map()
  for (const rec of records || []) {
    const ms = Date.parse(rec?.ended_at || rec?.ts || '')
    if (!Number.isFinite(ms)) continue
    const from = weekStart(ms)
    if (from + 7 * DAY > untilMs) continue
    if (!weeks.has(from)) weeks.set(from, [])
    weeks.get(from).push(rec)
  }
  return weeks
}

/** One week's row; the counting lives in lib/run-token-stats.mjs (shared with epic-blocks.mjs, #5682). */
function weekRow(from, recs) {
  return { week: isoWeek(from), from: new Date(from).toISOString().slice(0, 10), ...tokenStats(recs) }
}

/** Existing entries stay as they are; fresh weeks not yet present are added. Sorted by `from`. */
export function mergeWeeks(existing, fresh) {
  const have = new Set((existing || []).map((r) => r.week))
  const out = [...(existing || []), ...(fresh || []).filter((r) => !have.has(r.week))]
  return out.sort((a, b) => String(a.from).localeCompare(String(b.from)))
}

/** Read records, merge into `out`, write atomically. Throws on a missing or empty records folder. */
export function runRunTokens({ recordsDir, out = DEFAULT_OUT, until = new Date() }) {
  const records = loadRecords(recordsDir)
  if (!records.length) throw new Error(`no run records in ${recordsDir}`)
  const existing = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : []
  if (!Array.isArray(existing)) throw new Error(`${out} is not a JSON array`)
  const rows = mergeWeeks(existing, weeklyRunTokens(records, { until }))
  const tmp = `${out}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(rows, null, 2) + '\n')
  renameSync(tmp, out)
  return { added: rows.length - existing.length }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const args = process.argv.slice(2)
    const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
    const recordsDir = flag('--records-dir')
    if (!recordsDir) throw new Error('--records-dir <dir> is required')
    const { added } = runRunTokens({ recordsDir, out: flag('--out') || DEFAULT_OUT })
    console.log(`run-tokens: added ${added} week(s)`)
  } catch (e) {
    console.error(`run-tokens: ${e?.message || e}`)
    process.exit(1)
  }
}
