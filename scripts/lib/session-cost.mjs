/**
 * Read an agent session transcript → its metered cost (#1268).
 *
 * One reader for both harnesses, auto-detecting exact vs computed per turn:
 *   • pi turns report `usage.cost.total` (EXACT — use it verbatim)
 *   • claude turns carry only token counts (COMPUTED — price via anthropic-pricing)
 *
 * Shared by scripts/cost-report.mjs (the on-demand report) and the loop-station
 * trace collector (the CI rollup), so the "what did this run cost?" logic lives
 * in one tested place instead of being copy-pasted.
 *
 * No deps beyond the sibling price table. Pure ESM.
 */

import fs from 'node:fs'
import { costForUsage, tokensForUsage } from './anthropic-pricing.mjs'

/**
 * Parse one NDJSON transcript line → {usage, model} for a billable assistant turn, or null.
 * Only assistant turns carry usage; both harnesses set `message.role='assistant'` there
 * (pi's top-level type is 'message', claude's is 'assistant' — so key off role, not type).
 */
// fallow-ignore-next-line complexity -- defensive two-schema NDJSON parser; cyclomatic is null-guard noise (?./??), not logic. Covered by session-cost.test.mjs (#1268)
export function parseUsageLine(line) {
  let j
  try {
    j = JSON.parse(line)
  } catch {
    return null
  }
  const m = j.message
  if (m?.role && m.role !== 'assistant') return null
  const usage = m?.usage ?? j.usage
  // Claude Code logs the SAME assistant response 2-3× (identical message.id, different line
  // uuid) — carry the id so the summer counts each API message once, not per log line (#1268).
  return usage ? { usage, model: m?.model ?? j.model ?? null, id: m?.id ?? null } : null
}

/**
 * Price a pi usage object ({input,output,cacheRead,cacheWrite}) via the Anthropic table.
 * Used when pi reports cost 0 (subscription bridge) but kept token counts — an ESTIMATE.
 */
export function costForPiUsage(usage, model) {
  const u = usage || {}
  return costForUsage(
    {
      input_tokens: u.input ?? u.input_tokens ?? 0,
      output_tokens: u.output ?? u.output_tokens ?? 0,
      cache_read_input_tokens: u.cacheRead ?? u.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: u.cacheWrite ?? u.cache_creation_input_tokens ?? 0,
    },
    model
  )
}

/** Token count of a pi-shaped usage (input/output/cacheRead/cacheWrite); 0 for claude shape. */
function piTokens(u) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return n(u?.input) + n(u?.output) + n(u?.cacheRead) + n(u?.cacheWrite)
}

/**
 * One turn's tokens split into input/output/cacheRead/cacheWrite (#5478). Sums the claude-shape
 * fields the way tokensForUsage does plus the pi-shape fields the way piTokens does, so the four
 * parts always add up to `tokensForUsage(u) + piTokens(u)`.
 */
function splitForUsage(u) {
  const c = (v) => Number(v) || 0 // same coercion as anthropic-pricing tokensForUsage
  const p = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0) // same as piTokens
  return {
    input: c(u?.input_tokens) + p(u?.input),
    output: c(u?.output_tokens) + p(u?.output),
    cacheRead: c(u?.cache_read_input_tokens) + p(u?.cacheRead),
    cacheWrite: c(u?.cache_creation_input_tokens) + p(u?.cacheWrite),
  }
}

/** Yield each billable assistant turn from raw NDJSON text. */
export function* usageTurns(text) {
  for (const line of String(text).split('\n')) {
    const turn = line.trim() && parseUsageLine(line)
    if (turn) yield turn
  }
}

/**
 * Sum a session's cost from its NDJSON text. Returns {usd, tokens, split, turns, model, exact};
 * `split` ({input,output,cacheRead,cacheWrite}) always adds up to `tokens` (#5478).
 * `exact` is false if any turn had to be priced from tokens (i.e. a claude/computed session).
 */
// fallow-ignore-next-line complexity -- linear accumulation over turns; the branch count is the exact-vs-computed pick + the dedup guard, not nesting. Covered by session-cost.test.mjs (#1268)
export function costFromText(text) {
  let usd = 0, estimatedUsd = 0, tokens = 0, turns = 0, model = null, exact = true
  const split = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const seen = new Set() // dedup claude's repeated message.id logs; pi turns have no id → always count
  for (const { usage, model: m, id } of usageTurns(text)) {
    if (id) {
      if (seen.has(id)) continue
      seen.add(id)
    }
    const reported = usage.cost?.total
    if (typeof reported === 'number' && !(reported === 0 && tokensForUsage(usage) + piTokens(usage) > 0)) usd += reported
    else if (typeof reported === 'number') {
      // pi on a subscription reports 0 but keeps token counts → computed estimate
      const est = costForPiUsage(usage, m || model)
      usd += est
      estimatedUsd += est
      exact = false
    } else {
      const est = costForUsage(usage, m || model)
      usd += est
      estimatedUsd += est
      exact = false
    }
    tokens += tokensForUsage(usage) + piTokens(usage)
    const s = splitForUsage(usage)
    split.input += s.input; split.output += s.output; split.cacheRead += s.cacheRead; split.cacheWrite += s.cacheWrite
    turns++
    model = m || model
  }
  return { usd: Math.round(usd * 1e6) / 1e6, estimatedUsd: Math.round(estimatedUsd * 1e6) / 1e6, tokens, split, turns, model, exact }
}

/** Same as costFromText but reads the file (returns a zero row on any read error). */
export function costFromFile(file) {
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return { usd: 0, estimatedUsd: 0, tokens: 0, split: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, turns: 0, model: null, exact: true }
  }
  return costFromText(text)
}
