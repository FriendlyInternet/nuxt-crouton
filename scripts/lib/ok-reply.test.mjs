import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseOkReply, okRevisedText, okVoidedNote, okWaitingReply, okWaitingNote, okReviewWaitText } from './ok-reply.mjs'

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

// covers: T3 (#5073) — ok-again carries a note without an ask (for the build verdict) and a text with exactly one
test('#5073: ok-again has a note with no ask and a text that is the note plus one okAsk line', () => {
  const x = r('final', { okBeforeFinal: true })
  assert.equal(x.note, 'Your earlier `ok` came before this verdict, so it did not count.')
  assert.doesNotMatch(x.note, /Reply `ok`|reply `ok`/i)
  assert.equal(x.text, `${x.note}\nReply \`ok\` → merges as is`)
  assert.equal(r('pending').note, undefined)
})

// covers: T3 (#5002, #5073) — the main-branch texts; the epic texts stay as they are without `main`
test('main: pending / failed / no-go / needs-owner get the main texts; other → null', () => {
  const m = (kind) => chooseOkReply({ state: { kind }, ownerOk: true, main: true })
  assert.deepEqual(m('pending'), { reason: 'main-waiting', text: 'Your `ok` is kept. It merges by itself if the build review says go.' })
  assert.deepEqual(m('failed'), { reason: 'main-failed', text: 'The build review could not run after your `ok`. Reply `ok` → merges as is' })
  assert.deepEqual(m('round1'), { reason: 'main-no-go', text: 'The build review said no-go after your `ok`. Reply `ok` → merges as is' })
  assert.deepEqual(m('final'), m('round1'))
  assert.deepEqual(m('needs-owner'), { reason: 'main-needs-owner', text: 'The build review asked you a question after your `ok`. Reply `ok` → merges as is' })
  for (const k of ['failed', 'round1', 'needs-owner']) assert.ok(m(k).text.endsWith('Reply `ok` → merges as is'))
  assert.equal(m('other'), null)
  assert.equal(m(undefined), null)
  assert.equal(chooseOkReply({ state: { kind: 'pending' }, ownerOk: false, main: true }), null)
  assert.equal(r('pending').reason, 'pending')
  assert.match(r('pending').text, /hasn't posted yet/)
})

// covers: T2 (#4815), T3 (#5073)
test('revised text names the ok time in Brussels and the short sha', () => {
  assert.equal(okRevisedText({ approvedAt: '2026-12-01T09:42:15Z', commit: '634a55d0abc' }),
    'Your `ok` from 1 Dec 10:42 was before commit 634a55d. Reply `ok` → merges')
})

// covers: T3 (#4815, #5073)
test('okVoidedNote posts once per approval and voiding commit, only when the ok is needed', () => {
  const go = { go: false, code: 'revised', approvedAt: '2026-12-01T09:42:15Z', commit: '634a55d0abc' }
  const note = okVoidedNote({ go, needsOk: true, comments: [] })
  const marker = '<!-- ok-voided:2026-12-01T09:42:15Z:634a55d0abc -->'
  assert.equal(note.marker, marker)
  assert.ok(note.body.startsWith('<!-- pipeline-note -->'))
  assert.ok(note.body.includes(marker))
  assert.ok(note.body.includes('> 🤖 **pi.dev harness**'))
  assert.ok(note.body.includes('Your `ok` from 1 Dec 10:42 was before commit 634a55d. Reply `ok` → merges'))
  assert.doesNotMatch(note.body, /@/)
  assert.equal(okVoidedNote({ go, needsOk: true, comments: [{ body: `x\n${marker}` }] }), null)
  assert.equal(okVoidedNote({ go, needsOk: false, comments: [] }), null)
  assert.equal(okVoidedNote({ go: { go: true, approvedAt: go.approvedAt }, needsOk: true, comments: [] }), null)
  assert.equal(okVoidedNote({ go: { go: false, reason: 'no owner approval' }, needsOk: true }), null)
  const fresh = okVoidedNote({ go: { ...go, approvedAt: '2026-12-01T13:09:01Z' }, needsOk: true, comments: [{ body: marker }] })
  assert.ok(fresh && fresh.marker !== marker)
})

// #5129: okWaitingReply is the inline note the automerge workflow picked (WF:373-375), moved here unchanged.
const GO = { go: true, approvedAt: '2026-12-10T10:00:00Z' }
test('#5129 okWaitingReply: no-review / ok-waiting pick what the workflow picked; merge and !go.go → null', () => {
  assert.deepEqual(okWaitingReply({ gate: { merge: false, code: 'no-review' }, go: GO, reviewSt: { kind: 'round1' } }), chooseOkReply({ state: { kind: 'round1' }, ownerOk: true }))
  assert.deepEqual(okWaitingReply({ gate: { merge: false, code: 'ok-waiting', review: 'pending' }, go: GO, reviewSt: { kind: 'other' } }),
    chooseOkReply({ state: { kind: 'pending' }, ownerOk: true, main: true }))
  const final = { kind: 'final', at: '2026-12-10T11:00:00Z' }
  assert.equal(okWaitingReply({ gate: { merge: false, code: 'no-review' }, go: GO, reviewSt: final }).reason, 'ok-again')
  assert.equal(okWaitingReply({ gate: { merge: false, code: 'no-review' }, go: { ...GO, approvedAt: '2026-12-10T12:00:00Z' }, reviewSt: final }), null)
  assert.equal(okWaitingReply({ gate: { merge: true, code: 'merge' }, go: GO, reviewSt: { kind: 'pending' } }), null)
  assert.equal(okWaitingReply({ gate: { merge: false, code: 'no-review' }, go: { go: false }, reviewSt: { kind: 'pending' } }), null)
  assert.equal(okWaitingReply({ gate: { merge: false, code: 'red' }, go: GO, reviewSt: { kind: 'pending' } }), null)
})

test('#5129 okWaitingNote: same text and marker as the workflow note; null once the marker is posted', () => {
  const args = { gate: { merge: false, code: 'no-review' }, go: GO, reviewSt: { kind: 'pending' }, headSha: 'abc' }
  const note = okWaitingNote({ ...args, comments: [] })
  assert.equal(note.marker, '<!-- build-ok-waiting:pending:abc -->')
  assert.ok(note.body.startsWith('<!-- pipeline-note -->'))
  assert.ok(note.body.includes(note.marker))
  assert.ok(note.body.includes(chooseOkReply({ state: { kind: 'pending' }, ownerOk: true }).text))
  assert.ok(note.body.endsWith('<sub>🤖 agent pipeline (CI) · auto-merge (#3173)</sub>'))
  assert.equal(okWaitingNote({ ...args, comments: [{ body: `x ${note.marker}` }] }), null)
  assert.equal(okWaitingNote({ ...args, gate: { merge: true, code: 'merge' } }), null)
})

test('#5129 okReviewWaitText: the two review-wait sentences, else null', () => {
  assert.equal(okReviewWaitText({ code: 'head-unreviewed', n: 7 }), "Your `ok` is kept: the newest commit isn't reviewed yet; #7 merges once the build review says go on it.")
  assert.equal(okReviewWaitText({ code: 'needs-approved', n: 7 }), "Your `ok` is noted; #7 merges once it carries `build:approved` (the build review's go on this commit).")
  assert.equal(okReviewWaitText({ code: 'no-review', n: 7 }), null)
  assert.equal(okReviewWaitText({ code: 'toString', n: 7 }), null)
})
