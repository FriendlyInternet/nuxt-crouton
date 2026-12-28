// github-fetch (#4695): waitingFetch waits out GitHub's rate limit like the gh stand-in (#4639).
// Fake fetch / sleep / clock — no network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { waitingFetch, countersFrom, reasonFrom } from './lib/github-fetch.mjs'
import { fingerprint } from './lib/gh-wait.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const NOW = 1796077000 * 1000 // a fixed clock, in ms

// A harness: scripted responses, recorded calls/sleeps/notes, a clock that advances on sleep.
function harness(responses, { env = {} } = {}) {
  let t = NOW
  const calls = []
  const sleeps = []
  const err = []
  const summary = []
  const queue = [...responses]
  const deps = {
    fetchImpl: async (url, init) => {
      calls.push({ url, init, at: t })
      const next = queue.shift()
      if (!next) throw new Error('unexpected extra call')
      return typeof next === 'function' ? next() : next
    },
    sleep: async (ms) => { sleeps.push(ms); t += ms },
    now: () => t,
    env,
    writeErr: (s) => err.push(s),
    appendSummary: (s) => summary.push(s),
  }
  return { deps, calls, sleeps, err, summary }
}

const json = (body, status, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

// covers: T1
test('F1: a 200 is returned after one call, same object, no sleep', async () => {
  const ok = json({ ok: true }, 200)
  const h = harness([ok])
  const res = await waitingFetch('https://api.github.com/x', { headers: { a: '1' } }, h.deps)
  assert.equal(res, ok)
  assert.equal(h.calls.length, 1)
  assert.deepEqual(h.sleeps, [])
  assert.deepEqual(h.err, [])
})

// covers: T2
test('F2: a 404 and a non-limit 403 are returned unchanged after one call each', async () => {
  const notFound = json({ message: 'Not Found' }, 404)
  const h1 = harness([notFound])
  assert.equal(await waitingFetch('https://api.github.com/x', {}, h1.deps), notFound)
  assert.equal(h1.calls.length, 1)
  assert.deepEqual(h1.sleeps, [])

  const forbidden = json({ message: 'Resource not accessible by integration' }, 403)
  const h2 = harness([forbidden])
  const res = await waitingFetch('https://api.github.com/x', {}, h2.deps)
  assert.equal(res, forbidden)
  assert.equal(h2.calls.length, 1)
  assert.deepEqual(h2.sleeps, [])
  assert.deepEqual(h2.err, [])
  assert.equal((await res.json()).message, 'Resource not accessible by integration')
})

// covers: T3
test('F3: an hourly-limit 403 waits until reset (+5 s) and retries the same request once', async () => {
  const reset = NOW / 1000 + 300
  const refused = json({ message: 'API rate limit exceeded for installation ID 1' }, 403, {
    'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset), 'x-ratelimit-resource': 'core',
    'x-ratelimit-limit': '5000', 'x-ratelimit-used': '5000',
  })
  const ok = json({ done: true }, 200)
  const h = harness([refused, ok])
  const init = { method: 'PATCH', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ body: 'x' }) }
  const res = await waitingFetch('https://api.github.com/repos/o/r/issues/comments/1', init, h.deps)
  assert.equal(res, ok)
  assert.equal(h.sleeps.length, 1)
  assert.ok(h.sleeps[0] >= 300000 && h.sleeps[0] <= 305000, `slept ${h.sleeps[0]}`)
  assert.equal(h.calls.length, 2)
  assert.ok(h.calls[1].at >= NOW + 300000, 'second call only after the sleep')
  assert.equal(h.calls[1].url, h.calls[0].url)
  assert.equal(h.calls[1].init.method, 'PATCH')
  assert.deepEqual(h.calls[1].init.headers, init.headers)
  assert.equal(h.calls[1].init.body, init.body)
})

// covers: T4
test('F4: a secondary limit waits retry-after seconds, not until reset', async () => {
  const far = String(NOW / 1000 + 900)
  const sec = json({ message: 'You have exceeded a secondary rate limit' }, 403, {
    'retry-after': '30', 'x-ratelimit-remaining': '40', 'x-ratelimit-reset': far,
  })
  const h1 = harness([sec, json({}, 200)])
  await waitingFetch('https://api.github.com/x', {}, h1.deps)
  assert.deepEqual(h1.sleeps, [30000])

  const tooMany = new Response('', { status: 429, headers: { 'retry-after': '30', 'x-ratelimit-remaining': '12', 'x-ratelimit-reset': far } })
  const h2 = harness([tooMany, json({}, 200)])
  await waitingFetch('https://api.github.com/x', {}, h2.deps)
  assert.deepEqual(h2.sleeps, [30000])
  assert.match(h2.err.join(''), /::warning::GitHub secondary limit — waiting 30 s/)
})

// covers: T5
test('F5: a reset past the budget gives up at once with an ::error:: line and returns the 403', async () => {
  const reset = NOW / 1000 + 3600
  const refused = json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) })
  const h = harness([refused], { env: { GH_WAIT_MAX_MIN: '20' } })
  const res = await waitingFetch('https://api.github.com/x', {}, h.deps)
  assert.equal(res, refused)
  assert.equal(res.status, 403)
  assert.deepEqual(h.sleeps, [])
  assert.equal(h.calls.length, 1)
  const hhmm = new Date(reset * 1000).toISOString().slice(11, 16)
  assert.deepEqual(h.err, [`::error::GitHub limit until ${hhmm} UTC — longer than this job can wait\n`])
})

// covers: T6
test('F6: a 403 without a remaining header but saying "API rate limit exceeded" is a refusal; body stays readable', async () => {
  const refused = json({ message: 'API rate limit exceeded for user ID 7.' }, 403)
  assert.equal(countersFrom(refused).remaining, null)
  assert.match(await reasonFrom(refused), /API rate limit exceeded.*\(HTTP 403\)/)
  const h = harness([refused, json({}, 200)])
  await waitingFetch('https://api.github.com/x', {}, h.deps)
  assert.equal(h.calls.length, 2)
  assert.equal(h.sleeps.length, 1)

  // past the budget the refused response comes back and the caller can still read its body
  const again = json({ message: 'API rate limit exceeded for user ID 7.' }, 403)
  const h2 = harness([again], { env: { GH_WAIT_MAX_MIN: '0' } })
  const res = await waitingFetch('https://api.github.com/x', {}, h2.deps)
  assert.equal(res, again)
  assert.equal((await res.json()).message, 'API rate limit exceeded for user ID 7.')
})

// covers: T7
test('F7: the waiting line goes to stderr and the step summary, never stdout', async () => {
  const reset = 1796077468
  const refused = json({ message: 'API rate limit exceeded' }, 403, {
    'x-ratelimit-resource': 'core', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0',
    'x-ratelimit-used': '5000', 'x-ratelimit-reset': String(reset),
  })
  const h = harness([refused, json({}, 200)])
  const origLog = console.log
  const origWrite = process.stdout.write
  const stdout = []
  console.log = (...a) => stdout.push(a.join(' '))
  process.stdout.write = (s) => { stdout.push(String(s)); return true }
  try {
    await waitingFetch('https://api.github.com/x', {}, h.deps)
  } finally {
    console.log = origLog
    process.stdout.write = origWrite
  }
  const line = '::warning::GitHub limit (core, 5000/h, 0 left, 5000 used) — waiting until 22:24 UTC\n'
  assert.deepEqual(h.err, [line])
  assert.deepEqual(h.summary, [line])
  assert.deepEqual(stdout, [])
})

// covers: T8
test('F8: none of the six scripts calls bare fetch( on a GitHub API URL', () => {
  const files = [
    'publish-review-captures.mjs', 'preview-sweep.mjs', 'resume-answer-payload.mjs',
    'eval-ledger/record-run.mjs', 'fetch-artifacts.mjs', 'lib/reply-receipt.mjs',
  ]
  const allowed = [
    /await fetch\(url\)/, // publish-review-captures: raw image URL check
    /fetch\(f\.download_url\)/, // record-run: raw file download
    /await fetch\(url, \{ method, headers, body:/, // preview-sweep: Cloudflare API (not GitHub) write call
  ]
  for (const f of files) {
    const src = readFileSync(join(here, f), 'utf8')
    assert.match(src, /waitingFetch/, `${f} does not use waitingFetch`)
    const bare = src.split('\n')
      .map((l, i) => ({ l, n: i + 1 }))
      .filter(({ l }) => /(^|[^\w.])fetch\(/.test(l) && !/^\s*(\/\/|\*)/.test(l))
      .filter(({ l }) => !allowed.some((re) => re.test(l)))
    assert.deepEqual(bare.map(({ n, l }) => `${f}:${n}: ${l.trim()}`), [])
  }
})

// #4776: every try counts itself in $RUNNER_TEMP/gh-wait/calls.log.
function countDir() {
  const tmp = mkdtempSync(join(tmpdir(), 'ghf-count-'))
  mkdirSync(join(tmp, 'gh-wait'))
  const file = join(tmp, 'gh-wait/calls.log')
  return { tmp, raw: () => (existsSync(file) ? readFileSync(file, 'utf8') : ''), log: () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) }
}

// covers: C5
test('C5: one line per try — counter from x-ratelimit-resource, refused try flagged, token read from either header case', async () => {
  const d = countDir()
  const res = (resource) => () => json({}, 200, resource ? { 'x-ratelimit-resource': resource } : {})
  const h = harness([res('core'), res('graphql'), res('search'), res('integration_manifest'), res(null)], { env: { RUNNER_TEMP: d.tmp } })
  for (let i = 0; i < 5; i++) await waitingFetch('https://api.github.com/x', { headers: { Authorization: 'Bearer secretTok' } }, h.deps)
  assert.deepEqual(d.log().map((l) => l.c), ['core', 'graphql', 'search', 'other', 'other'])
  assert.ok(d.log().every((l) => l.t === fingerprint('secretTok') && l.r === 0 && l.n === 1 && l.p === 0))
  assert.ok(!d.raw().includes('secretTok'))

  const d2 = countDir()
  const refused = json({ message: 'API rate limit exceeded for installation ID 1' }, 403, {
    'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 60), 'x-ratelimit-resource': 'core',
  })
  const h2 = harness([refused, json({ ok: 1 }, 200, { 'x-ratelimit-resource': 'core' })], { env: { RUNNER_TEMP: d2.tmp } })
  const r = await waitingFetch('https://api.github.com/x', { headers: { authorization: 'token lowerTok' } }, h2.deps)
  assert.equal(r.status, 200)
  const fp = fingerprint('lowerTok')
  assert.deepEqual(d2.log(), [
    { c: 'core', t: fp, n: 1, p: 0, r: 1 },
    { x: 1, cmd: 'GET /x', why: 'rate limit exceeded', k: 'hourly', res: 'core', probes: { core: { status: 403, left: 0, limit: null, reset: NOW / 1000 + 60 } }, d: 'wait', s: 65 },
    { c: 'core', t: fp, n: 1, p: 0, r: 0 },
  ])

  // a non-limit 403 is not a refusal; a Headers object works too; no folder → nothing written
  const d3 = countDir()
  const h3 = harness([json({ message: 'Resource not accessible by integration' }, 403)], { env: { RUNNER_TEMP: d3.tmp } })
  await waitingFetch('https://api.github.com/x', { headers: new Headers({ Authorization: 'Bearer hdrTok' }) }, h3.deps)
  assert.deepEqual(d3.log(), [{ c: 'other', t: fingerprint('hdrTok'), n: 1, p: 0, r: 0 }])
  const bare = mkdtempSync(join(tmpdir(), 'ghf-nofolder-'))
  const h4 = harness([json({}, 200)], { env: { RUNNER_TEMP: bare } })
  await waitingFetch('https://api.github.com/x', {}, h4.deps)
  assert.equal(existsSync(join(bare, 'gh-wait')), false)
})

// covers: R5 (fetch half) — #4966
test('R5: a limit 403 through waitingFetch → one refusal line, counter from the headers, cmd without digits or query, GitHub wording', async () => {
  const d = countDir()
  const refused = json({ message: 'API rate limit exceeded for installation ID 1' }, 403, {
    'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 120), 'x-ratelimit-resource': 'core',
  })
  const h = harness([refused, json({ ok: 1 }, 200)], { env: { RUNNER_TEMP: d.tmp } })
  const r = await waitingFetch('https://api.github.com/repos/o/r/issues/123?per_page=5', {}, h.deps)
  assert.equal(r.status, 200)
  const x = d.log().filter((l) => l.x)
  assert.deepEqual(x, [{
    x: 1, cmd: 'GET /repos/o/r/issues/N', why: 'rate limit exceeded', k: 'hourly', res: 'core',
    probes: { core: { status: 403, left: 0, limit: 5000, reset: NOW / 1000 + 120 } }, d: 'wait', s: 125,
  }])
})

// covers: R6 (fetch half) — #4966
test('R6: a non-limit 403 through waitingFetch leaves no refusal line', async () => {
  const d = countDir()
  const h = harness([json({ message: 'Resource not accessible by integration' }, 403)], { env: { RUNNER_TEMP: d.tmp } })
  const r = await waitingFetch('https://api.github.com/repos/o/r', { method: 'POST' }, h.deps)
  assert.equal(r.status, 403)
  assert.equal(d.log().length, 1)
  assert.deepEqual(d.log().filter((l) => l.x), [])
})
