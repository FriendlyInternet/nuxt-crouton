/**
 * The housekeeping digest's Loop Station line (#5237): the latest inventory record,
 * plus the always-on change since the record before it.
 *
 * The change is only real when both records use the same ruler — the same token
 * counter and the same record schema. Schema 4 started counting the skill/agent
 * description lines; a tokenizer switch moves every number ~26%. Across either,
 * `deltaTokens` is `null` (the renderer prints "baseline") instead of a fake jump.
 *
 * Pure: takes parsed records, returns the readout. No I/O.
 */

const tok = (r) => r?.totals?.alwaysOnTokens ?? null

/**
 * @param {object|null} latest  newest history.jsonl record
 * @param {object|null} [prev]  the record before it
 */
export function loopStationReadout(latest, prev = null) {
  if (!latest) return null
  const sameRuler =
    !!prev &&
    (prev.schema ?? 2) === (latest.schema ?? 2) &&
    (prev.tokenizer ?? null) === (latest.tokenizer ?? null)
  return {
    alwaysOnTokens: tok(latest),
    redundancyPct: latest.redundancy?.pct ?? null,
    scorecard: latest.scorecard?.overall ?? null,
    tokenizer: latest.tokenizer ?? null,
    commit: latest.commit ?? null,
    deltaTokens: sameRuler && tok(latest) != null && tok(prev) != null ? tok(latest) - tok(prev) : null
  }
}
