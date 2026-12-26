// #5817 — the owner's one plain sentence. node --test scripts/lib/owner-ask.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { OWNER_ASK_RULE, cleanAsk, askMarker, askLine, withAskLine, missingAskWarning } from './owner-ask.mjs'
import { markerValue } from './marker.mjs'

// covers: T3
test('T3 cleanAsk: nothing can close the hidden line early', () => {
  for (const raw of ['Merge: a --> b', 'Merge: a -<- b', 'Merge: a ---- b <!-- x -->']) {
    const s = cleanAsk(raw)
    assert.ok(s, raw)
    assert.equal(s.includes('--'), false, s)
    assert.equal(s.includes('>'), false, s)
    assert.equal(s.includes('<'), false, s)
    // the hidden line stays one parseable marker line
    assert.equal(markerValue(`${askMarker(raw)}\nvisible`, /^<!-- owner-ask: (.*) -->$/), s)
  }
})

test('T3 cleanAsk: mention, markdown, first line', () => {
  assert.equal(cleanAsk('Look: @pmcp please check the list'), 'Look: pmcp please check the list')
  assert.equal(cleanAsk('**Merge:** `x` is _now_ [fixed](https://example.com)'), 'Merge: x is now fixed')
  assert.equal(cleanAsk('- > ## Merge: one mail a day'), 'Merge: one mail a day')
  assert.equal(cleanAsk('\n\nMerge: first line\nChoose: second line'), 'Merge: first line')
  assert.equal(cleanAsk('  Merge:   spaced    out  '), 'Merge: spaced out')
})

test('T3 cleanAsk: unusable text gives an empty string', () => {
  for (const raw of ['', undefined, null, 'none', 'None', 'n/a', 'N/A', '-', '(only for a go)', '[only for a go]',
    'Merge: #5789 fixes it', '#12 is ready', 'Look: https://github.com/a/b', 'https://www.github.com/a', 'x'.repeat(161)]) {
    assert.equal(cleanAsk(raw), '', String(raw))
    assert.equal(askMarker(raw), '', String(raw))
    assert.equal(askLine(raw), '', String(raw))
  }
})

test('T3 cleanAsk: a plain number and 160 characters are kept', () => {
  assert.equal(cleanAsk('10 mails less a day'), '10 mails less a day')
  assert.equal(cleanAsk('Merge: 10 mails less a day'), 'Merge: 10 mails less a day')
  const max = `Merge: ${'a'.repeat(153)}`
  assert.equal(max.length, 160)
  assert.equal(cleanAsk(max), max)
})

test('withAskLine puts the line right after the first Next/Needs line, or nowhere', () => {
  assert.equal(withAskLine('head\n**Needs:** answer\nmore', 'Merge: x'), 'head\n**Needs:** answer\nMerge: x\nmore')
  assert.equal(withAskLine('head\n**Next:** none.', 'Merge: x'), 'head\n**Next:** none.\nMerge: x')
  assert.equal(withAskLine('head\n**Needs:** answer', ''), 'head\n**Needs:** answer')
  assert.equal(withAskLine('head only', 'Merge: x'), 'head only')
})

test('missingAskWarning: only when the comment asks and the sentence is unusable, never the reviewer\'s words', () => {
  assert.match(missingAskWarning(true, ''), /^::warning::/)
  assert.equal(missingAskWarning(true, 'Merge: x'), '')
  assert.equal(missingAskWarning(false, ''), '')
})

// covers: T8
test('T8 both reviewer personas carry OWNER_ASK_RULE word for word under ### For the owner', () => {
  for (const f of ['build-reviewer.md', 'plan-reviewer.md']) {
    const text = readFileSync(new URL(`../../.claude/agents/${f}`, import.meta.url), 'utf8')
    assert.ok(text.includes(OWNER_ASK_RULE), f)
    assert.match(text, /^### For the owner$/m, f)
  }
})
