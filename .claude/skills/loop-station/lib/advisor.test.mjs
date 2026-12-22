/**
 * Tests for the WS5 advisor gate (#933).
 *   node --test .claude/skills/loop-station/lib/advisor.test.mjs
 *
 * The advisor is the deterministic "should we bother the human?" gate, so its
 * decisions must be predictable: reds + sharp growth flag; a quiet/baseline state
 * stays silent; deltas across different tokenizers are NOT compared.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyze, ADVISOR, findingsReport } from '../advisor.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')

const rec = (over = {}) => ({
  commit: over.commit || 'abc1234',
  pr: over.pr ?? null,
  tokenizer: over.tokenizer || 'anthropic',
  totals: { alwaysOnTokens: over.tokens ?? 10000 },
  redundancy: { pct: over.red ?? 5, topPairs: [] },
  scorecard: {
    overall: over.overall || 'green',
    length: { score: over.lengthBand || 'green', alwaysOnTokens: over.tokens ?? 10000, oversized: [] },
    redundancy: { score: over.redBand || 'green', pct: over.red ?? 5 },
    driftRisk: { score: over.driftBand || 'green', pairs: over.drift ?? 0, examples: [] }
  }
})

test('no records → not actionable', () => {
  const r = analyze([])
  assert.equal(r.actionable, false)
  assert.equal(r.findings.length, 0)
})

test('all-green single point → silent (nothing to report)', () => {
  const r = analyze([rec()])
  assert.equal(r.actionable, false)
})

test('scorecard red bands surface as findings', () => {
  const r = analyze([rec({ lengthBand: 'red', redBand: 'red', driftBand: 'red', overall: 'red' })])
  assert.equal(r.actionable, true)
  const dims = r.findings.map((f) => f.dim).sort()
  assert.deepEqual(dims, ['drift-risk', 'length', 'redundancy'])
})

test('sharp always-on growth (same tokenizer) flags a growth finding', () => {
  const prev = rec({ tokens: 10000 })
  const next = rec({ tokens: 10000 + ADVISOR.growthTokens + 1 })
  const r = analyze([prev, next])
  const growth = r.findings.find((f) => f.dim === 'growth')
  assert.ok(growth, 'growth finding present')
  assert.equal(growth.evidence.to, 10000 + ADVISOR.growthTokens + 1)
})

test('growth across DIFFERENT tokenizers is NOT compared (no false alarm)', () => {
  const prev = rec({ tokens: 10000, tokenizer: 'heuristic' })
  const next = rec({ tokens: 18000, tokenizer: 'anthropic' }) // big jump but ruler changed
  const r = analyze([prev, next])
  assert.ok(!r.findings.some((f) => f.dim === 'growth'), 'no growth finding across tokenizers')
})

test('growth across a record SCHEMA change is NOT compared (#2387 counted imports → +26%)', () => {
  const prev = { ...rec({ tokens: 19860 }), schema: 2 }
  const next = { ...rec({ tokens: 25057 }), schema: 3 }
  const r = analyze([prev, next])
  assert.ok(!r.findings.some((f) => f.dim === 'growth'), 'no growth finding across schemas')
})

test('redundancy jump (same tokenizer) flags', () => {
  const prev = rec({ red: 5 })
  const next = rec({ red: 5 + ADVISOR.redundancyJumpPct + 1 })
  const r = analyze([prev, next])
  assert.ok(r.findings.some((f) => f.dim === 'redundancy-growth'))
})

test('analyze is deterministic', () => {
  const input = [rec({ tokens: 10000 }), rec({ lengthBand: 'red', tokens: 20000 })]
  assert.deepEqual(analyze(input), analyze(input))
})

// ── #5237: measurement fixes ──

// (f) schema 3 → 4 started counting the description lines: a measurement change, not growth.
test('growth across schema 3 → 4 (description lines counted) is NOT compared', () => {
  const prev = { ...rec({ tokens: 16457, tokenizer: 'heuristic' }), schema: 3 }
  const next = { ...rec({ tokens: 21091, tokenizer: 'heuristic' }), schema: 4 }
  const r = analyze([prev, next])
  assert.ok(!r.findings.some((f) => f.dim === 'growth'), 'no growth finding across schemas')
})

// (g) The advisor prompt reads only advisor-findings.json, so it must carry the counter and why.
test('findingsReport carries tokenizer and tokenizerNote', () => {
  const latest = { ...rec({ tokenizer: 'heuristic', lengthBand: 'red' }), tokenizerNote: 'no ANTHROPIC_API_KEY' }
  const out = findingsReport([latest], { now: '2026-12-15T00:00:00.000Z' })
  assert.equal(out.tokenizer, 'heuristic')
  assert.equal(out.tokenizerNote, 'no ANTHROPIC_API_KEY')
  assert.equal(out.generatedAt, '2026-12-15T00:00:00.000Z')
  assert.equal(out.actionable, true)
  assert.match(out.findings.find((f) => f.dim === 'length').message, /description lines/)

  const older = findingsReport([rec()], { now: 'x' })
  assert.equal(older.tokenizerNote, null, 'a record without a note gives null, not undefined')
})

// ── #5535: no skill-usage verdict ──
// The usage count misses chats and skills read with the shell, so the advisor
// never calls a skill unused.

test('T1: findingsReport has no usage key and takes { now } as its second argument', () => {
  const out = findingsReport([rec()], { now: 'x' })
  assert.equal(Object.hasOwn(out, 'usage'), false)
  assert.equal(out.generatedAt, 'x')
})

test('T2: the advisor CLI on the committed data emits no dead-weight finding', () => {
  const stdout = execFileSync('node', ['.claude/skills/loop-station/advisor.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: '' }
  })
  const out = JSON.parse(stdout)
  assert.ok(Array.isArray(out.findings))
  assert.ok(!out.findings.some((f) => f.dim === 'dead-weight'), 'no dead-weight finding')
  assert.equal(Object.hasOwn(out, 'usage'), false)
})
