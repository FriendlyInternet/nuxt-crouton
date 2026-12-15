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
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { analyze, ADVISOR, codeUsedSkills, findingsReport } from '../advisor.mjs'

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

// ── Dead-weight rule (#1066): oversized skill × provably zero CI invocations ──
// The rule may only judge with real coverage: cumulative window ≥ 60d AND ≥ 5
// observed runs. Anything thinner ⇒ silent, with `usage.why` naming the reason —
// "no data" must never read as "dead".

const artifact = (name, tokens, kind = 'skill') => ({ path: `.claude/skills/${name}/SKILL.md`, kind, name, tokens })

const usageRec = (over = {}) => ({
  schema: 1,
  generatedAt: over.generatedAt || '2026-07-06T06:41:00.000Z',
  windowDays: over.windowDays ?? 7,
  source: 'ci-rollup',
  scope: 'pipeline',
  runs: over.runs ?? 3,
  workflows: over.workflows || ['claude.yml'],
  events: over.events ?? 10,
  byName: over.byName || {}
})

// 10 weekly records ⇒ 70d coverage, 30 runs — comfortably past both gates.
const coveredWindow = (byName = {}) => Array.from({ length: 10 }, () => usageRec({ byName }))

test('dead-weight: big + never fired in a covered window → finding with scope + window', () => {
  const hist = rec()
  hist.artifacts = [artifact('big-idle', 5000), artifact('big-live', 5000), artifact('small-idle', 1000)]
  const r = analyze([hist], coveredWindow({ 'big-live': { kind: 'skill', count: 4 } }))
  const dw = r.findings.find((f) => f.dim === 'dead-weight')
  assert.ok(dw, 'dead-weight finding present')
  assert.deepEqual(dw.evidence.candidates.map((c) => c.name), ['big-idle'], 'fired and small skills are not candidates')
  assert.equal(dw.evidence.scope, 'pipeline')
  assert.equal(dw.evidence.coverageDays, 70)
  assert.equal(r.actionable, true)
})

test('dead-weight: no usage records → never judged (no finding, why says so)', () => {
  const hist = rec()
  hist.artifacts = [artifact('big-idle', 5000)]
  const r = analyze([hist])
  assert.ok(!r.findings.some((f) => f.dim === 'dead-weight'))
  assert.equal(r.usage.judged, false)
  assert.match(r.usage.why, /no usage rollup/)
})

test('dead-weight: thin coverage (< 60d) → not judged', () => {
  const hist = rec()
  hist.artifacts = [artifact('big-idle', 5000)]
  const r = analyze([hist], [usageRec({ runs: 50 })]) // one week only
  assert.ok(!r.findings.some((f) => f.dim === 'dead-weight'))
  assert.match(r.usage.why, /coverage 7d/)
})

test('dead-weight: run-starved window (< 5 runs) → not judged even at 60d+', () => {
  const hist = rec()
  hist.artifacts = [artifact('big-idle', 5000)]
  const quiet = Array.from({ length: 10 }, () => usageRec({ runs: 0, events: 0 }))
  const r = analyze([hist], quiet)
  assert.ok(!r.findings.some((f) => f.dim === 'dead-weight'))
  assert.match(r.usage.why, /runs/)
})

test('dead-weight: a skill fired in ANY covered week is not dead', () => {
  const hist = rec()
  hist.artifacts = [artifact('big-once', 5000)]
  const recs = coveredWindow()
  recs[3] = usageRec({ byName: { 'big-once': { kind: 'skill', count: 1 } } })
  const r = analyze([hist], recs)
  assert.ok(!r.findings.some((f) => f.dim === 'dead-weight'))
})

test('dead-weight: only skills are judged, agents/claudemd are not', () => {
  const hist = rec()
  hist.artifacts = [artifact('task-worker', 9000, 'agent'), { path: 'CLAUDE.md', kind: 'claudemd', tokens: 19000 }]
  const r = analyze([hist], coveredWindow())
  assert.ok(!r.findings.some((f) => f.dim === 'dead-weight'))
})

// ── #5237: measurement fixes ──

// (e) A skill named by a workflow is used by code — not dead weight. One named only in a
// test file is not a use, so it stays a candidate.
test('dead-weight: a skill named in a workflow is code-used and skipped; one named only in a test is not', () => {
  const root = mkdtempSync(join(tmpdir(), 'ls-codeused-'))
  try {
    mkdirSync(join(root, '.github/workflows'), { recursive: true })
    mkdirSync(join(root, 'scripts'), { recursive: true })
    writeFileSync(join(root, '.github/workflows/x.yml'), 'run: node .claude/skills/wf-used/gather.mjs\n')
    writeFileSync(join(root, 'scripts/y.test.mjs'), "import '../.claude/skills/test-only/x.mjs'\n")
    const codeUsed = codeUsedSkills(root)
    assert.ok(codeUsed.has('wf-used'), 'workflow reference picked up')
    assert.ok(!codeUsed.has('test-only'), 'a test file is not a use')

    const hist = rec()
    hist.artifacts = [artifact('wf-used', 5000), artifact('test-only', 5000)]
    const r = analyze([hist], coveredWindow(), { codeUsed })
    const dw = r.findings.find((f) => f.dim === 'dead-weight')
    assert.ok(dw, 'dead-weight finding present')
    assert.deepEqual(dw.evidence.candidates.map((c) => c.name), ['test-only'])
    assert.deepEqual(dw.evidence.skippedCodeUsed, ['wf-used'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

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
  const out = findingsReport([latest], [], { now: '2026-12-15T00:00:00.000Z' })
  assert.equal(out.tokenizer, 'heuristic')
  assert.equal(out.tokenizerNote, 'no ANTHROPIC_API_KEY')
  assert.equal(out.generatedAt, '2026-12-15T00:00:00.000Z')
  assert.equal(out.actionable, true)
  assert.match(out.findings.find((f) => f.dim === 'length').message, /description lines/)

  const older = findingsReport([rec()], [], { now: 'x' })
  assert.equal(older.tokenizerNote, null, 'a record without a note gives null, not undefined')
})
