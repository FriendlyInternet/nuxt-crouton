/**
 * #5849 — the owner's one plain sentence on a design sign-off hold and on a builder's question.
 * Goes through the real entry points: parsePlan → planToActions → runActions('signoff-hold') for
 * the hold, and postWorkerQuestion (fake gh/fs) for the builder's question.
 *
 *   node --test scripts/lib/owner-ask-holds.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parsePlan, planToActions, runActions, renderSignoffHoldBody, applySignoffFallback } from '../apply-decompose-plan.mjs'
import { parseQuestion, questionComment, postWorkerQuestion } from './worker-question.mjs'
import { OWNER_ASK_RULE, MOCKUP_MISSING_ASK } from './owner-ask.mjs'
import { markerValue } from './marker.mjs'
import { readRecord } from './reply-record.mjs'
import { SIGNOFF_MARKER, HOLD_HEADING, isHoldComment, signoffAsked, mockupState } from './signoff-route.mjs'

const ASK_RE = /^<!-- owner-ask: (.*) -->$/
const SENTENCE = 'Look: the phone menu is drawn; say if it is right.'
const WARN = '::warning::no usable "For the owner" sentence was written'
const CTX = { target: 5849, epic: 5849, depth: 0, epic_branch: null, knownLabels: [] }
const ART = { images: [], errors: {} }

// Frozen from main (4d04a98) for the same inputs, before #5849 — a missing sentence must change nothing.
const MAIN_HOLD = "<!-- design-signoff-hold -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _design sign-off gate (#1821)_\n\n## 🎨 Design sign-off needed before building\n\nS\n\n### Decide these forks\n1. Q?\n\n---\n@pmcp — Reply `ok` → builds it from this design, or answer the forks above and I'll revise. Holding on `status:blocked`."
const MAIN_QUESTION = '<!-- reply-record:v1 {"kind":"worker-question","question":"Keep the old menu? I recommend yes","needs":"answer","accepts":["other"],"starts":{"other":"answer-worker"}} -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _the worker\'s question during the build_\n\n## 🔀 Blocked — Keep the old menu? I recommend yes\n**Needs:** answer\n\n@pmcp more\n'
const Q_BASE = 'Keep the old menu? I recommend yes\n**Needs:** answer'
const Q_WITH = `${Q_BASE}\n**For the owner:** Choose: keep the old menu or the new one?\nmore`

/** The hold as the 'signoff-hold' handler posts it, plus what it logged. */
function postHold(signoff) {
  const logs = []
  let body = ''
  const acts = planToActions(parsePlan({ signoff }), CTX)
  runActions(acts, { repo: 'o/r', exec: () => '', log: (m) => logs.push(m), writeBody: (t, b) => { if (t.startsWith('signoff')) body = b; return `/tmp/${t}` } })
  return { body, logs }
}

function fakeGh() {
  const calls = []
  return { calls, gh: (args) => { calls.push(args); return '' } }
}
function fakeFs(files = {}) {
  const written = {}
  return { written, fs: { exists: (p) => p in files, readFile: (p) => files[p], writeFile: (p, s) => { written[p] = s } } }
}
function postQuestion(text) {
  const { gh, calls } = fakeGh()
  const { fs, written } = fakeFs({ '/rt/q.md': text })
  const logs = []
  const r = postWorkerQuestion({ file: '/rt/q.md', issue: 5849, owner: 'pmcp', gh, fs, log: (m) => logs.push(m) })
  return { r, calls, body: written['/rt/q.md.comment.md'], logs }
}

test('T1 a design hold carries the sentence hidden on line 2 and visible right under the heading', () => {
  const { body, logs } = postHold({ summary: 'S', questions: ['Q?'], ask: SENTENCE })
  const lines = body.split('\n')
  assert.equal(markerValue(body, ASK_RE), SENTENCE)
  assert.equal(lines[0], SIGNOFF_MARKER)
  assert.equal(lines[1], `<!-- owner-ask: ${SENTENCE} -->`)
  const h = lines.indexOf(HOLD_HEADING)
  assert.deepEqual(lines.slice(h + 1, h + 5), ['', SENTENCE, '', 'S'])
  assert.ok(!logs.some((m) => m.startsWith(WARN)))
})

test('T1 a builder question carries the sentence hidden after the reply record and visible after Needs', () => {
  const body = questionComment({ text: Q_WITH, prOpen: false }).body
  const lines = body.split('\n')
  const sentence = 'Choose: keep the old menu or the new one?'
  assert.equal(markerValue(body, ASK_RE), sentence)
  assert.ok(lines[0].startsWith('<!-- reply-record:v1 '))
  assert.equal(lines[1], `<!-- owner-ask: ${sentence} -->`)
  const n = lines.findIndex((l) => l.startsWith('**Needs:**'))
  assert.equal(lines[n + 1], sentence)
  assert.ok(!body.includes('**For the owner:**'))
})

test('T2 no sentence or an unusable one: the hold is byte-identical to main and the run log warns once', () => {
  for (const ask of [undefined, 'none', 'x'.repeat(200), '#123 fix', 42]) {
    const { body, logs } = postHold({ summary: 'S', questions: ['Q?'], ...(ask === undefined ? {} : { ask }) })
    assert.equal(body, MAIN_HOLD, `ask=${String(ask).slice(0, 20)}`)
    assert.equal(logs.filter((m) => m.startsWith(WARN)).length, 1)
  }
})

test('T2 no sentence or an unusable one: the builder question is byte-identical to main and warns once', () => {
  for (const ask of [null, 'none', 'x'.repeat(200), '#123 fix']) {
    const text = ask === null ? `${Q_BASE}\nmore` : `${Q_BASE}\n**For the owner:** ${ask}\nmore`
    const { body, logs, r } = postQuestion(text)
    assert.equal(body, MAIN_QUESTION, `ask=${String(ask).slice(0, 20)}`)
    assert.equal(logs.filter((m) => m.startsWith(WARN)).length, 1)
    assert.equal(r.code, 0)
  }
})

test('T3 the code-built fallback hold asks the fixed mockup question', () => {
  const plan = applySignoffFallback({ leaf: true, children: [] }, { text: 'Do X\n**Hold for design sign-off first**', comments: [] })
  assert.equal(plan.signoff.ask, MOCKUP_MISSING_ASK)
  const body = renderSignoffHoldBody({ signoff: plan.signoff, art: ART, rawBase: null })
  assert.equal(markerValue(body, ASK_RE), MOCKUP_MISSING_ASK)
  assert.ok(body.split('\n').includes(MOCKUP_MISSING_ASK))
})

test('T4 a sentence on line 1 of the question file: heading and record use the real question', () => {
  const body = questionComment({ text: `**For the owner:** Choose: x or y?\nShip x or y? I recommend x\n**Needs:** answer`, prOpen: false }).body
  assert.ok(body.includes('## 🔀 Blocked — Ship x or y? I recommend x\n'))
  assert.equal(readRecord(body).question, 'Ship x or y? I recommend x')
  assert.equal(markerValue(body, ASK_RE), 'Choose: x or y?')
})

test('T4 a question file with only the sentence still posts, records and blocks', () => {
  assert.equal(parseQuestion('**For the owner:** Choose: x or y?').lead, 'Choose: x or y?')
  const { r, calls, body, logs } = postQuestion('**For the owner:** Choose: x or y?')
  assert.deepEqual(r, { posted: true, record: true, code: 0 })
  assert.equal(calls.filter((a) => a[0] === 'issue' && a[1] === 'comment').length, 1)
  assert.equal(calls.filter((a) => a.includes('--add-label') && a.includes('status:blocked')).length, 1)
  assert.ok(body.includes('## 🔀 Blocked — Choose: x or y?'))
  assert.equal(readRecord(body).kind, 'worker-question')
  assert.ok(!logs.some((m) => m.startsWith('::error::')))
})

test('T5 the hidden line changes nothing for the hold and record readers', () => {
  const withAsk = postHold({ summary: 'S', questions: ['Q?'], ask: SENTENCE }).body
  assert.ok(withAsk.split('\n').includes(`<!-- owner-ask: ${SENTENCE} -->`))
  const text = 'Do X\n**Hold for design sign-off first**'
  for (const body of [withAsk, MAIN_HOLD]) {
    assert.equal(isHoldComment(body), true)
    assert.equal(signoffAsked([{ body }]), true)
    assert.equal(mockupState({ text, comments: [{ body }] }), 'posted')
  }
  const qWith = questionComment({ text: Q_WITH, prOpen: false }).body
  assert.ok(qWith.includes('<!-- owner-ask: '))
  assert.deepEqual(readRecord(qWith), readRecord(MAIN_QUESTION))
})

test('T6 both agent prompts carry the owner-sentence rule word for word', () => {
  const dec = readFileSync(new URL('../../.claude/agents/pi-decomposer.md', import.meta.url), 'utf8')
  const wrk = readFileSync(new URL('../../.claude/agents/pi-worker.md', import.meta.url), 'utf8')
  assert.ok(dec.includes(OWNER_ASK_RULE))
  assert.ok(wrk.includes(OWNER_ASK_RULE))
  assert.ok(dec.includes('"ask"'))
  assert.ok(wrk.includes('**For the owner:**'))
})
