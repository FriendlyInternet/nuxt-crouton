// token-totals.mjs — add up the per-run token split stored in run records (#5478). Pure; the CLI
// (scripts/token-totals.mjs) reads the records from a `pipeline-data` checkout and prints the table.
//
// A row per UTC day × stage, plus one `TOTAL` row per day. A record without a `tokens` object (older
// rows, or workflows that do not report tokens) still counts as a run, in `runs_without_tokens`.

const PARTS = ['input', 'output', 'cache_read', 'cache_write']

const dayOf = (r) => String(r?.ended_at || r?.ts || '').slice(0, 10)
export const hasTokens = (t) => t && typeof t === 'object' && PARTS.every((k) => typeof t[k] === 'number' && Number.isFinite(t[k]))
const emptyRow = (day, stage) => ({ day, stage, runs: 0, runs_without_tokens: 0, input: 0, output: 0, cache_read: 0, cache_write: 0 })

function addTo(row, rec) {
  row.runs++
  if (!hasTokens(rec.tokens)) { row.runs_without_tokens++; return }
  for (const k of PARTS) row[k] += rec.tokens[k]
}

/**
 * Totals per UTC day and stage. Days ascending, stages alphabetical, each day's `TOTAL` row last.
 * `since` (YYYY-MM-DD) drops earlier days. Records with no usable date are skipped.
 * @param {any[]} records
 * @param {{ since?: string }} [opts]
 */
export function totalTokens(records, { since } = {}) {
  const groups = new Map() // `${day}\t${stage}` → row
  for (const rec of records || []) {
    const day = dayOf(rec)
    if (!inRange(day, since)) continue
    const stage = rec.stage || 'unknown'
    const key = `${day}\t${stage}`
    if (!groups.has(key)) groups.set(key, emptyRow(day, stage))
    addTo(groups.get(key), rec)
  }
  const rows = [...groups.values()].sort((a, b) => a.day.localeCompare(b.day) || a.stage.localeCompare(b.stage))
  return withDayTotals(rows)
}

const inRange = (day, since) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !(since && day < since)

/** Insert a `TOTAL` row after each day's stage rows (rows already sorted by day). */
function withDayTotals(rows) {
  const out = []
  let total = null
  for (const row of rows) {
    if (total && total.day !== row.day) out.push(total)
    if (!total || total.day !== row.day) total = emptyRow(row.day, 'TOTAL')
    out.push(row)
    sumInto(total, row)
  }
  if (total) out.push(total)
  return out
}

function sumInto(total, row) {
  total.runs += row.runs
  total.runs_without_tokens += row.runs_without_tokens
  for (const k of PARTS) total[k] += row[k]
}

const COLS = ['day', 'stage', 'runs', 'runs_without_tokens', ...PARTS]

/** A fixed-width text table of `totalTokens` rows. */
export function formatTotals(rows) {
  if (!rows?.length) return 'no run records in range'
  const cells = [COLS, ...rows.map((r) => COLS.map((c) => String(r[c])))]
  const widths = COLS.map((_, i) => Math.max(...cells.map((row) => row[i].length)))
  return cells
    .map((row) => row.map((v, i) => (i < 2 ? v.padEnd(widths[i]) : v.padStart(widths[i]))).join('  ').trimEnd())
    .join('\n')
}
