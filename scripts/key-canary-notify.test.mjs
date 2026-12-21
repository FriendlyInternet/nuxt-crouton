// #5503 T2 — one delivered mail per change. Run: node --test scripts/key-canary-notify.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, stateKey, readMarker, writeMarker, pickStandingIssue, describe, main, MARKER } from './key-canary-notify.mjs'

const sub = (state, extra = {}) => ({ id: 'claude-subscription', kind: 'subscription', state, ...extra })
const okHttp = { id: 'anthropic', state: 'ok' }
const summaryOf = (...results) => ({ ok: false, results: [okHttp, ...results] })
const weeklyLimit = sub('limit', { limit: 'seven_day', resets: 'Dec 21, 4pm (UTC)' })
const fiveHourLimit = sub('limit', { limit: 'five_hour', resets: '9pm (UTC)' })
const near = (percent) => sub('near-limit', { limit: 'seven_day', percent })
const BOT = { login: 'app/github-actions' }

test('stateKey: never includes the percentage; non-alerting results read ok', () => {
  assert.equal(stateKey(near(82)), 'near-limit:seven_day')
  assert.equal(stateKey(near(90)), 'near-limit:seven_day')
  assert.equal(stateKey(weeklyLimit), 'limit:seven_day')
  assert.equal(stateKey(sub('error', { alerts: true })), 'error')
  assert.equal(stateKey({ id: 'anthropic', state: 'error' }), 'ok')
  assert.equal(stateKey({ id: 'openai', state: 'unconfigured' }), 'ok')
  assert.equal(stateKey(sub('missing-token')), 'missing-token')
})

test('marker round-trips', () => {
  const s = { 'claude-subscription': 'limit:seven_day', anthropic: 'ok' }
  assert.deepEqual(readMarker(`x\n${writeMarker(s)}\ny`), s)
  assert.equal(readMarker('no marker'), null)
})

test('new limit → mail, with the limit name and reset time', () => {
  const d = decide(null, summaryOf(weeklyLimit))
  assert.equal(d.action, 'mail')
  assert.match(d.subject, /Claude subscription: weekly limit reached — resets Dec 21, 4pm \(UTC\)/)
  assert.ok(d.body.includes(MARKER))
  assert.deepEqual(readMarker(d.body), { anthropic: 'ok', 'claude-subscription': 'limit:seven_day' })
})

test('same limit, last mail delivered (saved) → no mail, body only', () => {
  const d = decide({ anthropic: 'ok', 'claude-subscription': 'limit:seven_day' }, summaryOf(weeklyLimit))
  assert.equal(d.action, 'update')
})

test('same limit, last mail failed (not saved) → mail again', () => {
  assert.equal(decide({ anthropic: 'ok', 'claude-subscription': 'ok' }, summaryOf(weeklyLimit)).action, 'mail')
  assert.equal(decide(null, summaryOf(weeklyLimit)).action, 'mail')
})

test('near-limit 82% → 90% → no mail', () => {
  const d = decide({ 'claude-subscription': 'near-limit:seven_day' }, summaryOf(near(90)))
  assert.equal(d.action, 'update')
  assert.match(d.text, /weekly limit 90% used/)
})

test('near-limit → limit → mail', () => {
  assert.equal(decide({ 'claude-subscription': 'near-limit:seven_day' }, summaryOf(weeklyLimit)).action, 'mail')
})

test('5-hour limit → weekly limit → mail', () => {
  assert.equal(decide({ 'claude-subscription': 'limit:five_hour' }, summaryOf(weeklyLimit)).action, 'mail')
  assert.match(decide(null, summaryOf(fiveHourLimit)).subject, /5-hour limit reached/)
})

test('5-hour limit → weekly near-limit (saved, no mail) → weekly limit → mail', () => {
  const step = decide({ 'claude-subscription': 'limit:five_hour' }, summaryOf(near(82)))
  assert.equal(step.action, 'update')
  assert.equal(step.newStates['claude-subscription'], 'near-limit:seven_day')
  assert.equal(decide(readMarker(step.body), summaryOf(weeklyLimit)).action, 'mail')
})

test('limit → ok → close, no mail; nothing open and all ok → none', () => {
  assert.equal(decide({ 'claude-subscription': 'limit:seven_day' }, summaryOf(sub('ok'))).action, 'close')
  assert.equal(decide(null, summaryOf(sub('ok'))).action, 'none')
})

test('empty or broken result → refuse, never close', () => {
  for (const s of [null, undefined, {}, { ok: true }, { results: 'x' }]) assert.equal(decide({ a: 'limit:seven_day' }, s).action, 'refuse')
})

test('texts name the key and what is wrong', () => {
  assert.equal(describe(near(82)), 'Claude subscription: weekly limit 82% used')
  assert.equal(describe(sub('error', { alerts: true, detail: "the check can't tell whether the subscription works" })), "Claude subscription: the check can't tell whether the subscription works")
  assert.equal(describe(sub('missing-token')), 'CLAUDE_CODE_OAUTH_TOKEN is not set — every pi run needs it')
  assert.equal(describe({ id: 'anthropic', state: 'dry' }), 'anthropic API key: credit balance too low — top up')
})

test('a marker issue by another author is ignored', () => {
  const mine = { number: 2, body: MARKER, author: BOT }
  assert.equal(pickStandingIssue([{ number: 1, body: MARKER, author: { login: 'mallory' } }, mine]), mine)
  assert.equal(pickStandingIssue([{ number: 1, body: MARKER, author: { login: 'mallory' } }]), null)
  assert.ok(pickStandingIssue([{ number: 3, body: MARKER, author: { login: 'github-actions[bot]' } }]))
})

// ── The CLI (the code path the workflow runs), with gh/fetch/readFile injected ──
function harness({ issues = [], summary, fetchStatus = 200, env = {} } = {}) {
  const calls = []
  const mails = []
  const gh = (args) => {
    calls.push(args)
    return args[1] === 'list' ? JSON.stringify(issues) : ''
  }
  const fetch = async (url, init) => {
    mails.push({ url, body: JSON.parse(init.body) })
    return { ok: fetchStatus >= 200 && fetchStatus < 300, status: fetchStatus }
  }
  const readFile = () => (typeof summary === 'string' ? summary : JSON.stringify(summary))
  const fullEnv = { RESEND_API_KEY: 'k', EMAIL_FROM: 'f@x', EMAIL_TO: 'a@x, b@x', RUN_URL: 'https://run', REPO: 'o/r', ...env }
  return { calls, mails, run: () => main(['canary.json'], { gh, fetch, readFile, env: fullEnv, log: () => {} }) }
}
const writes = (calls) => calls.filter((a) => a[1] !== 'list')

test('CLI: new limit → mails, then creates the issue with the saved state', async () => {
  const h = harness({ summary: summaryOf(weeklyLimit) })
  assert.equal(await h.run(), 0)
  assert.equal(h.mails.length, 1)
  assert.deepEqual(h.mails[0].body.to, ['a@x', 'b@x'])
  const w = writes(h.calls)
  assert.equal(w.length, 1)
  assert.equal(w[0][1], 'create')
  assert.deepEqual(readMarker(w[0][w[0].indexOf('--body') + 1]), { anthropic: 'ok', 'claude-subscription': 'limit:seven_day' })
})

test('CLI: Resend non-2xx → exit 1 with no issue write', async () => {
  const h = harness({ summary: summaryOf(weeklyLimit), fetchStatus: 500 })
  assert.equal(await h.run(), 1)
  assert.equal(writes(h.calls).length, 0)
})

test('CLI: missing mail settings → exit 1 with no issue write and no mail', async () => {
  const h = harness({ summary: summaryOf(weeklyLimit), env: { RESEND_API_KEY: '' } })
  assert.equal(await h.run(), 1)
  assert.equal(h.mails.length, 0)
  assert.equal(writes(h.calls).length, 0)
})

test('CLI: same state saved → body edit only, no mail, no comment', async () => {
  const body = `${MARKER}\n${writeMarker({ anthropic: 'ok', 'claude-subscription': 'limit:seven_day' })}`
  const h = harness({ issues: [{ number: 7, body, author: BOT }], summary: summaryOf(weeklyLimit) })
  assert.equal(await h.run(), 0)
  assert.equal(h.mails.length, 0)
  assert.deepEqual(writes(h.calls).map((a) => a[1]), ['edit'])
})

test('CLI: all ok → one comment, then close, no mail', async () => {
  const body = `${MARKER}\n${writeMarker({ 'claude-subscription': 'limit:seven_day' })}`
  const h = harness({ issues: [{ number: 7, body, author: BOT }], summary: summaryOf(sub('ok')) })
  assert.equal(await h.run(), 0)
  assert.equal(h.mails.length, 0)
  assert.deepEqual(writes(h.calls).map((a) => a[1]), ['comment', 'close'])
})

test('CLI: broken result file → exit 1, never closes', async () => {
  const body = `${MARKER}\n${writeMarker({ 'claude-subscription': 'limit:seven_day' })}`
  const h = harness({ issues: [{ number: 7, body, author: BOT }], summary: '{not json' })
  assert.equal(await h.run(), 1)
  assert.equal(writes(h.calls).length, 0)
})

test('CLI: an open marker issue by another author is ignored (a new one is created, theirs untouched)', async () => {
  const h = harness({ issues: [{ number: 9, body: `${MARKER}\n${writeMarker({ 'claude-subscription': 'limit:seven_day' })}`, author: { login: 'mallory' } }], summary: summaryOf(weeklyLimit) })
  assert.equal(await h.run(), 0)
  assert.equal(h.mails.length, 1)
  const w = writes(h.calls)
  assert.deepEqual(w.map((a) => a[1]), ['create'])
})
