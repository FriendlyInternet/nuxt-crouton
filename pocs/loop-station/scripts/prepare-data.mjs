#!/usr/bin/env node
/**
 * Data seam for the Loop Station view (WS3, #931).
 *
 * The app ONLY renders — all compute lives in the scripts. This step stages
 * their output into public/data/ for the app to fetch:
 *
 *   - history.jsonl       ← the committed inventory (writeups/loop-station/history.jsonl)
 *   - epic-blocks.json    ← writeups/loop-station/epic-blocks.json, as saved (#5682)
 *   - accountability.json ← findings.jsonl in the newest period, counted per reviewer (#5683)
 *   - sources.json        ← where the accountability data came from and when it was staged
 *
 * Runs before dev/build. Defensive: a missing source degrades to an empty file
 * rather than failing the build. No deps.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const POC = path.join(HERE, '..')
const REPO = path.join(POC, '..', '..')
const OUT = path.join(POC, 'public', 'data')
fs.mkdirSync(OUT, { recursive: true })

// ── history.jsonl (WS1) ───────────────────────────────────────────────────────
const historySrc = path.join(REPO, 'writeups', 'loop-station', 'history.jsonl')
if (fs.existsSync(historySrc)) {
  fs.copyFileSync(historySrc, path.join(OUT, 'history.jsonl'))
  console.error('[prepare-data] history.jsonl ← writeups/loop-station/history.jsonl')
} else {
  fs.writeFileSync(path.join(OUT, 'history.jsonl'), '')
  console.error('[prepare-data] history.jsonl: source missing → empty')
}

// ── epic-blocks.json (#5682, #5683) — the numbers per 10 finished epics ──────
// Already shaped by scripts/epic-blocks.mjs; copied as is. Missing or unreadable → no periods.
let periods = []
try {
  const src = path.join(REPO, 'writeups', 'loop-station', 'epic-blocks.json')
  const file = fs.existsSync(src) ? JSON.parse(fs.readFileSync(src, 'utf8')) : { periods: [] }
  if (!Array.isArray(file?.periods)) throw new Error('no periods list')
  periods = file.periods
  fs.writeFileSync(path.join(OUT, 'epic-blocks.json'), JSON.stringify(file, null, 2) + '\n')
  console.error(`[prepare-data] epic-blocks.json ← writeups/loop-station/epic-blocks.json (${periods.length} periods)`)
} catch (err) {
  periods = []
  fs.writeFileSync(path.join(OUT, 'epic-blocks.json'), '{"periods":[]}\n')
  console.error(`[prepare-data] epic-blocks.json unavailable (${err.message}) → empty`)
}

// ── accountability.json (#1570, #5572) — what the reviewers caught ───────────
// Compute stays in the scripts (observatory boundary): count findings per reviewer
// here, stage the ROLLUP for the app to render. Only findings in the newest period count
// (#5683): `ts` after its `from`, up to and including its `to` — the window epic-blocks uses.
// No period → an empty board. Defensive — a missing source
// degrades to an empty board, never a failed build.
let accountabilitySource = null
try {
  const [{ parseFindings }, { tally }] = await Promise.all([
    import(path.join(REPO, 'scripts', 'eval-ledger', 'findings-schema.mjs')),
    import(path.join(REPO, 'scripts', 'eval-ledger', 'accountability.mjs')),
  ])
  const findingsSrc = path.join(REPO, 'writeups', 'loop-station', 'findings.jsonl')
  const findingsText = fs.existsSync(findingsSrc) ? fs.readFileSync(findingsSrc, 'utf8') : ''
  const { records: all } = parseFindings(findingsText)
  const newest = periods[periods.length - 1]
  const from = newest ? Date.parse(newest.from) : NaN
  const to = newest ? Date.parse(newest.to) : NaN
  const findings = all.filter((f) => { const t = Date.parse(f.ts); return t > from && t <= to })
  const { gates, qualityGates } = tally(findings)
  fs.writeFileSync(
    path.join(OUT, 'accountability.json'),
    JSON.stringify({ gates, qualityGates, generatedAt: new Date().toISOString() }, null, 2) + '\n'
  )
  accountabilitySource = findings.length > 0 ? 'committed' : 'empty'
  console.error(`[prepare-data] accountability.json ← findings in the newest period (${findings.length} of ${all.length} findings, ${gates.length} gates, ${qualityGates.length} quality gates)`)
} catch (err) {
  fs.writeFileSync(path.join(OUT, 'accountability.json'), JSON.stringify({ gates: [], qualityGates: [] }) + '\n')
  console.error(`[prepare-data] accountability.json unavailable (${err.message}) → empty`)
}

// ── sources.json — where the accountability data came from, and when ─────────
fs.writeFileSync(
  path.join(OUT, 'sources.json'),
  JSON.stringify({ accountability: accountabilitySource, generatedAt: new Date().toISOString() }, null, 2) + '\n'
)
console.error(`[prepare-data] sources.json — accountability: ${accountabilitySource ?? 'none'}`)
