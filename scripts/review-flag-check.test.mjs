/**
 * #2456 contract — the review-flag check tries the app's own pages, not just `/`.
 *
 *   node --test scripts/review-flag-check.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { candidatePaths, snippet, checkFlag, formatFlagResult } from './review-flag-check.mjs'
import { checkEndpoint, RETRY_WAITS } from './review-endpoint-check.mjs'

test('candidatePaths: / first, then landing, then surfaces, then the login page, de-duplicated', () => {
  assert.deepEqual(candidatePaths({}), ['/', '/auth/login'])
  assert.deepEqual(candidatePaths(undefined), ['/', '/auth/login'])
  assert.deepEqual(
    candidatePaths({ reviewLogin: { landing: '/a' }, reviewSurfaces: [{ path: '/a' }, { path: '/b' }, {}, { path: 'x' }] }),
    ['/', '/a', '/b', '/auth/login'],
  )
  // a landing that IS the login page isn't tried twice
  assert.deepEqual(candidatePaths({ reviewLogin: { landing: '/auth/login' } }), ['/', '/auth/login'])
})

test('snippet strips newlines and caps at 200', () => {
  assert.equal(snippet('a\nb\r\nc'), 'a b c')
  assert.equal(snippet('x'.repeat(500)).length, 200)
  assert.equal(snippet(undefined), '')
})

const page = (status, body, url) => ({ status, url, text: async () => body })

test('passes on a later page when / lacks the flag', async () => {
  const f = async url => url.endsWith('/') ? page(404, 'nope', url) : page(200, '{"croutonReview":true}', url)
  const r = await checkFlag('https://x.dev', ['/', '/app'], { fetchImpl: f, sleep: async () => {} })
  assert.equal(r.ok, true)
  assert.equal(r.url, 'https://x.dev/app')
})

test('fails with one attempt per URL, including thrown fetches', async () => {
  const f = async (url) => {
    if (url.endsWith('/b')) throw new Error('boom')
    return page(302, 'login\npage', 'https://x.dev/login')
  }
  const r = await checkFlag('https://x.dev/', ['/', '/b'], { fetchImpl: f, sleep: async () => {} })
  assert.equal(r.ok, false)
  assert.equal(r.attempts.length, 2)
  assert.deepEqual(r.attempts[0], { url: 'https://x.dev/', status: 302, finalUrl: 'https://x.dev/login', body: 'login page' })
  assert.match(r.attempts[1].body, /boom/)
})

// #4624 — the page check retries a round where every page answers 404 / nothing.

/**
 * A fetch stub answering per round: `rounds[r][path]` is a page, or 'throw'. A call is assigned
 * to the round that has not yet answered that path. Records every fetched URL.
 */
function roundStub(rounds) {
  const calls = []
  const seen = {}
  const fetchImpl = async (url) => {
    calls.push(url)
    const path = new URL(url).pathname
    const r = seen[path] = (seen[path] ?? -1) + 1
    const a = (rounds[r] ?? rounds.at(-1))[path]
    if (a === 'throw') throw new Error('fetch failed')
    return a
  }
  return { fetchImpl, calls }
}
function sleeper() {
  const waits = []
  return { sleep: async (ms) => { waits.push(ms) }, waits }
}
const B = 'https://x.dev'
const FLAG = '{"croutonReview":true}'
const nf = path => page(404, '<!DOCTYPE html> not found', B + path)

// covers: T1
test('F1 — all 404 in round 1, flag on / in round 2 passes after one 5 s wait', async () => {
  const { fetchImpl } = roundStub([
    { '/': nf('/'), '/auth/login': nf('/auth/login') },
    { '/': page(200, FLAG, B + '/'), '/auth/login': nf('/auth/login') },
  ])
  const { sleep, waits } = sleeper()
  const r = await checkFlag(B, ['/', '/auth/login'], { fetchImpl, sleep })
  assert.equal(r.ok, true)
  assert.equal(r.rounds, 2)
  assert.deepEqual(waits, [5000])
  const out = formatFlagResult(r)
  assert.equal(out.length, 1)
  assert.ok(out[0].endsWith(' after 2 rounds'), out[0])
  assert.match(out[0], /^✓ review flag present in the served HTML \(https:\/\/x\.dev\/\)/)
})

// covers: T2
test('F2 — every page 404 on all five rounds fails with per-URL errors and the round statuses', async () => {
  const { fetchImpl, calls } = roundStub([{ '/': nf('/'), '/auth/login': nf('/auth/login') }])
  const { sleep, waits } = sleeper()
  const r = await checkFlag(B, ['/', '/auth/login'], { fetchImpl, sleep })
  assert.equal(r.ok, false)
  assert.equal(calls.length, 10)
  assert.deepEqual(waits, [5000, 10000, 15000, 20000])
  assert.equal(r.statuses.length, 5)
  assert.equal(r.rounds, 5)
  assert.equal(r.attempts.length, 2)
  const out = formatFlagResult(r)
  assert.equal(out.length, 3)
  assert.match(out[0], /^::error::https:\/\/x\.dev\/ → HTTP 404, final https:\/\/x\.dev\/, body: /)
  assert.match(out[1], /^::error::https:\/\/x\.dev\/auth\/login → HTTP 404, final https:\/\/x\.dev\/auth\/login, body: /)
  assert.equal(out[2], '::error::rounds: 404 404 | 404 404 | 404 404 | 404 404 | 404 404')
})

// covers: T3
test('F3 — a 200 page without the flag is a real answer: fail at once, no wait', async () => {
  const { fetchImpl, calls } = roundStub([{ '/': page(200, '<html>no flag</html>', B + '/'), '/auth/login': nf('/auth/login') }])
  const { sleep, waits } = sleeper()
  const r = await checkFlag(B, ['/', '/auth/login'], { fetchImpl, sleep })
  assert.equal(r.ok, false)
  assert.equal(r.rounds, 1)
  assert.deepEqual(waits, [])
  assert.equal(calls.length, 2)
})

// covers: T4
test('F4 — / 404 but /auth/login carries the flag passes in round 1', async () => {
  const { fetchImpl } = roundStub([{ '/': nf('/'), '/auth/login': page(200, FLAG, B + '/auth/login') }])
  const { sleep, waits } = sleeper()
  const r = await checkFlag(B, ['/', '/auth/login'], { fetchImpl, sleep })
  assert.equal(r.ok, true)
  assert.equal(r.rounds, 1)
  assert.deepEqual(waits, [])
  assert.equal(r.url, B + '/auth/login')
  assert.equal(formatFlagResult(r)[0], `✓ review flag present in the served HTML (${B}/auth/login)`)
})

// covers: T5
test('F5 — thrown fetches count as no answer (0) and the round is retried', async () => {
  const { fetchImpl } = roundStub([
    { '/': 'throw', '/auth/login': 'throw' },
    { '/': page(200, FLAG, B + '/'), '/auth/login': nf('/auth/login') },
  ])
  const { sleep, waits } = sleeper()
  const r = await checkFlag(B, ['/', '/auth/login'], { fetchImpl, sleep })
  assert.equal(r.ok, true)
  assert.equal(r.rounds, 2)
  assert.deepEqual(r.statuses[0], [0, 0])
  assert.deepEqual(waits, [5000])
})

// covers: T6
test('F6 — a followed redirect to the login page without the flag fails at once', async () => {
  const { fetchImpl } = roundStub([{ '/': page(200, '<html>login</html>', B + '/auth/login') }])
  const { sleep, waits } = sleeper()
  const r = await checkFlag(B, ['/'], { fetchImpl, sleep })
  assert.equal(r.ok, false)
  assert.equal(r.rounds, 1)
  assert.deepEqual(waits, [])
  assert.equal(r.attempts[0].finalUrl, B + '/auth/login')
})

// covers: T7
test('F7 — the page check and the endpoint check wait the same shared RETRY_WAITS', async () => {
  const { fetchImpl } = roundStub([{ '/': nf('/') }])
  const flagSleep = sleeper()
  await checkFlag(B, ['/'], { fetchImpl, sleep: flagSleep.sleep })
  const endSleep = sleeper()
  await checkEndpoint(B, { fetchImpl: async () => ({ status: 404 }), sleep: endSleep.sleep })
  assert.deepEqual(flagSleep.waits, RETRY_WAITS)
  assert.deepEqual(endSleep.waits, RETRY_WAITS)
  assert.deepEqual(RETRY_WAITS, [5000, 10000, 15000, 20000])
})
