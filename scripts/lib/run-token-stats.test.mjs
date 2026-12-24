// run-token-stats.test.mjs — shared runs/tokens/median-per-stage counter (#5682).
//   node --test scripts/lib/run-token-stats.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenStats, runTotal } from './run-token-stats.mjs'

const tok = (input, output = 0, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write })

test('T11 — median per stage: odd = the middle, even = the rounded mean of the middle two', () => {
  const odd = tokenStats([
    { stage: 'plan', tokens: tok(50, 50) },
    { stage: 'plan', tokens: tok(100, 50, 25, 25) },
    { stage: 'plan', tokens: tok(900) },
  ])
  assert.deepEqual(odd.stages, [{ stage: 'plan', runs: 3, withTokens: 3, median: 200 }])
  assert.deepEqual(odd.tokens, { input: 1050, output: 100, cache_read: 25, cache_write: 25 })
  const even = tokenStats([{ stage: 'work', tokens: tok(100) }, { stage: 'work', tokens: tok(201) }])
  assert.equal(even.stages[0].median, 151)
})

test('T11 — a run without tokens counts in runs, not in withTokens; a stage with no tokens has median null', () => {
  const s = tokenStats([
    { stage: 'plan', tokens: tok(100) },
    { stage: 'plan' },
    { stage: 'fix-ci' },
    { tokens: tok(7) },
  ])
  assert.deepEqual(Object.keys(s), ['runs', 'withTokens', 'tokens', 'stages'])
  assert.equal(s.runs, 4)
  assert.equal(s.withTokens, 2)
  assert.deepEqual(s.stages, [
    { stage: 'fix-ci', runs: 1, withTokens: 0, median: null },
    { stage: 'plan', runs: 2, withTokens: 1, median: 100 },
    { stage: 'unknown', runs: 1, withTokens: 1, median: 7 },
  ])
  assert.equal(runTotal(tok(1, 2, 3, 4)), 10)
})
