import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideDeliverable } from './run-deliverable.mjs'

test('#3131 replay: commit pushed onto an existing PR is a deliverable', () => {
  assert.deepEqual(decideDeliverable({ linkedPR: false, workBranchPushed: true }), { ok: true, via: 'work-branch' })
})

test('no signals → not ok (still pages)', () => {
  assert.equal(decideDeliverable({}).ok, false)
})

test('each signal alone passes with its own via', () => {
  assert.equal(decideDeliverable({ linkedPR: true }).via, 'linked-pr')
  assert.equal(decideDeliverable({ signoffHeld: true }).via, 'signoff-held')
  assert.equal(decideDeliverable({ alreadyClosed: true }).via, 'already-closed')
  assert.equal(decideDeliverable({ createdSubIssues: true }).via, 'sub-issues')
  assert.equal(decideDeliverable({ childDeliverable: 'child #1 closed' }).via, 'child')
})

test('precedence is stable when several are true', () => {
  assert.equal(decideDeliverable({ linkedPR: true, workBranchPushed: true, signoffHeld: true }).via, 'linked-pr')
  assert.equal(decideDeliverable({ workBranchPushed: true, signoffHeld: true }).via, 'work-branch')
})

import { pushedThisRun } from './run-deliverable.mjs'

test('pushedThisRun: new commit counts, so a pushed run never pages "produced nothing"', () => {
  const r = decideDeliverable({ workBranchPushed: pushedThisRun({ committedAt: 2000, sinceMs: 1000, finishOutcome: 'success' }) })
  assert.equal(r.ok, true)
})
test('pushedThisRun: old commit, missing branch or failed finish do not count; a run with nothing still pages', () => {
  assert.equal(pushedThisRun({ committedAt: 500, sinceMs: 1000 }), false)
  assert.equal(pushedThisRun({ committedAt: null, sinceMs: 1000 }), false)
  assert.equal(pushedThisRun({ committedAt: 2000, sinceMs: 1000, finishOutcome: 'failure' }), false)
  assert.equal(decideDeliverable({ workBranchPushed: false }).ok, false)
})

test('a branch whose newest commit is from an earlier run is not a deliverable', () => {
  const pushed = pushedThisRun({ committedAt: 999, sinceMs: 1000, finishOutcome: 'success' })
  assert.equal(pushed, false)
  assert.equal(decideDeliverable({ workBranchPushed: pushed }).ok, false)
})

// ── #5123 — the worker's own answer, and a queued duplicate run ──
import { answeredThisRun, otherWorkerRun } from './run-deliverable.mjs'

// #5057: build run 48433214946, t0 23:46:51Z; answer comment 7569706649 at 23:47:39Z.
const T0_5057 = Date.parse('2026-12-09T23:46:51Z')
const answer5057 = {
  id: 7569706649, created_at: '2026-12-09T23:47:39Z', updated_at: '2026-12-09T23:47:39Z',
  user: { login: 'nuxt-harness[bot]' },
  body: '> 🤖 **pi.dev harness** · agent pipeline (CI) · _investigation_\n\n## Findings\nThe cause is …',
}

test('#5123 T1: an agent answer created after t0 counts, and decideDeliverable passes via answer', () => {
  assert.equal(answeredThisRun([answer5057], T0_5057), true)
  assert.deepEqual(decideDeliverable({ answeredThisRun: answeredThisRun([answer5057], T0_5057) }), { ok: true, via: 'answer' })
})

test('#5123 T2: checklist edit, pipeline-note, plan, work-run breadcrumb, doc-mentions and github-actions comments are not an answer', () => {
  const after = '2026-12-09T23:48:00Z'
  const bot = { login: 'nuxt-harness[bot]' }
  const cases = [
    { created_at: '2026-12-09T23:33:34Z', updated_at: '2026-12-09T23:45:43Z', user: bot, body: '<!-- flow-checklist:5057 -->\n- [x] plan' },
    { created_at: after, user: bot, body: '<!-- pipeline-note -->\nresult' },
    { created_at: after, user: bot, body: '<!-- pipeline-plan:v1 -->\n### Reproduced' },
    { created_at: after, user: bot, body: '<!-- work-run:123 -->\nstarted' },
    { created_at: after, user: { login: 'github-actions[bot]' }, body: '🔴 ping' },
    // the report every editing build posts (comment 7588081510 on #5123)
    { created_at: after, user: bot, body: '<!-- doc-mentions -->\nDoc mentions: none' },
  ]
  for (const c of cases) assert.equal(answeredThisRun([c], T0_5057), false, c.body)
  assert.equal(answeredThisRun(cases, T0_5057), false)
  // an answer created before t0 (an older run's) does not count either
  assert.equal(answeredThisRun([{ ...answer5057, created_at: '2026-12-09T23:40:00Z' }], T0_5057), false)
})

// #5042: run 48341648170 (created 15:51:41Z, t0 16:02:29Z) queued behind 48340962417.
const ME_5042 = { id: 48341648170, title: '#5042 · plan', createdAtMs: Date.parse('2026-12-09T15:51:41Z'), sinceMs: Date.parse('2026-12-09T16:02:29Z') }
const opts = (o = {}) => ({ title: ME_5042.title, runId: ME_5042.id, createdAtMs: ME_5042.createdAtMs, sinceMs: ME_5042.sinceMs, ...o })
const run = (o) => ({ id: 1, display_title: '#5042 · plan', status: 'completed', conclusion: 'success', html_url: 'https://x/runs/1', ...o })
const minsBefore = (ms, m) => new Date(ms - m * 60000).toISOString()

test('#5123 T3: the #5042 queued case — the first plan run counts for the second', () => {
  const first = run({ id: 48340962417, created_at: '2026-12-09T15:48:26Z', updated_at: '2026-12-09T16:01:47Z' })
  const me = run({ id: ME_5042.id, created_at: '2026-12-09T15:51:41Z', updated_at: '2026-12-09T16:03:02Z', status: 'in_progress', conclusion: null })
  assert.equal(otherWorkerRun([me, first], opts()), first)
})

test('#5123 T4: a same-title run created 50 min before and still in progress counts', () => {
  const r = run({ id: 2, created_at: minsBefore(ME_5042.createdAtMs, 50), updated_at: minsBefore(ME_5042.createdAtMs, 1), status: 'in_progress', conclusion: null })
  assert.equal(otherWorkerRun([r], opts()), r)
})

test('#5123 T5: a run that succeeded 20 min before t0 counts; 2 h before does not', () => {
  // A run whose creation and end both precede this run's creation (no overlap).
  const createdAtMs = ME_5042.sinceMs - 10 * 60000
  const recent = run({ id: 3, created_at: minsBefore(ME_5042.sinceMs, 40), updated_at: minsBefore(ME_5042.sinceMs, 20) })
  const old = run({ id: 4, created_at: minsBefore(ME_5042.sinceMs, 150), updated_at: minsBefore(ME_5042.sinceMs, 120) })
  assert.equal(otherWorkerRun([recent], opts({ createdAtMs })), recent)
  assert.equal(otherWorkerRun([old], opts({ createdAtMs })), null)
})

test('#5123 T6: same id, another issue, the plan before its build (#5057), and a failed run do not count', () => {
  const same = run({ id: ME_5042.id, created_at: '2026-12-09T15:51:41Z', updated_at: '2026-12-09T16:03:02Z', status: 'in_progress' })
  const otherIssue = run({ id: 5, display_title: '#5043 · plan', created_at: '2026-12-09T15:48:26Z', updated_at: '2026-12-09T16:01:47Z' })
  assert.equal(otherWorkerRun([same, otherIssue], opts()), null)
  // #5057: plan 48431477605 ended 23:41:30Z; the build's t0 23:46:51Z.
  const plan5057 = run({ id: 48431477605, display_title: '#5057 · plan', created_at: '2026-12-09T23:30:00Z', updated_at: '2026-12-09T23:41:30Z' })
  assert.equal(otherWorkerRun([plan5057], { title: '#5057 · build', runId: 48433214946, createdAtMs: Date.parse('2026-12-09T23:42:00Z'), sinceMs: T0_5057 }), null)
  const createdAtMs = ME_5042.sinceMs - 5 * 60000
  const failed = run({ id: 6, conclusion: 'failure', created_at: minsBefore(ME_5042.sinceMs, 30), updated_at: minsBefore(ME_5042.sinceMs, 10) })
  assert.equal(otherWorkerRun([failed], opts({ createdAtMs })), null)
})

test('#5123 T7: precedence — sub-issues beat an answer; an answer alone passes via answer', () => {
  assert.equal(decideDeliverable({ createdSubIssues: true, answeredThisRun: true }).via, 'sub-issues')
  assert.equal(decideDeliverable({ answeredThisRun: true }).via, 'answer')
})
