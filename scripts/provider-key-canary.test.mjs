import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classify,
  runCanary,
  ALERT_STATES,
  classifySubscription,
  probeSubscription,
  subscriptionChildEnv,
  crashSummary,
  PROVIDERS,
} from './provider-key-canary.mjs'

const anthropicDry = JSON.stringify({
  type: 'error',
  error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' },
})
const openaiQuota = JSON.stringify({
  error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' },
})
const openaiRateLimit = JSON.stringify({ error: { message: 'Rate limit reached', type: 'rate_limit_error' } })
const badKey = JSON.stringify({ error: { type: 'authentication_error', message: 'invalid x-api-key' } })

test('classify: 200 → ok', () => {
  assert.equal(classify(200, '{}').state, 'ok')
})

test('classify: Anthropic out-of-credit (400) → dry', () => {
  assert.equal(classify(400, anthropicDry).state, 'dry')
})

test('classify: OpenAI insufficient_quota is a 429 but must read as DRY, not ratelimited', () => {
  // The load-bearing edge: OpenAI signals "out of credit" with HTTP 429. The billing
  // check must win over the 429 check or a dead key looks like a transient blip.
  assert.equal(classify(429, openaiQuota).state, 'dry')
})

test('classify: a genuine 429 rate-limit → ratelimited (transient, NOT an alert)', () => {
  const r = classify(429, openaiRateLimit)
  assert.equal(r.state, 'ratelimited')
  assert.equal(ALERT_STATES.has(r.state), false)
})

test('classify: bad key → auth', () => {
  assert.equal(classify(401, badKey).state, 'auth')
  assert.equal(classify(200, '{}').state !== 'auth', true)
})

test('classify: unknown 500 → error', () => {
  assert.equal(classify(500, 'upstream boom').state, 'error')
})

test('ALERT_STATES is exactly auth, dry, limit, near-limit, missing-token (#5503)', () => {
  assert.deepEqual([...ALERT_STATES].sort(), ['auth', 'dry', 'limit', 'missing-token', 'near-limit'])
})

test('runCanary: unconfigured provider is skipped, not alerted', async () => {
  const summary = await runCanary([{ id: 'ghost', keyEnv: 'DEFINITELY_UNSET_KEY_XYZ', probe: async () => ({ status: 200, text: async () => '{}' }) }])
  assert.equal(summary.results[0].state, 'unconfigured')
  assert.equal(summary.ok, true)
})

test('runCanary: a dry provider drives ok=false and names the key', async () => {
  process.env.__FAKE_KEY = 'x'
  const summary = await runCanary([
    { id: 'fakeprov', keyEnv: '__FAKE_KEY', probe: async () => ({ status: 400, text: async () => anthropicDry }) },
  ])
  assert.equal(summary.ok, false)
  assert.deepEqual(summary.alerting, ['fakeprov'])
  delete process.env.__FAKE_KEY
})

test('runCanary: a network throw surfaces as error (canary noise), not a false all-clear alert', async () => {
  process.env.__FAKE_KEY2 = 'x'
  const summary = await runCanary([
    { id: 'neterr', keyEnv: '__FAKE_KEY2', probe: async () => { throw new Error('ENOTFOUND api.example') } },
  ])
  assert.equal(summary.results[0].state, 'error')
  assert.equal(summary.ok, true) // error is not an alert state; it doesn't cry "key dry"
  delete process.env.__FAKE_KEY2
})

// ── #5503 T1: the Claude subscription ───────────────────────────────────────────────────────────────

const LIMIT_TEXT = "You've hit your weekly limit · resets Dec 21, 4pm (UTC)"
const jl = (...objs) => objs.map((o) => JSON.stringify(o)).join('\n') + '\n'
const init = { type: 'system', subtype: 'init', tools: [], cwd: '/tmp/x' }
const say = (text, extra = {}) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...extra })
const result = (isError, text = 'ok') => ({ type: 'result', subtype: 'success', is_error: isError, result: text })
const rle = (info) => ({ type: 'rate_limit_event', rate_limit_info: info })
const answered = (...extra) => jl(init, ...extra, say('ok'), result(false))

test('#5503 T1: stream-json at the limit (assistant marked rate_limit, is_error, exit 1) → limit seven_day, clean resets', () => {
  const r = classifySubscription({ stdout: jl(init, say(LIMIT_TEXT, { error: 'rate_limit' }), result(true, LIMIT_TEXT)), exitCode: 1 })
  assert.equal(r.state, 'limit')
  assert.equal(r.limit, 'seven_day')
  assert.equal(r.resets, 'Dec 21, 4pm (UTC)')
})

test('#5503 T1: exit 0 and is_error:false but still marked rate_limit → limit, never ok', () => {
  const r = classifySubscription({ stdout: jl(init, say(LIMIT_TEXT, { error: 'rate_limit' }), result(false, LIMIT_TEXT)), exitCode: 0 })
  assert.equal(r.state, 'limit')
  assert.equal(r.limit, 'seven_day')
})

test('#5503 T1: the plain-text 18 Dec line + exit 1 → limit seven_day, resets Dec 21, 4pm (UTC)', () => {
  const r = classifySubscription({ stdout: LIMIT_TEXT + '\n', exitCode: 1 })
  assert.equal(r.state, 'limit')
  assert.equal(r.limit, 'seven_day')
  assert.equal(r.resets, 'Dec 21, 4pm (UTC)')
})

test('#5503 T1: rate_limit_event rejected without an answer → limit (reset from resetsAt)', () => {
  const r = classifySubscription({ stdout: jl(init, rle({ status: 'rejected', rateLimitType: 'seven_day', resetsAt: 1798473600 }), result(true, 'boom')), exitCode: 1 })
  assert.equal(r.state, 'limit')
  assert.equal(r.limit, 'seven_day')
  assert.equal(r.resets, new Date(1798473600 * 1000).toISOString())
})

test('#5503 T1: answered + rejected (overage) → ok', () => {
  const r = classifySubscription({ stdout: answered(rle({ status: 'rejected', rateLimitType: 'seven_day' })), exitCode: 0 })
  assert.equal(r.state, 'ok')
})

test('#5503 T1: answered + seven_day allowed_warning → near-limit with the percentage from either place', () => {
  const viaWindows = classifySubscription({
    stdout: answered(rle({ status: 'allowed_warning', rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 0.82 } } })),
    exitCode: 0,
  })
  assert.equal(viaWindows.state, 'near-limit')
  assert.equal(viaWindows.percent, 82)
  assert.equal(viaWindows.limit, 'seven_day')
  assert.ok(viaWindows.rateLimitInfo.unifiedWindows, 'rateLimitInfo is kept for the log')
  const topLevel = classifySubscription({ stdout: answered(rle({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.82 })), exitCode: 0 })
  assert.equal(topLevel.state, 'near-limit')
  assert.equal(topLevel.percent, 82)
  const neither = classifySubscription({ stdout: answered(rle({ status: 'allowed_warning', rateLimitType: 'seven_day' })), exitCode: 0 })
  assert.equal(neither.state, 'near-limit')
  assert.equal(neither.percent, undefined)
})

test('#5503 T1: answered + five_hour warning → ok; answered with no event → ok', () => {
  assert.equal(classifySubscription({ stdout: answered(rle({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.9 })), exitCode: 0 }).state, 'ok')
  assert.equal(classifySubscription({ stdout: answered(), exitCode: 0 }).state, 'ok')
})

test('#5503 T1: assistant text but result.is_error:true with unknown text → error', () => {
  assert.equal(classifySubscription({ stdout: jl(init, say('ok'), result(true, 'something odd')), exitCode: 0 }).state, 'error')
})

test('#5503 T1: auth text → auth', () => {
  assert.equal(classifySubscription({ stdout: '', stderr: 'Invalid API key · Please run /login', exitCode: 1 }).state, 'auth')
  assert.equal(classifySubscription({ stdout: jl(init, say('OAuth token has expired', { error: 'authentication_failed' }), result(true, 'x')), exitCode: 1 }).state, 'auth')
})

test('#5503 T1: unknown output, timeout and not found → error', () => {
  assert.equal(classifySubscription({ stdout: 'garbage', exitCode: 1 }).state, 'error')
  assert.equal(classifySubscription({ timedOut: true }).state, 'error')
  assert.equal(classifySubscription({ notFound: true }).state, 'error')
})

test('#5503 T1: retry — error, error, ok → ok, 2 min apart; three errors → alerting error', async () => {
  const outs = [{ stdout: 'x', exitCode: 1 }, { stdout: 'x', exitCode: 1 }, { stdout: answered(), exitCode: 0 }]
  const gaps = []
  const r = await probeSubscription({ run: async () => outs.shift(), sleep: async (ms) => gaps.push(ms), model: 'm' })
  assert.equal(r.state, 'ok')
  assert.deepEqual(gaps, [120000, 120000])

  let calls = 0
  const bad = await probeSubscription({ run: async () => (calls++, { stdout: 'x', exitCode: 1 }), sleep: async () => {}, model: 'm' })
  assert.equal(calls, 3)
  assert.equal(bad.state, 'error')
  assert.equal(bad.alerts, true)
  assert.equal(bad.detail, "the check can't tell whether the subscription works")
  const s = await runCanary([{ id: 'claude-subscription', keyEnv: 'TOK', kind: 'subscription' }], { env: { TOK: 't' }, probeSubscription: async () => bad })
  assert.equal(s.ok, false)
  assert.deepEqual(s.alerting, ['claude-subscription'])
})

test('#5503 T1: a limit never retries', async () => {
  let calls = 0
  const r = await probeSubscription({ run: async () => (calls++, { stdout: LIMIT_TEXT, exitCode: 1 }), sleep: async () => {}, model: 'm' })
  assert.equal(r.state, 'limit')
  assert.equal(calls, 1)
})

test('#5503 T1: unset subscription token → missing-token alert; unset OPENAI_KEY → no alert', async () => {
  const s = await runCanary(PROVIDERS.filter((p) => p.id !== 'anthropic'), {
    env: {},
    probeSubscription: async () => assert.fail('must not probe without a token'),
  })
  const byId = Object.fromEntries(s.results.map((r) => [r.id, r]))
  assert.equal(byId['claude-subscription'].state, 'missing-token')
  assert.equal(byId.openai.state, 'unconfigured')
  assert.deepEqual(s.alerting, ['claude-subscription'])
})

test('#5503 T1: the child env carries only PATH, HOME, the OAuth token and LANG', () => {
  const env = subscriptionChildEnv({
    PATH: '/bin', HOME: '/h', LANG: 'C', CLAUDE_CODE_OAUTH_TOKEN: 'oauth',
    ANTHROPIC_KEY: 'a', ANTHROPIC_API_KEY: 'b', OPENAI_KEY: 'c', GH_TOKEN: 'd', GITHUB_TOKEN: 'e', RESEND_API_KEY: 'f',
  })
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', LANG: 'C', CLAUDE_CODE_OAUTH_TOKEN: 'oauth' })
})

test('#5503 T1: the real CLI writes --out (no tee) and exits 0; with no tokens the subscription reads missing-token', async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtempSync, readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const out = join(mkdtempSync(join(tmpdir(), 'canary-test-')), 'canary.json')
  const stdout = execFileSync('node', ['scripts/provider-key-canary.mjs', '--out', out], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  })
  const file = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(JSON.parse(stdout), file)
  const sub = file.results.find((r) => r.id === 'claude-subscription')
  assert.equal(sub.state, 'missing-token')
  assert.equal(file.ok, false)
})

test('#5503 T1: a crash reads as an alerting subscription error, never all-healthy', () => {
  const s = crashSummary(new Error('boom'))
  assert.equal(s.ok, false)
  assert.deepEqual(s.results, [{ id: 'claude-subscription', kind: 'subscription', state: 'error', alerts: true, detail: 'canary crashed: boom' }])
})
