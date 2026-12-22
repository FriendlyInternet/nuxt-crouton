#!/usr/bin/env node
/**
 * Loop Station advisor — the "should we bother the human?" gate (WS5, #933).
 *
 *   node .claude/skills/loop-station/advisor.mjs            # → findings JSON on stdout
 *   node .claude/skills/loop-station/advisor.mjs --pretty   # + human summary on stderr
 *
 * DETERMINISTIC by design. It reads the committed inventory history (WS1) and
 * surfaces *candidate* findings — scorecard reds, threshold crossings, sudden
 * growth — and decides whether anything is worth a human's attention. It writes
 * NO issue and runs NO LLM: it's the cheap gate in front of the (separate) LLM
 * advisor step, so the model only ever runs when there's genuinely something to
 * say (and never touches the deterministic trend — epic #926's boundary).
 *
 * Output: { actionable, generatedAt, tokenizer, latest, findings[] }. The CI
 * workflow sets `actionable` as a step output; only then does it invoke the LLM
 * to open/update ONE issue assigned to the maintainer with recommendations.
 *
 * It never judges a skill unused: the usage count misses chats and skills read
 * with the shell, so there is no dead-weight rule (#5535).
 *
 * No deps. Pure ESM. Also importable: `import { analyze } from './advisor.mjs'`.
 */

import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const HISTORY = join(ROOT, 'writeups/loop-station/history.jsonl')

// Tunable thresholds for what's worth flagging. Absolute reds reuse the scorecard;
// growth/redundancy-jump are advisor-specific deltas between consecutive points.
export const ADVISOR = {
  growthTokens: 2000, // always-on jumped this many tokens since last point
  growthPct: 12, // …or this %
  redundancyJumpPct: 5 // corpus redundancy rose this many points
}

function tok(r) {
  return r?.totals?.alwaysOnTokens ?? null
}

/**
 * @param {object[]} records  parsed history.jsonl records, oldest→newest
 * @returns {{actionable:boolean, tokenizer:string|null, latest:object|null, findings:object[]}}
 */
export function analyze(records) {
  const recs = (records || []).filter(Boolean)
  const latest = recs[recs.length - 1] || null
  const prev = recs.length > 1 ? recs[recs.length - 2] : null
  const findings = []
  if (!latest) return { actionable: false, tokenizer: null, latest: null, findings }

  const card = latest.scorecard || {}
  const push = (dim, severity, message, evidence) => findings.push({ dim, severity, message, evidence })

  // Absolute scorecard reds (the deterministic bands from WS1).
  if (card.length?.score === 'red') {
    push('length', 'high', 'Always-on context (CLAUDE.md, AGENTS.md and the skill/agent description lines) is in the red band.', {
      alwaysOnTokens: card.length.alwaysOnTokens ?? tok(latest),
      oversized: (card.length.oversized || []).slice(0, 5)
    })
  }
  if (card.redundancy?.score === 'red') {
    push('redundancy', 'medium', 'Corpus redundancy is in the red band.', {
      pct: card.redundancy.pct,
      topPairs: (latest.redundancy?.topPairs || []).slice(0, 3)
    })
  }
  if (card.driftRisk?.score === 'red') {
    push('drift-risk', 'medium', 'Several artifact pairs must be kept in sync (drift risk).', {
      pairs: card.driftRisk.pairs,
      examples: (card.driftRisk.examples || []).slice(0, 3)
    })
  }

  // Deltas vs the previous point (only meaningful with ≥2 points AND the same
  // ruler: same tokenizer — a heuristic point vs an API point is apples/oranges —
  // AND the same record schema — schema 3 started counting CLAUDE.md's @imports
  // (#2387), a +26% step that is a measurement change, not growth).
  if (prev && prev.tokenizer === latest.tokenizer && (prev.schema ?? 2) === (latest.schema ?? 2)) {
    const dTok = (tok(latest) ?? 0) - (tok(prev) ?? 0)
    const pct = tok(prev) ? (dTok / tok(prev)) * 100 : 0
    if (dTok >= ADVISOR.growthTokens || pct >= ADVISOR.growthPct) {
      push('growth', 'high', 'Always-on context grew sharply since the last merge.', {
        from: tok(prev),
        to: tok(latest),
        deltaTokens: dTok,
        deltaPct: Math.round(pct * 10) / 10,
        causedBy: latest.pr ? `#${latest.pr}` : latest.commit?.slice(0, 8)
      })
    }
    const dRed = (latest.redundancy?.pct ?? 0) - (prev.redundancy?.pct ?? 0)
    if (dRed >= ADVISOR.redundancyJumpPct) {
      push('redundancy-growth', 'medium', 'Redundancy rose noticeably since the last merge.', {
        from: prev.redundancy?.pct,
        to: latest.redundancy?.pct,
        delta: Math.round(dRed * 10) / 10
      })
    }
  }

  return { actionable: findings.length > 0, tokenizer: latest.tokenizer ?? null, latest, findings }
}

function readJsonl(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

export function readHistory(file = HISTORY) {
  return readJsonl(file)
}

/**
 * The `advisor-findings.json` shape the weekly advisor prompt reads — the only file
 * it reads, so the counter and why it fell back travel here (#5237).
 * @param {object[]} records
 * @param {{now?:string}} [opts]
 */
export function findingsReport(records, { now } = {}) {
  const result = analyze(records)
  const latest = result.latest
  return {
    actionable: result.actionable,
    generatedAt: now || new Date().toISOString(),
    tokenizer: result.tokenizer,
    tokenizerNote: latest?.tokenizerNote ?? null,
    latest: latest
      ? { commit: latest.commit, pr: latest.pr, alwaysOnTokens: tok(latest), scorecard: latest.scorecard?.overall }
      : null,
    findings: result.findings
  }
}

// ── CLI ───────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const records = readHistory()
  const out = findingsReport(records, { now: process.env.LOOP_STATION_NOW })
  const result = out
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')

  // Step output for the workflow gate (only invoke the LLM when actionable).
  if (process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(process.env.GITHUB_OUTPUT, `actionable=${result.actionable}\n`)
  }

  if (process.argv.includes('--pretty')) {
    process.stderr.write(
      `\n── Loop Station advisor ────────────────────────────────\n` +
        `points        ${records.length}\n` +
        `tokenizer     ${result.tokenizer}${result.tokenizerNote ? ` (${result.tokenizerNote})` : ''}\n` +
        `actionable    ${result.actionable ? 'YES' : 'no — nothing to report'}\n` +
        result.findings.map((f) => `  • [${f.severity}] ${f.dim}: ${f.message}`).join('\n') +
        (result.findings.length ? '\n' : '') +
        `────────────────────────────────────────────────────────\n`
    )
  }
}
