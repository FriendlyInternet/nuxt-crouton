#!/usr/bin/env node
// accountability.mjs — what the reviewers caught (#1570, #5572).
// Counts findings.jsonl per review gate: the DEFECT gates (serious problems,
// ranked best-first by net catches) and the separate QUALITY lane (clean-ups,
// e.g. /simplify). No author is scored (#5572). Read-only, deterministic, no-deps,
// markdown/--json/--html — same shape as scoreboard.mjs.
//
// Usage:
//   node scripts/eval-ledger/accountability.mjs                 # markdown to stdout
//   node scripts/eval-ledger/accountability.mjs --json          # raw rollup as JSON
//   node scripts/eval-ledger/accountability.mjs --html          # standalone HTML view
//   node scripts/eval-ledger/accountability.mjs --findings <p>
//
// The tally is deterministic arithmetic over findings.jsonl — no LLM. Severity
// weights live in findings-schema.mjs (tune in one place).
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFindings, transactionsFor } from './findings-schema.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * The pure count — importable + unit-tested. Given validated findings, returns
 * { gates, qualityGates, transactions }.
 *   gates:        [{ agent, net, catches, falsePositives }]  DEFECT gates, best-first (net desc)
 *   qualityGates: [{ agent, net, fixes }]  the separate low-weight QUALITY lane (e.g. /simplify)
 *
 * Quality-class findings are kept apart from the serious-problem count (#1570):
 * a simplification isn't a defect.
 * @param {import('./findings-schema.mjs').FindingRecord[]} findings
 */
export function tally(findings) {
  const gates = new Map()   // agent → { net, catches, falsePositives }  (defect lane)
  const qGates = new Map()  // agent → { net, fixes }                    (quality lane)
  const G = (g) => gates.get(g) || gates.set(g, { agent: g, net: 0, catches: 0, falsePositives: 0 }).get(g)
  const Q = (g) => qGates.get(g) || qGates.set(g, { agent: g, net: 0, fixes: 0 }).get(g)

  const transactions = []
  for (const f of findings) {
    const isQuality = f.class === 'quality'
    for (const t of transactionsFor(f)) {
      transactions.push({ ...t, ts: f.ts, gate: f.gate, severity: f.severity, class: f.class || 'defect' })
      if (isQuality) applyQualityTx(Q(t.agent), t.delta)
      else applyDefectTx(G(t.agent), t.delta)
    }
  }

  const gateRows = [...gates.values()]
    .sort((x, y) => y.net - x.net || y.catches - x.catches || x.agent.localeCompare(y.agent))
  const qualityGateRows = [...qGates.values()]
    .sort((x, y) => y.net - x.net || x.agent.localeCompare(y.agent))

  return { gates: gateRows, qualityGates: qualityGateRows, transactions }
}

/** Quality lane: a positive delta is one clean-up fix. */
function applyQualityTx(g, delta) {
  g.net += delta
  if (delta > 0) g.fixes++
}

/** Defect lane: +w is a catch, −w a false positive. */
function applyDefectTx(g, delta) {
  g.net += delta
  if (delta > 0) g.catches++
  else if (delta < 0) g.falsePositives++
}

// ── CLI ───────────────────────────────────────────────────────────────────────
// Guard the CLI so importing tally() in a test doesn't run argv parsing / file IO.
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const argv = process.argv.slice(2)
  const findingsPath = flag('--findings') ?? join(ROOT, 'writeups/loop-station/findings.jsonl')
  const asJson = argv.includes('--json')
  const asHtml = argv.includes('--html')

  const findingsText = existsSync(findingsPath) ? readFileSync(findingsPath, 'utf8') : ''
  const { records: findings, errors: fErr } = parseFindings(findingsText)
  for (const e of fErr) console.error(`⚠ ${e}`)

  const { gates, qualityGates } = tally(findings)
  const generated = new Date().toISOString()

  if (asJson) {
    console.log(JSON.stringify({ generated, gates, qualityGates }, null, 2))
    process.exit(0)
  }

  const sign = (n) => (n > 0 ? `+${n}` : `${n}`)

  if (asHtml) {
    const gateRows = gates.length
      ? gates.map((g) => `      <tr><td><code>${esc(g.agent)}</code></td><td class="n">${sign(g.net)}</td>` +
          `<td class="n">${g.catches}</td><td class="n">${g.falsePositives}</td></tr>`).join('\n')
      : '      <tr><td colspan="4" class="empty">No defect findings recorded yet.</td></tr>'
    const qualitySection = qualityGates.length
      ? `  <h2>🧹 Quality gates <span style="font-weight:400;color:#888">— separate low-weight lane</span></h2>
  <table><thead><tr><th>Gate</th><th>Net</th><th>Fixes</th></tr></thead>
    <tbody>
${qualityGates.map((g) => `      <tr><td><code>${esc(g.agent)}</code></td><td class="n">${sign(g.net)}</td><td class="n">${g.fixes}</td></tr>`).join('\n')}
    </tbody></table>`
      : ''
    console.log(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>What the reviewers caught</title>
<style>
  body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:780px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
  h1{font-size:1.3rem} h2{font-size:1rem;margin-top:1.8rem} table{border-collapse:collapse;width:100%;margin-top:.6rem}
  th,td{padding:.45rem .6rem;border-bottom:1px solid #eaeaea;text-align:left}
  th{font-size:.78rem;text-transform:uppercase;letter-spacing:.03em;color:#666}
  td.n{text-align:right;font-variant-numeric:tabular-nums} code{background:#f5f5f5;padding:.05rem .3rem;border-radius:3px}
  .empty{color:#999;text-align:center} .meta{color:#888;font-size:.8rem;margin-top:1rem}
</style></head><body>
  <h1>🔎 What the reviewers caught <span style="font-weight:400;color:#888">· #1570</span></h1>
  <p>Problems the review gates found, counted once per PR when it merged. From <code>findings.jsonl</code>.</p>
  <h2>🔎 Review gates <span style="font-weight:400;color:#888">— best-first by net catches</span></h2>
  <table><thead><tr><th>Gate</th><th>Net</th><th>Catches</th><th>False +</th></tr></thead>
    <tbody>
${gateRows}
    </tbody></table>
${qualitySection}
  <p class="meta">Generated ${esc(generated)}. A finding scores only once confirmed; a rejected (false-positive) finding debits the gate.</p>
</body></html>`)
    process.exit(0)
  }

  // Markdown (mirrors scoreboard.mjs).
  const lines = []
  lines.push('<!-- GENERATED by scripts/eval-ledger/accountability.mjs — do not edit by hand. -->')
  lines.push('# 🔎 What the reviewers caught (#1570)')
  lines.push('')
  lines.push('Problems the review gates found, counted once per PR when it merged. From `findings.jsonl`.')
  lines.push('')
  lines.push('## 🔎 Review gates — best-first by net catches')
  lines.push('')
  if (!gates.length) {
    lines.push('_No defect findings recorded yet._')
  } else {
    lines.push('| Gate | Net | Catches | False + |')
    lines.push('|---|--:|--:|--:|')
    for (const g of gates) lines.push(`| \`${g.agent}\` | ${sign(g.net)} | ${g.catches} | ${g.falsePositives} |`)
  }
  if (qualityGates.length) {
    lines.push('')
    lines.push('## 🧹 Quality gates — separate low-weight lane')
    lines.push('')
    lines.push('| Gate | Net | Fixes |')
    lines.push('|---|--:|--:|')
    for (const g of qualityGates) lines.push(`| \`${g.agent}\` | ${sign(g.net)} | ${g.fixes} |`)
  }
  console.log(lines.join('\n'))

  function flag(name) {
    const i = argv.indexOf(name)
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined
  }
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}
