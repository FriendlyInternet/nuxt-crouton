#!/usr/bin/env node
/**
 * Data seam for the Loop Station view (WS3, #931).
 *
 * The app ONLY renders — all compute lives in the scripts. This step stages
 * their output into public/data/ for the app to fetch:
 *
 *   - history.jsonl       ← the committed inventory (writeups/loop-station/history.jsonl)
 *   - accountability.json ← the findings × eval-ledger rollup (#1570)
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

// ── accountability.json (#1570) — reviewer/author scoreboard ─────────────────
// Compute stays in the scripts (observatory boundary): tally findings × ledger
// here, stage the ROLLUP for the app to render. Defensive — a missing source
// degrades to an empty board, never a failed build.
let accountabilitySource = null
try {
  const [{ parseFindings }, { parseLedger }, { tally }] = await Promise.all([
    import(path.join(REPO, 'scripts', 'eval-ledger', 'findings-schema.mjs')),
    import(path.join(REPO, 'scripts', 'eval-ledger', 'schema.mjs')),
    import(path.join(REPO, 'scripts', 'eval-ledger', 'accountability.mjs')),
  ])
  const findingsSrc = path.join(REPO, 'writeups', 'loop-station', 'findings.jsonl')
  const ledgerSrc = path.join(REPO, 'writeups', 'reports', 'eval-ledger.jsonl')
  const findingsText = fs.existsSync(findingsSrc) ? fs.readFileSync(findingsSrc, 'utf8') : ''
  const ledgerText = fs.existsSync(ledgerSrc) ? fs.readFileSync(ledgerSrc, 'utf8') : ''
  const { records: findings } = parseFindings(findingsText)
  const { records: ledger } = parseLedger(ledgerText)
  const { authors, gates, qualityGates } = tally(findings, ledger)
  fs.writeFileSync(
    path.join(OUT, 'accountability.json'),
    JSON.stringify({ authors, gates, qualityGates, findingCount: findings.length, generatedAt: new Date().toISOString() }, null, 2) + '\n'
  )
  accountabilitySource = findings.length > 0 ? 'committed' : 'empty'
  console.error(`[prepare-data] accountability.json ← findings×ledger (${findings.length} findings, ${authors.length} authors, ${gates.length} gates, ${qualityGates.length} quality gates)`)
} catch (err) {
  fs.writeFileSync(path.join(OUT, 'accountability.json'), JSON.stringify({ authors: [], gates: [], qualityGates: [], findingCount: 0 }) + '\n')
  console.error(`[prepare-data] accountability.json unavailable (${err.message}) → empty`)
}

// ── sources.json — where the accountability data came from, and when ─────────
fs.writeFileSync(
  path.join(OUT, 'sources.json'),
  JSON.stringify({ accountability: accountabilitySource, generatedAt: new Date().toISOString() }, null, 2) + '\n'
)
console.error(`[prepare-data] sources.json — accountability: ${accountabilitySource ?? 'none'}`)
