/** #5121 — warn on a stalled epic branch. node --test scripts/epic-stall-warn.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stallState, stallMarker, alreadyWarned, renderWarning } from './epic-stall-warn.mjs'

const NOW = Date.parse('2026-12-10T12:00:00Z')
const hoursAgo = (h) => new Date(NOW - h * 3600 * 1000).toISOString()
const base = { ownCommits: 3, behindBy: 10, now: NOW }

// covers: T1
test('idle 49 h with no active child → stalled idle', () => {
  assert.deepEqual(stallState({ ...base, tipDate: hoursAgo(49), kids: [{ created_at: hoursAgo(100), labels: [] }] }), { stalled: true, why: 'idle' })
})

// covers: T1
test('idle 47 h → not stalled', () => {
  assert.deepEqual(stallState({ ...base, tipDate: hoursAgo(47), kids: [] }), { stalled: false, why: null })
})

// covers: T1
test('a child with status:in-progress → not stalled', () => {
  const kids = [{ created_at: hoursAgo(300), labels: [{ name: 'status:in-progress' }] }]
  assert.equal(stallState({ ...base, tipDate: hoursAgo(300), kids }).stalled, false)
})

// covers: T1
test('a child with work-this (string label) → not stalled', () => {
  const kids = [{ created_at: hoursAgo(300), labels: ['work-this'] }]
  assert.equal(stallState({ ...base, tipDate: hoursAgo(300), kids }).stalled, false)
})

// covers: T1
test('a child closed 10 h ago → not stalled', () => {
  const kids = [{ created_at: hoursAgo(300), closed_at: hoursAgo(10), labels: [] }]
  assert.equal(stallState({ ...base, tipDate: hoursAgo(300), kids }).stalled, false)
})

// covers: T1
test('only closed children, still labelled work-this, last closed 5 days ago → stalled idle (#4605 case)', () => {
  const kids = [
    { state: 'closed', created_at: hoursAgo(400), closed_at: hoursAgo(24 * 5), labels: [{ name: 'work-this' }] },
    { state: 'closed', created_at: hoursAgo(500), closed_at: hoursAgo(300), labels: ['work-this'] }
  ]
  assert.deepEqual(stallState({ ...base, behindBy: 150, tipDate: hoursAgo(24 * 5), kids }), { stalled: true, why: 'idle' })
})

// covers: T1
test('an open child labelled work-this → not stalled', () => {
  const kids = [{ state: 'open', created_at: hoursAgo(300), labels: ['work-this'] }]
  assert.equal(stallState({ ...base, tipDate: hoursAgo(300), kids }).stalled, false)
})

// covers: T1
test('behind 201 with a child in progress → stalled behind', () => {
  const kids = [{ created_at: hoursAgo(1), labels: ['status:in-progress'] }]
  assert.deepEqual(stallState({ ...base, behindBy: 201, tipDate: hoursAgo(1), kids }), { stalled: true, why: 'behind' })
})

// covers: T1
test('behind 200 with a child in progress → not stalled', () => {
  const kids = [{ created_at: hoursAgo(1), labels: ['status:in-progress'] }]
  assert.equal(stallState({ ...base, behindBy: 200, tipDate: hoursAgo(1), kids }).stalled, false)
})

// covers: T1
test('no own commits, behind 500 → not stalled', () => {
  assert.deepEqual(stallState({ ...base, ownCommits: 0, behindBy: 500, tipDate: hoursAgo(500) }), { stalled: false, why: null })
})

// covers: T2
test('a comment with the same tip-sha marker → already warned (no post)', () => {
  assert.equal(stallMarker('abc123'), '<!-- epic-stall:abc123 -->')
  assert.equal(alreadyWarned([{ body: 'x' }, { body: 'hi\n<!-- epic-stall:abc123 -->\nmore' }], 'abc123'), true)
})

// covers: T2
test('only an older sha marker → not warned (post)', () => {
  assert.equal(alreadyWarned([{ body: '<!-- epic-stall:old999 -->' }], 'abc123'), false)
  assert.equal(alreadyWarned([], 'abc123'), false)
})

// covers: T2
test('a marker on page 2 counts (comments flattened across pages)', () => {
  const page1 = Array.from({ length: 100 }, (_, i) => ({ body: `comment ${i}` }))
  const page2 = [{ body: '<!-- epic-stall:abc123 -->' }]
  assert.equal(alreadyWarned([...page1, ...page2], 'abc123'), true)
})

// covers: T3
test('renderWarning carries the note marker, the sha marker, the numbers and both choices — no mention, no /fresh-branch', () => {
  const body = renderWarning({ epic: 4605, branch: 'epic/4605-x', ownCommits: 7, behindBy: 1070, idleHours: 24 * 6 + 3, why: 'behind', sha: 'abc123', compareUrl: 'https://github.com/o/r/compare/main...epic/4605-x' })
  assert.ok(body.includes('<!-- pipeline-note -->'))
  assert.ok(body.includes('<!-- epic-stall:abc123 -->'))
  assert.ok(body.includes('daily epic check (#5121)'))
  assert.ok(body.includes('7 finished commit(s)'))
  assert.ok(body.includes('1070 commit(s) behind main'))
  assert.ok(body.includes('6 day(s)'))
  assert.ok(body.includes('start the next step'))
  assert.ok(body.includes('open a PR from `epic/4605-x` to `main`'))
  assert.ok(!body.includes('@'))
  assert.ok(!body.includes('fresh-branch'))
  assert.ok(!body.includes('is in progress'), 'a far-behind note must not claim nothing is in progress')
})

// covers: T3
test('renderWarning for an idle stall says no ticket is in progress', () => {
  const body = renderWarning({ epic: 4605, branch: 'epic/4605-x', ownCommits: 4, behindBy: 150, idleHours: 24 * 5, why: 'idle', sha: 'def456' })
  assert.ok(body.includes('(no ticket of epic #4605 is in progress)'))
})
