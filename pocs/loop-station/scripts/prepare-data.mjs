#!/usr/bin/env node
/**
 * Data seam for the Loop Station view (WS3, #931).
 *
 * The app ONLY renders — all compute lives in the scripts. This step stages
 * their output into public/data/ for the app to fetch:
 *
 *   - history.jsonl       ← the committed inventory (writeups/loop-station/history.jsonl)
 *   - first-reviews.json  ← weeklyFirstReviews over writeups/loop-station/first-reviews.json (#5559)
 *   - run-tokens.json     ← writeups/loop-station/run-tokens.json, as saved by scripts/run-tokens.mjs (#5667, #5668)
 *   - accountability.json ← findings.jsonl, counted per reviewer (#1570, #5572)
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

// ── first-reviews.json (#5559) — approved at the first build review, per full week ─
// weeklyFirstReviews is pure; importing first-reviews.mjs does not run its CLI (no gh).
try {
  const { weeklyFirstReviews } = await import(path.join(REPO, 'scripts', 'first-reviews.mjs'))
  const src = path.join(REPO, 'writeups', 'loop-station', 'first-reviews.json')
  const weeks = weeklyFirstReviews(JSON.parse(fs.readFileSync(src, 'utf8')))
  fs.writeFileSync(path.join(OUT, 'first-reviews.json'), JSON.stringify(weeks, null, 2) + '\n')
  console.error(`[prepare-data] first-reviews.json ← weeklyFirstReviews (${weeks.length} full weeks)`)
} catch (err) {
  fs.writeFileSync(path.join(OUT, 'first-reviews.json'), '[]\n')
  console.error(`[prepare-data] first-reviews.json unavailable (${err.message}) → empty`)
}

// ── run-tokens.json (#5667, #5668) — tokens per run, per full week ───────────
// Already shaped by scripts/run-tokens.mjs; copied as is. Missing or unreadable → empty list.
try {
  const src = path.join(REPO, 'writeups', 'loop-station', 'run-tokens.json')
  const weeks = fs.existsSync(src) ? JSON.parse(fs.readFileSync(src, 'utf8')) : []
  if (!Array.isArray(weeks)) throw new Error('not a JSON array')
  fs.writeFileSync(path.join(OUT, 'run-tokens.json'), JSON.stringify(weeks, null, 2) + '\n')
  console.error(`[prepare-data] run-tokens.json ← writeups/loop-station/run-tokens.json (${weeks.length} full weeks)`)
} catch (err) {
  fs.writeFileSync(path.join(OUT, 'run-tokens.json'), '[]\n')
  console.error(`[prepare-data] run-tokens.json unavailable (${err.message}) → empty`)
}

// ── accountability.json (#1570, #5572) — what the reviewers caught ───────────
// Compute stays in the scripts (observatory boundary): count findings per reviewer
// here, stage the ROLLUP for the app to render. Defensive — a missing source
// degrades to an empty board, never a failed build.
let accountabilitySource = null
try {
  const [{ parseFindings }, { tally }] = await Promise.all([
    import(path.join(REPO, 'scripts', 'eval-ledger', 'findings-schema.mjs')),
    import(path.join(REPO, 'scripts', 'eval-ledger', 'accountability.mjs')),
  ])
  const findingsSrc = path.join(REPO, 'writeups', 'loop-station', 'findings.jsonl')
  const findingsText = fs.existsSync(findingsSrc) ? fs.readFileSync(findingsSrc, 'utf8') : ''
  const { records: findings } = parseFindings(findingsText)
  const { gates, qualityGates } = tally(findings)
  fs.writeFileSync(
    path.join(OUT, 'accountability.json'),
    JSON.stringify({ gates, qualityGates, generatedAt: new Date().toISOString() }, null, 2) + '\n'
  )
  accountabilitySource = findings.length > 0 ? 'committed' : 'empty'
  console.error(`[prepare-data] accountability.json ← findings (${findings.length} findings, ${gates.length} gates, ${qualityGates.length} quality gates)`)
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
