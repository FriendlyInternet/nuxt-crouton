import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseOkReply, okRevisedText, okVoidedNote } from './ok-reply.mjs'

const r = (kind, o = {}) => chooseOkReply({ state: { kind }, ownerOk: true, ...o })

test('pending / round1 / failed / ok-again each get their own non-empty text', () => {
  const got = [r('pending'), r('round1'), r('failed'), r('final', { okBeforeFinal: true })]
  assert.deepEqual(got.map(x => x.reason), ['pending', 'round1', 'failed', 'ok-again'])
  for (const x of got) assert.ok(x.text.length > 10)
  assert.equal(new Set(got.map(x => x.text)).size, 4)
})
test('final with a valid later ok → no reply (it merges)', () => assert.equal(r('final', { okBeforeFinal: false }), null))
test('needs-owner: ok before → ok-again; ok after → null', () => {
  assert.equal(chooseOkReply({ state: { kind: 'needs-owner' }, ownerOk: true, okBeforeFinal: true }).reason, 'ok-again')
  assert.equal(chooseOkReply({ state: { kind: 'needs-owner' }, ownerOk: true }), null)
})
test('other (go) → no reply', () => assert.equal(r('other'), null))
test('no owner ok → never a reply', () => {
  for (const kind of ['pending', 'round1', 'failed', 'final', 'other']) assert.equal(chooseOkReply({ state: { kind }, ownerOk: false, okBeforeFinal: true }), null)
})

// covers: T2 (#4815)
test('revised text names the ok time in Brussels and the short sha', () => {
  assert.equal(okRevisedText({ approvedAt: '2026-12-01T09:42:15Z', commit: '634a55d0abc' }),
    'Your `ok` from 1 Dec 10:42 was before commit 634a55d; reply `ok` again to merge.')
})

// covers: T3 (#4815)
test('okVoidedNote posts once per approval and voiding commit, only when the ok is needed', () => {
  const go = { go: false, code: 'revised', approvedAt: '2026-12-01T09:42:15Z', commit: '634a55d0abc' }
  const note = okVoidedNote({ go, needsOk: true, comments: [] })
  const marker = '<!-- ok-voided:2026-12-01T09:42:15Z:634a55d0abc -->'
  assert.equal(note.marker, marker)
  assert.ok(note.body.startsWith('<!-- pipeline-note -->'))
  assert.ok(note.body.includes(marker))
  assert.ok(note.body.includes('> 🤖 **pi.dev harness**'))
  assert.ok(note.body.includes('Your `ok` from 1 Dec 10:42 was before commit 634a55d; reply `ok` again to merge.'))
  assert.doesNotMatch(note.body, /@/)
  assert.equal(okVoidedNote({ go, needsOk: true, comments: [{ body: `x\n${marker}` }] }), null)
  assert.equal(okVoidedNote({ go, needsOk: false, comments: [] }), null)
  assert.equal(okVoidedNote({ go: { go: true, approvedAt: go.approvedAt }, needsOk: true, comments: [] }), null)
  assert.equal(okVoidedNote({ go: { go: false, reason: 'no owner approval' }, needsOk: true }), null)
  const fresh = okVoidedNote({ go: { ...go, approvedAt: '2026-12-01T13:09:01Z' }, needsOk: true, comments: [{ body: marker }] })
  assert.ok(fresh && fresh.marker !== marker)
})
