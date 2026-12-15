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
import { makeCounter, redactReason, DEFAULT_COUNT_MODEL } from './tokens.mjs'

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

// #5246 — the model actually sent to count_tokens, captured from the request body.
const capturingFetch = (sent) => async (url, init) => {
  sent.push(JSON.parse(init.body).model)
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ input_tokens: 3 }),
    json: async () => ({ input_tokens: 3 })
  }
}

// T1
test('no override → probe and count send claude-haiku-4-5-20251001, and it is returned as model', async () => {
  assert.equal(DEFAULT_COUNT_MODEL, 'claude-haiku-4-5-20251001')
  const sent = []
  const c = await makeCounter({ apiKey: KEY, env: {}, fetch: capturingFetch(sent) })
  await c.count('anything')
  assert.equal(c.tokenizer, 'anthropic')
  assert.equal(c.model, 'claude-haiku-4-5-20251001')
  assert.deepEqual(sent, ['claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001'])
})

// T2
test('LOOP_STATION_COUNT_MODEL in the injected env is sent and returned; heuristic returns model null', async () => {
  const sent = []
  const c = await makeCounter({ apiKey: KEY, env: { LOOP_STATION_COUNT_MODEL: 'x' }, fetch: capturingFetch(sent) })
  await c.count('anything')
  assert.equal(c.model, 'x')
  assert.deepEqual(sent, ['x', 'x'])

  const h = await makeCounter({ apiKey: undefined, env: { LOOP_STATION_COUNT_MODEL: 'x' } })
  assert.equal(h.tokenizer, 'heuristic')
  assert.equal(h.model, null)
  const f = await makeCounter({ apiKey: KEY, env: {}, fetch: stubFetch(404, { error: { message: 'model: x' } }) })
  assert.equal(f.tokenizer, 'heuristic')
  assert.equal(f.model, null)
})

test('redactReason removes any sk-ant- token, not only the configured key', () => {
  const out = redactReason('bad key sk-ant-api03-OTHER_value-1 here', 'unrelated')
  assert.equal(out, 'bad key [redacted] here')
})
