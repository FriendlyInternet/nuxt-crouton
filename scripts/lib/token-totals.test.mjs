import { test } from 'node:test'
import assert from 'node:assert/strict'
import { totalTokens, formatTotals, hasTokens } from './token-totals.mjs'

const tk = (input, output, cache_read, cache_write) => ({ input, output, cache_read, cache_write })
const records = [
  { ts: '2026-12-17T08:00:00Z', ended_at: '2026-12-17T08:00:00Z', stage: 'work', tokens: tk(100, 20, 1000, 50) },
  { ts: '2026-12-18T09:00:00Z', ended_at: '2026-12-18T09:00:00Z', stage: 'work', tokens: tk(100, 20, 1000, 50) },
  { ts: '2026-12-18T10:00:00Z', ended_at: '2026-12-18T10:00:00Z', stage: 'work', tokens: tk(10, 5, 0, 0) },
  { ts: '2026-12-18T11:00:00Z', ended_at: '2026-12-18T11:00:00Z', stage: 'plan', tokens: null },
]

// covers: T7
test('#5478 T7: totals per day and stage, a TOTAL row per day, runs without tokens counted; --since drops earlier days', () => {
  const rows = totalTokens(records, { since: '2026-12-18' })
  assert.deepEqual(rows, [
    { day: '2026-12-18', stage: 'plan', runs: 1, runs_without_tokens: 1, input: 0, output: 0, cache_read: 0, cache_write: 0 },
    { day: '2026-12-18', stage: 'work', runs: 2, runs_without_tokens: 0, input: 110, output: 25, cache_read: 1000, cache_write: 50 },
    { day: '2026-12-18', stage: 'TOTAL', runs: 3, runs_without_tokens: 1, input: 110, output: 25, cache_read: 1000, cache_write: 50 },
  ])
  const all = totalTokens(records)
  assert.deepEqual(all.map((r) => `${r.day} ${r.stage}`), ['2026-12-17 work', '2026-12-17 TOTAL', '2026-12-18 plan', '2026-12-18 work', '2026-12-18 TOTAL'])
})

test('#5478 formatTotals renders a header + one line per row; empty → a plain note', () => {
  const out = formatTotals(totalTokens(records, { since: '2026-12-18' })).split('\n')
  assert.equal(out.length, 4)
  assert.match(out[0], /^day\s+stage\s+runs\s+runs_without_tokens\s+input\s+output\s+cache_read\s+cache_write$/)
  assert.match(out[3], /2026-12-18\s+TOTAL\s+3\s+1\s+110\s+25\s+1000\s+50$/)
  assert.equal(formatTotals([]), 'no run records in range')
})

// Moved from scripts/run-tokens.test.mjs T9 (#5683): epic-blocks.mjs still uses hasTokens.
test('hasTokens is exported and rejects a token object missing cache_write', () => {
  assert.equal(typeof hasTokens, 'function')
  assert.ok(hasTokens(tk(1, 2, 3, 4)))
  assert.ok(!hasTokens({ input: 1, output: 2, cache_read: 3 }))
})
