/**
 * Tests for the Loop Station token counter's fallback reason (#5237).
 *   node --test .claude/skills/loop-station/lib/tokens.test.mjs
 *
 * When the real counter (count_tokens) is not used, the record must say why —
 * redacted and short — so the weekly report can name the cause instead of
 * silently reading ~26% high. No live API call: every case passes an empty env
 * or a stubbed fetch, so the result never depends on the machine's key.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeCounter, redactReason } from './tokens.mjs'

const KEY = 'sk-ant-test-KEY'

const stubFetch = (status, body) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
})

// (b)
test('no key → heuristic, fallbackReason "no ANTHROPIC_API_KEY"', async () => {
  const c = await makeCounter({ apiKey: undefined, env: {} })
  assert.equal(c.tokenizer, 'heuristic')
  assert.equal(c.fallbackReason, 'no ANTHROPIC_API_KEY')
  assert.equal(typeof (await c.count('hello world')), 'number')
})

test('forced heuristic → its own reason', async () => {
  const c = await makeCounter({ env: {}, force: 'heuristic' })
  assert.equal(c.tokenizer, 'heuristic')
  assert.equal(c.fallbackReason, 'LOOP_STATION_FORCE_HEURISTIC set')
})

// (c)
test('a failing probe (400, credit balance too low) → its message, redacted, ≤ 200 chars', async () => {
  const body = {
    type: 'error',
    error: {
      type: 'invalid_request_error',
      message: `Your credit balance is too low to access the Anthropic API. key=${KEY} ` + 'x'.repeat(300)
    }
  }
  const c = await makeCounter({ apiKey: KEY, env: {}, fetch: stubFetch(400, body) })
  assert.equal(c.tokenizer, 'heuristic')
  assert.match(c.fallbackReason, /credit balance is too low/)
  assert.match(c.fallbackReason, /^count_tokens 400: /)
  assert.ok(c.fallbackReason.length <= 200, `reason is ${c.fallbackReason.length} chars`)
  assert.ok(!c.fallbackReason.includes(KEY), 'no key material in the reason')
})

test('a failing probe with a non-JSON body → the raw body', async () => {
  const c = await makeCounter({ apiKey: KEY, env: {}, fetch: stubFetch(502, 'Bad Gateway') })
  assert.equal(c.fallbackReason, 'count_tokens 502: Bad Gateway')
})

test('a healthy probe → anthropic, fallbackReason null, counts through the injected fetch', async () => {
  const c = await makeCounter({ apiKey: KEY, env: {}, fetch: stubFetch(200, { input_tokens: 3 }) })
  assert.equal(c.tokenizer, 'anthropic')
  assert.equal(c.fallbackReason, null)
  assert.equal(await c.count('anything'), 3)
})

test('redactReason removes any sk-ant- token, not only the configured key', () => {
  const out = redactReason('bad key sk-ant-api03-OTHER_value-1 here', 'unrelated')
  assert.equal(out, 'bad key [redacted] here')
})
