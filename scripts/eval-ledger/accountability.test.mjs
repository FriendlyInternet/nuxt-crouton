/**
 * Tests for "what the reviewers caught" (#1570, #5572).
 *   node --test scripts/eval-ledger/accountability.test.mjs
 *
 * Pins the gate scoring (caught +w, escaped +w to the catcher and −w to the gate
 * that missed it, rejected debits the gate, pending moves nothing), that no author
 * is scored (#5572), plus reconcile + candidate resolution.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transactionsFor, validate, dedupKey, SEVERITY_WEIGHT } from './findings-schema.mjs'
import { tally } from './accountability.mjs'
import { reconcile } from './reconcile-findings.mjs'
import { resolveCandidates } from './ingest-findings.mjs'

const finding = (over = {}) => ({
  ts: '2026-07-12T00:00:00Z',
  gate: 'code-review',
  severity: 'high',
  author_ref: 'https://x/pull/1',
  author_flow: 'task-worker',
  status: 'confirmed',
  confirmed_via: 'fix-merged',
  escaped: false,
  missed_gate: null,
  finding_ref: null,
  notes: null,
  ...over,
})

const ledgerRow = (over = {}) => ({
  ts: '2026-07-12T00:00:00Z', flow: 'task-worker', skill: null, harness: 'claude',
  model: 'anthropic/x', cost_usd: null, turns: null, wall_s: null,
  artifact_gate: 'pass', ci: 'pass', outcome: 'merged', human: null,
  fix_rounds: null, ref: 'https://x/pull/9', notes: null, ...over,
})

// ── transactionsFor: the four scoring cases (gate only, #5572) ───────────────
test('caught defect: gate +w, no author transaction', () => {
  const tx = transactionsFor(finding({ severity: 'critical' }))
  const w = SEVERITY_WEIGHT.critical
  assert.deepEqual(tx, [{ agent: 'code-review', role: 'gate', delta: +w }])
  assert.equal(tx.some((t) => t.role === 'author'), false)
})

test('escaped defect: catcher +w, missed_gate −w, no author transaction', () => {
  const tx = transactionsFor(finding({
    escaped: true, gate: 'human-revert', missed_gate: 'code-review', confirmed_via: 'reverted',
  }))
  const w = SEVERITY_WEIGHT.high
  assert.equal(tx.some((t) => t.role === 'author'), false)
  assert.deepEqual(tx.find((t) => t.agent === 'human-revert'), { agent: 'human-revert', role: 'gate', delta: +w })
  assert.deepEqual(tx.find((t) => t.agent === 'code-review'), { agent: 'code-review', role: 'gate', delta: -w })
})

test('rejected (false-positive): gate −w, no author transaction', () => {
  const tx = transactionsFor(finding({ status: 'rejected' }))
  assert.equal(tx.length, 1)
  assert.deepEqual(tx[0], { agent: 'code-review', role: 'gate', delta: -SEVERITY_WEIGHT.high })
})

test('pending finding scores nothing', () => {
  assert.deepEqual(transactionsFor(finding({ status: 'pending' })), [])
})

// ── tally: per-reviewer counts, no author side (#5572) ───────────────────────
test('acceptance: confirmed 🔴 code-review → code-review +5, one catch', () => {
  const { gates } = tally([finding({ severity: 'critical' })])
  assert.equal(gates.find((g) => g.agent === 'code-review').net, 5)
  assert.equal(gates.find((g) => g.agent === 'code-review').catches, 1)
})

test('tally has no authors key', () => {
  const res = tally([finding()])
  assert.equal('authors' in res, false)
  assert.deepEqual(Object.keys(res).sort(), ['gates', 'qualityGates', 'transactions'])
})

test('pending finding does not move the board', () => {
  const { gates, qualityGates } = tally([finding({ status: 'pending' })])
  assert.equal(gates.length, 0)
  assert.equal(qualityGates.length, 0)
})

test('rejected finding counts as a false positive on the gate', () => {
  const { gates } = tally([finding({ status: 'rejected', severity: 'low' })])
  const g = gates.find((x) => x.agent === 'code-review')
  assert.equal(g.falsePositives, 1)
  assert.equal(g.net, -SEVERITY_WEIGHT.low)
})

test('gates sorted best-first by net', () => {
  const { gates } = tally([
    finding({ gate: 'a11y', author_ref: 'r1', severity: 'low' }),
    finding({ gate: 'red-team', author_ref: 'r2', severity: 'critical' }),
  ])
  assert.deepEqual(gates.map((g) => g.agent), ['red-team', 'a11y'])
})

test('findings.jsonl carries no SEED- example lines', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const text = readFileSync(join(here, '..', '..', 'writeups/loop-station/findings.jsonl'), 'utf8')
  assert.equal(text.split('\n').some((l) => l.includes('SEED-')), false)
})

// ── validate: attribution + enum guards ──────────────────────────────────────
test('validate rejects a confirmed caught finding with nothing to blame', () => {
  const res = validate({ ts: '2026-07-12T00:00:00Z', gate: 'code-review', status: 'confirmed' })
  assert.equal(res.ok, false)
  assert.ok(res.errors.some((e) => e.includes('author_ref') || e.includes('author_flow')))
})

test('validate fills defaults and coerces escaped to a boolean', () => {
  const res = validate({ ts: '2026-07-12T00:00:00Z', gate: 'code-review', status: 'pending' })
  assert.equal(res.ok, true)
  assert.equal(res.record.severity, 'medium')
  assert.equal(res.record.escaped, false)
})

// ── dedupKey: identity is stable across a pending→confirmed transition ────────
test('dedupKey ignores status; separates caught vs escaped on the same ref', () => {
  const base = { gate: 'code-review', author_ref: 'r1', author_flow: null }
  assert.equal(dedupKey({ ...base, status: 'pending', escaped: false }), dedupKey({ ...base, status: 'confirmed', escaped: false }))
  assert.notEqual(dedupKey({ ...base, escaped: false }), dedupKey({ ...base, escaped: true }))
})

// ── reconcile: reverted ledger rows → escaped findings, idempotent ───────────
test('reconcile derives an escaped finding from a reverted run', () => {
  const ledger = [ledgerRow({ outcome: 'reverted', flow: 'decompose-spike', ref: 'https://x/pull/862' })]
  const add = reconcile(ledger, [])
  assert.equal(add.length, 1)
  assert.equal(add[0].escaped, true)
  assert.equal(add[0].gate, 'revert')
  assert.equal(add[0].author_flow, 'decompose-spike')
})

test('reconcile skips a ref that already has an escaped finding (any gate)', () => {
  const ledger = [ledgerRow({ outcome: 'reverted', flow: 'decompose-spike', ref: 'https://x/pull/862' })]
  const existing = [finding({ gate: 'human-revert', escaped: true, author_ref: 'https://x/pull/862' })]
  assert.deepEqual(reconcile(ledger, existing), [])
})

test('reconcile ignores non-reverted outcomes', () => {
  assert.deepEqual(reconcile([ledgerRow({ outcome: 'merged' }), ledgerRow({ outcome: 'abandoned' })], []), [])
})

// ── resolveCandidates: merge confirms, close drops, open skips ────────────────
const candidate = (over = {}) => ({
  ts: '2026-07-12T00:00:00Z', gate: 'frontend-review', severity: 'critical',
  author_ref: 'https://x/pull/999', author_flow: 'task-worker', status: 'pending',
  escaped: false, missed_gate: null, finding_ref: null, notes: null, _pr: 999, ...over,
})

test('resolveCandidates: merged PR → confirmed caught finding', () => {
  const { toAppend, outcomes } = resolveCandidates([candidate()], { 999: 'merged' }, [])
  assert.equal(toAppend.length, 1)
  assert.equal(toAppend[0].status, 'confirmed')
  assert.equal(toAppend[0].confirmed_via, 'fix-merged')
  assert.equal(toAppend[0]._pr, undefined) // the internal field is stripped
  assert.equal(outcomes[0].outcome, 'confirmed')
})

test('resolveCandidates: closed PR drops, open PR skips', () => {
  const { toAppend, outcomes } = resolveCandidates(
    [candidate({ _pr: 1 }), candidate({ _pr: 2 })],
    { 1: 'closed', 2: 'open' }, [],
  )
  assert.equal(toAppend.length, 0)
  assert.deepEqual(outcomes.map((o) => o.outcome), ['dropped', 'skipped'])
})

test('resolveCandidates is idempotent against already-recorded findings', () => {
  const existing = [validate({ ...candidate(), status: 'confirmed', confirmed_via: 'fix-merged' }).record]
  const { toAppend, outcomes } = resolveCandidates([candidate()], { 999: 'merged' }, existing)
  assert.equal(toAppend.length, 0)
  assert.equal(outcomes[0].outcome, 'dup')
})

// ── quality lane (/simplify): separate, never dilutes the defect board (#1570) ─
test('class defaults to defect and is enum-validated', () => {
  assert.equal(validate({ ts: '2026-07-12T00:00:00Z', gate: 'code-review', status: 'pending' }).record.class, 'defect')
  assert.equal(validate({ ts: '2026-07-12T00:00:00Z', gate: 'x', status: 'pending', class: 'bogus' }).ok, false)
})

test('dedupKey separates a quality finding from a defect one on the same gate+ref', () => {
  const base = { gate: 'g', author_ref: 'r', escaped: false }
  assert.notEqual(dedupKey({ ...base, class: 'defect' }), dedupKey({ ...base, class: 'quality' }))
})

test('quality findings stay OUT of the defect board', () => {
  const q = finding({ class: 'quality', gate: 'simplify', severity: 'low', author_flow: 'task-worker', author_ref: 'https://x/pull/7' })
  const { gates, qualityGates } = tally([q])
  // /simplify shows in the quality lane, never the defect gates board.
  assert.equal(gates.find((g) => g.agent === 'simplify'), undefined)
  assert.equal(qualityGates.find((g) => g.agent === 'simplify').net, SEVERITY_WEIGHT.low)
  assert.equal(qualityGates.find((g) => g.agent === 'simplify').fixes, 1)
})
