// run-token-stats.mjs — runs, tokens and per-stage median tokens for a set of run records (#5667, #5682).
// Shared by run-tokens.mjs (per week) and epic-blocks.mjs (per 10 finished epics). Pure.
//
// A run without a `tokens` object counts in `runs` but not in `withTokens`, `tokens` or the median.
// A run's total is input + output + cache read + cache write; the median is rounded, `null` when a
// stage has no run that stored tokens.
import { hasTokens } from './token-totals.mjs'
import { median } from './run-outcome.mjs'

const PARTS = ['input', 'output', 'cache_read', 'cache_write']

/** Total tokens of one run's `tokens` object. */
export const runTotal = (t) => PARTS.reduce((s, k) => s + t[k], 0)

const roundOrNull = (m) => (m === null ? null : Math.round(m))

/** Stage → { runs, totals[] } where totals are the per-run token totals of runs with tokens. */
function byStage(recs) {
  const stages = new Map()
  for (const rec of recs) {
    const stage = rec.stage || 'unknown'
    if (!stages.has(stage)) stages.set(stage, { runs: 0, totals: [] })
    const s = stages.get(stage)
    s.runs++
    if (hasTokens(rec.tokens)) s.totals.push(runTotal(rec.tokens))
  }
  return stages
}

function sumTokens(recs) {
  const tokens = { input: 0, output: 0, cache_read: 0, cache_write: 0 }
  for (const rec of recs) for (const k of PARTS) tokens[k] += rec.tokens[k]
  return tokens
}

/**
 * @param {any[]} recs
 * @returns {{ runs: number, withTokens: number, tokens: Record<string, number>, stages: { stage: string, runs: number, withTokens: number, median: number|null }[] }}
 */
export function tokenStats(recs) {
  const counted = recs.filter((r) => hasTokens(r.tokens))
  const stages = byStage(recs)
  return {
    runs: recs.length,
    withTokens: counted.length,
    tokens: sumTokens(counted),
    stages: [...stages.keys()].sort().map((stage) => {
      const s = stages.get(stage)
      return { stage, runs: s.runs, withTokens: s.totals.length, median: roundOrNull(median(s.totals)) }
    }),
  }
}
