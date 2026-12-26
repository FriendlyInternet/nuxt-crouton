// #5818 — an epic names exactly one initiative, or says `Initiative: none — <why>`.
//   node --test scripts/lib/initiative-rule.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { checkInitiative, initiativeForSplit, initiativeLabels } from './initiative-rule.mjs'

const E = (...more) => ['epic', 'pkg:x', ...more]

test('T1 checkInitiative: one label is ok', () => {
  assert.deepEqual(checkInitiative({ labels: E('initiative:maintenance'), body: 'x' }), { ok: true })
})

test('T1 checkInitiative: two labels refused (more-than-one)', () => {
  const r = checkInitiative({ labels: E('initiative:maintenance', 'initiative:velo-launch'), body: 'x' })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'more-than-one')
})

test('T1 checkInitiative: no label, no none-line refused (missing)', () => {
  const r = checkInitiative({ labels: E(), body: 'Goal' })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'missing')
  assert.match(r.message, /Initiative: none — <why>/)
  assert.match(r.message, /owner's call/)
})

test('T1 checkInitiative: `Initiative: none — reason` is ok (also in italics / list form)', () => {
  assert.equal(checkInitiative({ labels: E(), body: 'Goal\n\nInitiative: none — trial epic\n' }).ok, true)
  assert.equal(checkInitiative({ labels: E(), body: 'Goal\n_Initiative: none - one-off cleanup_' }).ok, true)
  assert.equal(checkInitiative({ labels: E(), body: '- **Initiative: none: experiment**' }).ok, true)
})

test('T1 checkInitiative: bare `Initiative: none` refused (none-without-reason)', () => {
  for (const body of ['Initiative: none', 'Initiative: none —', '- Initiative: none:']) {
    const r = checkInitiative({ labels: E(), body })
    assert.equal(r.ok, false, body)
    assert.equal(r.reason, 'none-without-reason', body)
  }
})

test('T1 checkInitiative: label + none-line refused (label-and-none)', () => {
  const r = checkInitiative({ labels: E('initiative:maintenance'), body: 'Initiative: none — because' })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'label-and-none')
})

test('T1 checkInitiative: a non-epic is always ok', () => {
  assert.equal(checkInitiative({ labels: ['type:feat'], body: '' }).ok, true)
  assert.equal(checkInitiative({ labels: ['type:feat', 'initiative:a', 'initiative:b'], body: 'Initiative: none' }).ok, true)
  assert.equal(checkInitiative({}).ok, true)
})

test('T1 the message lists real initiative:* labels from labels.yml, even when cwd is elsewhere', () => {
  const prev = process.cwd()
  process.chdir(tmpdir())
  try {
    const names = initiativeLabels()
    assert.ok(names.includes('initiative:maintenance'))
    assert.ok(names.every(n => n.startsWith('initiative:')))
    assert.ok(!names.includes('initiative'))
    assert.match(checkInitiative({ labels: E(), body: '' }).message, /`initiative:maintenance`/)
  } finally { process.chdir(prev) }
})

test('T2 initiativeForSplit: target already tagged → ""', () => {
  assert.equal(initiativeForSplit({ target: 2, epic: 1, targetLabels: ['initiative:velo-launch'], epicLabels: ['initiative:maintenance'] }), '')
})

test('T2 initiativeForSplit: target has the none-line → ""', () => {
  assert.equal(initiativeForSplit({ target: 2, epic: 1, targetBody: 'x\nInitiative: none — spike', epicLabels: ['initiative:maintenance'] }), '')
})

test('T2 initiativeForSplit: epic has exactly one → that label', () => {
  assert.equal(initiativeForSplit({ target: 2, epic: 1, targetLabels: ['type:feat'], epicLabels: ['epic', 'initiative:maintenance'] }), 'initiative:maintenance')
})

test('T2 initiativeForSplit: epic has two → ""', () => {
  assert.equal(initiativeForSplit({ target: 2, epic: 1, epicLabels: ['initiative:maintenance', 'initiative:velo-launch'] }), '')
})

test('T2 initiativeForSplit: epic has none → ""', () => {
  assert.equal(initiativeForSplit({ target: 2, epic: 1, epicLabels: ['epic'] }), '')
})

test('T2 initiativeForSplit: epic === target → ""', () => {
  assert.equal(initiativeForSplit({ target: 5, epic: '5', epicLabels: ['initiative:maintenance'] }), '')
})
