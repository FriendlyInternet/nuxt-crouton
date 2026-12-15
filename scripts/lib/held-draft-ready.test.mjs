// #4164 — the "Ready for your ok" note on a green, screenshotted draft. node --test scripts/lib/held-draft-ready.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { draftReadyNote, noteForPr, readyMarker, FULL_WATCH } from './held-draft-ready.mjs'

const SHA = '04d3b2d7bdbfe3d435355d5a78b90ca4ccceea97'
const base = { isDraft: true, body: `Held for your sign-off\n${FULL_WATCH}`, ciGate: 'success', hasCapture: true, sha: SHA, comments: [] }

test('T1: a green full-watch draft with a screenshot gets the note', () => {
  const n = draftReadyNote(base)
  assert.ok(n.startsWith('<!-- pipeline-note -->'))
  assert.ok(n.includes(`<!-- held-draft-ready:${SHA} -->`))
  assert.match(n, /Ready for your ok/)
  assert.match(n, /pi\.dev harness/)
  assert.doesNotMatch(n, /@/)
})

test('T1: no note when any condition is missing', () => {
  assert.equal(draftReadyNote({ ...base, body: 'Held for your sign-off' }), null)
  assert.equal(draftReadyNote({ ...base, isDraft: false }), null)
  assert.equal(draftReadyNote({ ...base, ciGate: 'pending' }), null)
  assert.equal(draftReadyNote({ ...base, ciGate: 'missing' }), null)
  assert.equal(draftReadyNote({ ...base, hasCapture: false }), null)
  assert.equal(draftReadyNote({ ...base, sha: '' }), null)
})

test('T1: one note per head — the marker for this sha stops it, another sha does not', () => {
  assert.equal(draftReadyNote({ ...base, comments: [{ body: `x\n${readyMarker(SHA)}` }] }), null)
  assert.ok(draftReadyNote({ ...base, comments: [{ body: readyMarker('deadbeef') }] }))
})

// T5 — replay of #4660 (run 46662177586): skipped as a draft while every condition held.
const pr4660 = { isDraft: true, headRefName: 'work-4641', headRefOid: SHA, body: `…Held for your sign-off…\n${FULL_WATCH}` }
const capture = { user: { type: 'Bot' }, body: '<!-- review-capture:pr4660 -->\n![s](https://raw.githubusercontent.com/o/r/abc/s.png)' }

test('T5: #4660 replay — exactly one note, then none', () => {
  const first = noteForPr({ pr: pr4660, comments: [capture], ciGate: 'success' })
  assert.ok(first)
  assert.ok(first.includes(readyMarker(SHA)))
  assert.equal(noteForPr({ pr: pr4660, comments: [capture, { user: { type: 'Bot' }, body: first }], ciGate: 'success' }), null)
})

test('T5: only a work-<N> head', () => {
  assert.equal(noteForPr({ pr: { ...pr4660, headRefName: 'feature/x' }, comments: [capture], ciGate: 'success' }), null)
})

test('T5: the CLI the workflow runs — slurped pages in, the note out, exit 0 always', () => {
  const cli = fileURLToPath(new URL('./held-draft-ready.mjs', import.meta.url))
  const dir = mkdtempSync(join(tmpdir(), 'hdr-'))
  try {
    writeFileSync(join(dir, 'pr.json'), JSON.stringify(pr4660))
    writeFileSync(join(dir, 'c.json'), JSON.stringify([[capture], []]))
    const out = execFileSync(process.execPath, [cli, join(dir, 'pr.json'), join(dir, 'c.json'), 'success'], { encoding: 'utf8' })
    assert.ok(out.includes(readyMarker(SHA)))
    assert.equal(execFileSync(process.execPath, [cli, join(dir, 'pr.json'), join(dir, 'c.json'), 'missing'], { encoding: 'utf8' }), '')
    assert.equal(execFileSync(process.execPath, [cli, join(dir, 'nope.json'), join(dir, 'c.json'), 'success'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), '')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
