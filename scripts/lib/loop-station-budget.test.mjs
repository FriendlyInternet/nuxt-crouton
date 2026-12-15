// The housekeeping digest's Loop Station line must not show a measurement change as
// growth (#5237): schema 3 → 4 added the description lines (+4.6k), and a tokenizer
// switch moves every number ~26%. Across either, the delta is null ("baseline").
//
// Run: node --test scripts/lib/loop-station-budget.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loopStationReadout } from './loop-station-budget.mjs'

const rec = (over = {}) => ({
  schema: over.schema ?? 4,
  tokenizer: over.tokenizer ?? 'heuristic',
  commit: over.commit ?? 'abc1234',
  totals: { alwaysOnTokens: over.tokens ?? 21091 },
  redundancy: { pct: 2.4 },
  scorecard: { overall: 'amber' }
})

test('same schema and tokenizer → the real difference', () => {
  const r = loopStationReadout(rec({ tokens: 21091 }), rec({ tokens: 20000 }))
  assert.equal(r.deltaTokens, 1091)
  assert.equal(r.alwaysOnTokens, 21091)
  assert.equal(r.scorecard, 'amber')
  assert.equal(r.tokenizer, 'heuristic')
  assert.equal(r.redundancyPct, 2.4)
  assert.equal(r.commit, 'abc1234')
})

test('schema 3 → 4 → deltaTokens null (no fake "+4.6k")', () => {
  const r = loopStationReadout(rec({ schema: 4, tokens: 21091 }), rec({ schema: 3, tokens: 16457 }))
  assert.equal(r.deltaTokens, null)
  assert.equal(r.alwaysOnTokens, 21091)
})

test('a record with no schema counts as schema 2', () => {
  const noSchema = rec({ tokens: 100 })
  delete noSchema.schema
  assert.equal(loopStationReadout(rec({ schema: 2, tokens: 150 }), noSchema).deltaTokens, 50)
  assert.equal(loopStationReadout(rec({ schema: 3, tokens: 150 }), noSchema).deltaTokens, null)
})

test('tokenizer switch → deltaTokens null', () => {
  const r = loopStationReadout(rec({ tokenizer: 'anthropic', tokens: 16700 }), rec({ tokenizer: 'heuristic', tokens: 21091 }))
  assert.equal(r.deltaTokens, null)
})

test('no previous record → deltaTokens null; no latest → null', () => {
  assert.equal(loopStationReadout(rec(), null).deltaTokens, null)
  assert.equal(loopStationReadout(null, rec()), null)
})
