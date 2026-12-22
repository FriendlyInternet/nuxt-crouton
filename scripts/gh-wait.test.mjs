// gh-wait (#4639): the `gh` stand-in that waits out GitHub's rate limit. W1–W14 from the ticket.
// Fake exec/sleep/clock for the decisions; the real stand-in as a child process (against a local
// fake gh, no network) for W8, W10b, W11, W13 and a real retry; the real action script for W12.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, chmodSync, existsSync, mkdirSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isLimitRefusal, parseLimitHeaders, pickCounter, decideWait, limitLine, runGhWait, readStdinIfNeeded,
  waitOnLimit, giveUpLine, counterFromHeaders,
  fingerprint, recordCall, ghArgsCounter, callsArtifactName, saveCalls,
  recordRefusal, probeView, limitWording, cmdFromArgs, cmdFromRequest,
  isReadOnlyGh, SERVER_WAITS, serverErrorLine,
} from './lib/gh-wait.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const STANDIN = join(ROOT, 'scripts/gh-wait/gh')
const NOW0 = 1796070000 * 1000

// The real 30 Nov refusal (run 46524129939, 22:09:54), verbatim.
const REAL_REFUSAL = 'gh: API rate limit exceeded for installation ID 141712327. If you reach out to GitHub Support for help, please include the request ID A0D9:F247E:43511A:D5B794:6B0DF431 and timestamp 2026-11-30 22:09:54 UTC. For more on scraping GitHub and how it may affect your rights, please review our Terms of Service (https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) (HTTP 403)'
const REST_REFUSAL = 'gh: API rate limit exceeded for installation ID 1. If you reach out to GitHub Support for help … (HTTP 403)\n'
const GRAPHQL_REFUSAL = 'GraphQL: API rate limit already exceeded for installation ID 1.\n'
const SECONDARY = 'gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)\n'

// A real `gh api -i` header block from a 404 (gh 2.105.0), incl. the Access-Control-Expose-Headers trap.
const REAL_404_HEADERS = `HTTP/2.0 404 Not Found
Access-Control-Allow-Origin: *
Access-Control-Expose-Headers: ETag, Link, Location, Retry-After, X-GitHub-OTP, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset, X-OAuth-Scopes, X-Accepted-OAuth-Scopes, X-Poll-Interval, X-GitHub-Media-Type, X-GitHub-SSO, X-GitHub-Request-Id, Deprecation, Sunset, Warning
Content-Security-Policy: default-src 'none'
Content-Type: application/json; charset=utf-8
Date: Mon, 30 Nov 2026 23:48:19 GMT
Server: github.com
X-Github-Request-Id: 54A2:388E47:135431D:3CC0E47:6B0E0B43
X-Ratelimit-Limit: 5000
X-Ratelimit-Remaining: 4775
X-Ratelimit-Reset: 1796084699
X-Ratelimit-Resource: core
X-Ratelimit-Used: 225
X-Xss-Protection: 0

{"message":"Not Found","documentation_url":"https://docs.github.com/rest/issues/issues#get-an-issue","status":"404"}`

function hdr({ status = 200, limit = 5000, remaining = 4000, used, reset, resource = 'core', retryAfter } = {}) {
  const text = status === 200 ? 'OK' : status === 403 ? 'Forbidden' : 'Too Many Requests'
  return [
    `HTTP/2.0 ${status} ${text}`,
    'Access-Control-Expose-Headers: ETag, Link, Location, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset',
    retryAfter != null ? `Retry-After: ${retryAfter}` : null,
    `X-Ratelimit-Limit: ${limit}`,
    `X-Ratelimit-Remaining: ${remaining}`,
    `X-Ratelimit-Reset: ${reset ?? Math.floor(NOW0 / 1000) + 3000}`,
    `X-Ratelimit-Resource: ${resource}`,
    `X-Ratelimit-Used: ${used ?? limit - remaining}`,
    '', '{}',
  ].filter((l) => l != null).join('\n')
}

const isRestProbe = (a) => a[0] === 'api' && a[1] === '-i' && String(a[2]).startsWith('repos/')
const isGqlProbe = (a) => a[0] === 'api' && a[1] === '-i' && a[2] === 'graphql'

// Harness: `main(n)` answers the n-th real call; `rest(n)`/`gql(n)` the probes.
function harness({ main, rest = () => ({ code: 0, stdout: hdr(), stderr: '' }), gql = () => ({ code: 0, stdout: hdr({ resource: 'graphql' }), stderr: '' }), env = {}, stdinBytes = null, args = ['api', 'repos/o/r'], report }) {
  let clock = NOW0
  const calls = []; const sleeps = []; const out = []; const err = []; const summary = []
  let nMain = 0; let nRest = 0; let nGql = 0
  const exec = async (cmd, a, stdin) => {
    calls.push({ cmd, args: a, stdin })
    if (isRestProbe(a)) return rest(nRest++)
    if (isGqlProbe(a)) return gql(nGql++)
    return main(nMain++)
  }
  const run = () => runGhWait({
    args, stdinBytes,
    env: { GH_WAIT_REAL: '/usr/bin/gh-real', GH_WAIT_MAX_MIN: '20', GITHUB_REPOSITORY: 'o/r', ...env },
    exec,
    sleep: async (ms) => { sleeps.push(ms); clock += ms },
    now: () => clock,
    writeOut: (d) => out.push(String(d ?? '')),
    writeErr: (d) => err.push(String(d ?? '')),
    appendSummary: (l) => summary.push(l),
    ...(report ? { report } : {}),
  })
  return { run, calls, sleeps, out: () => out.join(''), err: () => err.join(''), summary, mainCalls: () => calls.filter((c) => !isRestProbe(c.args) && !isGqlProbe(c.args)) }
}

const refusedOnce = (okStdout = '{"ok":2}') => (n) => (n === 0
  ? { code: 1, stdout: '{"message":"API rate limit exceeded for installation ID 1."}', stderr: REST_REFUSAL }
  : { code: 0, stdout: okStdout, stderr: '' })

test('W1 success on the first try → one call, stdout written, exit 0, no sleep', async () => {
  const h = harness({ main: () => ({ code: 0, stdout: 'hello\n', stderr: '' }) })
  assert.equal(await h.run(), 0)
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].cmd, '/usr/bin/gh-real')
  assert.equal(h.out(), 'hello\n')
  assert.deepEqual(h.sleeps, [])
})

test('W2 a 404 passes through unchanged after one call, no probe, no sleep', async () => {
  const h = harness({ main: () => ({ code: 1, stdout: '{"message":"Not Found","status":"404"}', stderr: 'gh: Not Found (HTTP 404)\n' }) })
  assert.equal(await h.run(), 1)
  assert.equal(h.calls.length, 1)
  assert.equal(h.out(), '{"message":"Not Found","status":"404"}')
  assert.equal(h.err(), 'gh: Not Found (HTTP 404)\n')
  assert.deepEqual(h.sleeps, [])
})

test('W3 refused REST call waits for the reset once, retries, caller sees only the second try', async () => {
  const reset = Math.floor(NOW0 / 1000) + 300
  const h = harness({
    main: refusedOnce(),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset, resource: 'core' }), stderr: REST_REFUSAL }),
  })
  assert.equal(await h.run(), 0)
  assert.equal(h.sleeps.length, 1)
  assert.ok(h.sleeps[0] >= 300000 && h.sleeps[0] <= 305000, `slept ${h.sleeps[0]}`)
  assert.equal(h.mainCalls().length, 2)
  assert.equal(h.out(), '{"ok":2}')
  assert.doesNotMatch(h.out(), /rate limit/)
  assert.match(h.err(), /::warning::GitHub limit \(core, 5000\/h, 0 left, 5000 used\) — waiting until \d\d:\d\d UTC/)
})

test('W4 GraphQL counter refuses → waits for the GraphQL reset, not the REST one', async () => {
  const base = Math.floor(NOW0 / 1000)
  const h = harness({
    main: (n) => (n === 0 ? { code: 1, stdout: '', stderr: GRAPHQL_REFUSAL } : { code: 0, stdout: 'ok', stderr: '' }),
    rest: () => ({ code: 0, stdout: hdr({ remaining: 4600, reset: base + 3000 }), stderr: '' }),
    gql: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset: base + 120, resource: 'graphql' }), stderr: GRAPHQL_REFUSAL }),
  })
  assert.equal(await h.run(), 0)
  assert.equal(h.sleeps.length, 1)
  assert.ok(h.sleeps[0] >= 120000 && h.sleeps[0] <= 125000, `slept ${h.sleeps[0]}`)
  assert.match(h.err(), /GitHub limit \(graphql,/)
})

test('W5 reset beyond the budget → no sleep, ::error:: with the reset time, gh exit code, refused stdout not written', async () => {
  const reset = Math.floor(NOW0 / 1000) + 3600
  const h = harness({
    main: () => ({ code: 4, stdout: '{"message":"API rate limit exceeded"}', stderr: REST_REFUSAL }),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset }), stderr: REST_REFUSAL }),
  })
  assert.equal(await h.run(), 4)
  assert.deepEqual(h.sleeps, [])
  const at = new Date(reset * 1000).toISOString().slice(11, 16)
  assert.match(h.err(), new RegExp(`::error::GitHub limit until ${at} UTC — longer than this job can wait`))
  assert.match(h.err(), /API rate limit exceeded for installation ID 1/) // last try's stderr is written
  assert.equal(h.out(), '')
})

test('W6 secondary limit: Retry-After 30 → 30 s; without it 60 s then 120 s', async () => {
  const a = harness({
    main: (n) => (n === 0 ? { code: 1, stdout: '', stderr: SECONDARY } : { code: 0, stdout: 'ok', stderr: '' }),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 4000, retryAfter: 30 }), stderr: SECONDARY }),
  })
  assert.equal(await a.run(), 0)
  assert.deepEqual(a.sleeps, [30000])
  assert.match(a.err(), /secondary limit — waiting 30 s/)

  const b = harness({ main: (n) => (n < 2 ? { code: 1, stdout: '', stderr: SECONDARY } : { code: 0, stdout: 'ok', stderr: '' }) })
  assert.equal(await b.run(), 0)
  assert.deepEqual(b.sleeps, [60000, 120000])
})

test('W7 parseLimitHeaders reads a real gh api -i 404 block (whole lines only); limitLine wording', () => {
  assert.deepEqual(parseLimitHeaders(REAL_404_HEADERS), {
    status: 404, limit: 5000, remaining: 4775, used: 225, reset: 1796084699, resource: 'core', retryAfter: null,
  })
  // the Access-Control-Expose-Headers line alone must not read as any header
  const trap = parseLimitHeaders('HTTP/2.0 200 OK\nAccess-Control-Expose-Headers: Retry-After, X-RateLimit-Reset, X-RateLimit-Remaining\n')
  assert.equal(trap.retryAfter, null); assert.equal(trap.reset, null); assert.equal(trap.remaining, null)
  const c = { resource: 'core', limit: 5000, remaining: 0, used: 5000, reset: 1796077468 }
  assert.equal(limitLine(c, 1796077468 * 1000 + 5000), 'GitHub limit (core, 5000/h, 0 left, 5000 used) — waiting until 22:24 UTC')
})

test('pickCounter: refused probe first, else Remaining 0, else null', () => {
  const ok = { status: 200, remaining: 4000, reset: 10 }
  assert.equal(pickCounter(ok, { status: 200, remaining: 5, reset: 20 }), null)
  assert.equal(pickCounter(ok, { status: 403, remaining: 0, reset: 20, resource: 'graphql' }).resource, 'graphql')
  assert.equal(pickCounter({ status: 200, remaining: 0, reset: 30, resource: 'core' }, null).resource, 'core')
  assert.equal(pickCounter(null, null), null)
  assert.deepEqual(decideWait({ stderr: 'gh: Not Found (HTTP 404)', counter: null, now: 0, budgetEnd: 1e9 }), { kind: 'pass' })
  assert.deepEqual(decideWait({ stderr: REST_REFUSAL, counter: null, now: 0, budgetEnd: 1e9 }), { kind: 'wait', untilMs: 60000 })
})

// ── real process ────────────────────────────────────────────────────────────────────────────
function fakeGh(body) {
  const dir = mkdtempSync(join(tmpdir(), 'gh-wait-'))
  const p = join(dir, 'fake-gh')
  writeFileSync(p, `#!/usr/bin/env node\n${body}\n`)
  chmodSync(p, 0o755)
  return { dir, path: p }
}

function runStandin(args, { env = {}, stdin = null, keepStdinOpen = false, ignoreStderr = false, timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env, ...env }
    if (env.GH_WAIT_REAL === undefined) delete e.GH_WAIT_REAL
    // #5178: a job's own RUNNER_TEMP/step summary never receive a test's fake calls or warnings
    if (env.RUNNER_TEMP === undefined) delete e.RUNNER_TEMP
    if (env.GITHUB_STEP_SUMMARY === undefined) delete e.GITHUB_STEP_SUMMARY
    delete e.GH_WAIT_REPORT_FILE // #4920: a test never reports a wait to the status app
    const child = spawn(process.execPath, [STANDIN, ...args], { env: e, stdio: ['pipe', 'pipe', ignoreStderr ? 'ignore' : 'pipe'] })
    const out = []; const err = []
    child.stdout.on('data', (c) => out.push(c))
    child.stderr?.on('data', (c) => err.push(c))
    const t = setTimeout(() => { child.kill(); reject(new Error('stand-in timed out')) }, timeoutMs)
    child.on('close', (code) => { clearTimeout(t); resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString() }) })
    if (stdin != null) child.stdin.end(stdin)
    else if (!keepStdinOpen) child.stdin.end()
  })
}

test('W8 the real stand-in runs $GH_WAIT_REAL by path; exits 2 without it', async () => {
  const f = fakeGh(`require('fs').writeFileSync(require('path').join(__dirname, 'seen.json'), JSON.stringify({ self: process.argv[1], args: process.argv.slice(2) })); process.stdout.write('done')`)
  const r = await runStandin(['issue', 'view', '7'], { env: { GH_WAIT_REAL: f.path } })
  assert.equal(r.code, 0)
  assert.equal(r.stdout.toString(), 'done')
  const seen = JSON.parse(readFileSync(join(f.dir, 'seen.json'), 'utf8'))
  assert.equal(seen.self, f.path)
  assert.deepEqual(seen.args, ['issue', 'view', '7'])

  const none = await runStandin(['issue', 'view', '7'], { env: { GH_WAIT_REAL: undefined } })
  assert.equal(none.code, 2)
  assert.match(none.stderr, /gh-wait: GH_WAIT_REAL not set/)
})

test('W10 the retry gets the same stdin bytes when - / @- is present; stdin is not read otherwise', async () => {
  let n = 0
  const h = harness({
    args: ['api', '-X', 'PATCH', 'repos/o/r/issues/1', '--input', '-'],
    stdinBytes: Buffer.from('{"body":"x"}'),
    main: () => (n++ === 0 ? { code: 1, stdout: '', stderr: REST_REFUSAL } : { code: 0, stdout: 'ok', stderr: '' }),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset: Math.floor(NOW0 / 1000) + 60 }), stderr: REST_REFUSAL }),
  })
  assert.equal(await h.run(), 0)
  const tries = h.mainCalls()
  assert.equal(tries.length, 2)
  for (const t of tries) assert.equal(String(t.stdin), '{"body":"x"}')

  // readStdinIfNeeded never touches a reader that never ends when no argument asks for stdin
  let read = false
  const never = () => { read = true; return new Promise(() => {}) }
  assert.equal(await readStdinIfNeeded(['api', 'repos/o/r'], never), null)
  assert.equal(read, false)
  assert.equal(await readStdinIfNeeded(['api', '-F', 'body=@-'], async () => Buffer.from('y')).then(String), 'y')

  // real process: open stdin + no `-` does not block; `--input -` passes the bytes to the real gh
  const f = fakeGh(`const c=[];process.stdin.on('data',d=>c.push(d));process.stdin.on('end',()=>process.stdout.write('got:'+Buffer.concat(c)))`)
  const open = await runStandin(['api', 'repos/o/r'], { env: { GH_WAIT_REAL: f.path }, keepStdinOpen: true })
  assert.equal(open.code, 0)
  assert.equal(open.stdout.toString(), 'got:')
  const piped = await runStandin(['api', '--input', '-'], { env: { GH_WAIT_REAL: f.path }, stdin: '{"body":"x"}' })
  assert.equal(piped.stdout.toString(), 'got:{"body":"x"}')
})

// fake gh: first real call refused; probes refused with a reset already past → the wait is ~0.
// Shared by W11 and L1/L2 so the two don't drift.
const refusingOnceGh = () => fakeGh(`
const fs = require('fs'), path = require('path'); const a = process.argv.slice(2)
const reset = Math.floor(Date.now() / 1000) - 30
if (a[1] === '-i') { process.stdout.write('HTTP/2.0 403 Forbidden\\nX-Ratelimit-Limit: 5000\\nX-Ratelimit-Remaining: 0\\nX-Ratelimit-Used: 5000\\nX-Ratelimit-Reset: ' + reset + '\\nX-Ratelimit-Resource: core\\n\\n{}'); process.exit(1) }
const n = path.join(__dirname, 'n'); const k = fs.existsSync(n) ? Number(fs.readFileSync(n, 'utf8')) : 0; fs.writeFileSync(n, String(k + 1))
if (k === 0) { process.stdout.write('{"message":"API rate limit exceeded"}'); process.stderr.write(${JSON.stringify(REAL_REFUSAL)} + '\\n'); process.exit(1) }
process.stdout.write('second')`)

// Sets process.env keys for the length of fn, then restores them (delete when unset before).
async function withProcessEnv(vars, fn) {
  const before = {}
  for (const k of Object.keys(vars)) { before[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined; process.env[k] = vars[k] }
  try { return await fn() } finally {
    for (const k of Object.keys(vars)) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k] }
  }
}

// covers: T1
test('L1 a job\'s RUNNER_TEMP and GITHUB_STEP_SUMMARY are not inherited by the stand-in', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gh-wait-job-'))
  mkdirSync(join(tmp, 'gh-wait'))
  const summary = join(tmp, 'job-summary.md')
  writeFileSync(summary, '')
  const f = refusingOnceGh()
  await withProcessEnv({ RUNNER_TEMP: tmp, GITHUB_STEP_SUMMARY: summary }, async () => {
    const r = await runStandin(['issue', 'view', '1'], { env: { GH_WAIT_REAL: f.path, GH_WAIT_MAX_MIN: '1', GITHUB_REPOSITORY: 'o/r' } })
    assert.equal(r.stdout.toString(), 'second')
  })
  assert.ok(!existsSync(join(tmp, 'gh-wait/calls.log')), 'the job\'s calls.log must not get test lines')
  assert.equal(readFileSync(summary, 'utf8'), '')
})

// covers: T1
test('L2 an explicit RUNNER_TEMP still records the refusal', async () => {
  const tmp2 = mkdtempSync(join(tmpdir(), 'gh-wait-explicit-'))
  mkdirSync(join(tmp2, 'gh-wait'))
  const f = refusingOnceGh()
  const r = await runStandin(['issue', 'view', '1'], { env: { GH_WAIT_REAL: f.path, GH_WAIT_MAX_MIN: '1', GITHUB_REPOSITORY: 'o/r', RUNNER_TEMP: tmp2 } })
  assert.equal(r.stdout.toString(), 'second')
  const log = join(tmp2, 'gh-wait/calls.log')
  assert.ok(existsSync(log))
  assert.ok(readFileSync(log, 'utf8').split('\n').filter(Boolean).some((l) => JSON.parse(l).r === 1))
})

test('W11 + real retry: warning lines go to stderr and the step summary, never stdout', async () => {
  const f = refusingOnceGh()
  const summary = join(f.dir, 'summary.md')
  writeFileSync(summary, '')
  const env = { GH_WAIT_REAL: f.path, GH_WAIT_MAX_MIN: '1', GITHUB_REPOSITORY: 'o/r', GITHUB_STEP_SUMMARY: summary }
  const r = await runStandin(['issue', 'view', '1'], { env })
  assert.equal(r.code, 0)
  assert.equal(r.stdout.toString(), 'second')
  assert.match(r.stderr, /::warning::GitHub limit \(core, 5000\/h, 0 left, 5000 used\) — waiting until/)
  assert.match(readFileSync(summary, 'utf8'), /::warning::GitHub limit \(core/)

  // the caller discarding stderr (2>/dev/null) still leaves the summary record
  writeFileSync(join(f.dir, 'n'), '0'); writeFileSync(summary, '')
  const quiet = await runStandin(['issue', 'view', '1'], { env, ignoreStderr: true })
  assert.equal(quiet.stdout.toString(), 'second')
  assert.match(readFileSync(summary, 'utf8'), /::warning::GitHub limit/)

  // the ::error:: line too, to stderr and summary, never stdout
  const h = harness({
    main: () => ({ code: 1, stdout: 'refused-json', stderr: REST_REFUSAL }),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset: Math.floor(NOW0 / 1000) + 7200 }), stderr: '' }),
  })
  await h.run()
  assert.doesNotMatch(h.out(), /::error::|::warning::|refused-json/)
  assert.match(h.err(), /::error::/)
  assert.match(h.summary.join(''), /::error::GitHub limit until/)
})

test('W12 the action copies to $RUNNER_TEMP/gh-wait and puts $RUNNER_TEMP/gh-wait/gh-wait on the PATH', () => {
  const yml = readFileSync(join(ROOT, '.github/actions/gh-wait/action.yml'), 'utf8')
  assert.match(yml, /using: composite/)
  assert.match(yml, /max-minutes:[\s\S]*?default: '20'/)
  assert.match(yml, /echo "\$RUNNER_TEMP\/gh-wait\/gh-wait" >> "\$GITHUB_PATH"/)
  assert.doesNotMatch(yml, /GITHUB_WORKSPACE[^\n]*>> "\$GITHUB_(PATH|ENV)"/)
  // run the action's own script against temp dirs
  const script = yml.split('run: |\n')[1].split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n')
  const tmp = mkdtempSync(join(tmpdir(), 'gh-wait-action-'))
  const ENV = join(tmp, 'env'); const PATHF = join(tmp, 'path')
  writeFileSync(ENV, ''); writeFileSync(PATHF, '')
  execFileSync('bash', ['-c', script], { env: { ...process.env, RUNNER_TEMP: tmp, GITHUB_WORKSPACE: ROOT, GITHUB_ENV: ENV, GITHUB_PATH: PATHF, MAX_MIN: '7' } })
  assert.equal(readFileSync(PATHF, 'utf8').trim(), join(tmp, 'gh-wait/gh-wait'))
  assert.match(readFileSync(ENV, 'utf8'), /^GH_WAIT_MAX_MIN=7$/m)
  assert.match(readFileSync(ENV, 'utf8'), /^GH_WAIT_REAL=\S*gh$/m)
  for (const p of ['gh-wait/gh', 'lib/gh-wait.mjs', 'lib/rate-limit.mjs']) assert.ok(existsSync(join(tmp, 'gh-wait', p)), p)
  // the copy works on its own (its ../lib imports resolve outside the work tree)
  const e = { ...process.env }; delete e.GH_WAIT_REAL
  let code = 0; let stderr = ''
  try { execFileSync(join(tmp, 'gh-wait/gh-wait/gh'), ['x'], { env: e, stdio: 'pipe' }) } catch (err) { code = err.status; stderr = String(err.stderr) }
  assert.equal(code, 2)
  assert.match(stderr, /GH_WAIT_REAL not set/)
})

test('W13 2 MiB of stdout passes through the real process byte for byte', async () => {
  const f = fakeGh(`const b = Buffer.alloc(2 * 1024 * 1024); for (let i = 0; i < b.length; i++) b[i] = (i * 31 + 7) & 255; process.stdout.write(b)`)
  const r = await runStandin(['api', '--paginate', 'x'], { env: { GH_WAIT_REAL: f.path } })
  assert.equal(r.code, 0)
  const want = Buffer.alloc(2 * 1024 * 1024); for (let i = 0; i < want.length; i++) want[i] = (i * 31 + 7) & 255
  assert.equal(r.stdout.length, want.length)
  assert.ok(r.stdout.equals(want))
})

test('W14 isLimitRefusal: real 30 Nov line, GraphQL "already exceeded", secondary — not a 404; a refused gh issue view retries', async () => {
  assert.equal(isLimitRefusal(REAL_REFUSAL), true)
  assert.equal(isLimitRefusal(GRAPHQL_REFUSAL), true)
  assert.equal(isLimitRefusal('GraphQL: something (RATE_LIMITED)'), true)
  assert.equal(isLimitRefusal(REST_REFUSAL), true)
  assert.equal(isLimitRefusal('You have exceeded a secondary rate limit'), true)
  assert.equal(isLimitRefusal('gh: Not Found (HTTP 404)'), false)

  const base = Math.floor(NOW0 / 1000)
  const h = harness({
    args: ['issue', 'view', '4639', '--json', 'body'],
    main: (n) => (n === 0 ? { code: 1, stdout: '', stderr: GRAPHQL_REFUSAL } : { code: 0, stdout: '{"body":"b"}', stderr: '' }),
    gql: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset: base + 120, resource: 'graphql' }), stderr: GRAPHQL_REFUSAL }),
  })
  assert.equal(await h.run(), 0)
  assert.equal(h.sleeps.length, 1)
  assert.equal(h.out(), '{"body":"b"}')
})

// ── W9 wiring ───────────────────────────────────────────────────────────────────────────────
// #4670: every job that makes a Harness App token, read from the workflow files (not a hand list).
// Jobs split the same way as before (`^  name:` under `jobs:`); steps are lines matching `^\s+- `.
const WF_DIR = join(ROOT, '.github/workflows')
// No checkout, so nothing to copy the stand-in from — W9c proves they also run no gh/scripts.
const EXEMPT = [['on-comment.yml', 'rl-start']]
// #4639's four steps came before the transition guard and need no `if:` (W9e skips them).
const FIRST_FOUR = [
  ['on-comment.yml', 'plan-review'], ['ticket-review.yml', 'review'],
  ['preview-screenshot.yml', 'capture'], ['work-issue-pidev.yml', 'work-pi'],
]
const has = (list, f, j) => list.some(([a, b]) => a === f && b === j)
const code = (l) => !/^\s*#/.test(l)
const RUNS_GH = /(^|[\s$("'`|;&])gh\s+(api|issue|pr|run|label|workflow|search|repo|release)\b|node\s+["$A-Za-z_{}./-]*scripts\//
const GUARD = "hashFiles('.github/actions/gh-wait/action.yml')"

function workflowJobs(file) {
  const L = readFileSync(join(WF_DIR, file), 'utf8').split('\n')
  const j0 = L.findIndex((l) => /^jobs:\s*$/.test(l))
  if (j0 < 0) return []
  const starts = []
  for (let i = j0 + 1; i < L.length; i++) if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(L[i])) starts.push(i)
  return starts.map((s, k) => ({ file, job: L[s].trim().slice(0, -1), L: L.slice(s, starts[k + 1] ?? L.length) }))
}

// A job's steps as [{ lines }] — each step's own lines under `steps:`, comment lines dropped.
// A step starts at a `- ` line at the indent of the first one, so `- ` inside a run block is body.
function steps(L) {
  const out = []
  let indent = -1
  for (const l of L.slice(L.findIndex((x) => /^ {4}steps:\s*$/.test(x)) + 1)) {
    if (!code(l)) continue
    if (indent < 0 && /^\s+- /.test(l)) indent = l.indexOf('-')
    if (indent >= 0 && l.indexOf('- ') === indent && /^\s+- /.test(l)) out.push({ lines: [l] })
    else if (out.length) out[out.length - 1].lines.push(l)
  }
  return out
}

const ALL_JOBS = readdirSync(WF_DIR).filter((f) => f.endsWith('.yml')).sort().flatMap(workflowJobs)
const APP_JOBS = ALL_JOBS.filter((j) => j.L.some((l) => code(l) && /create-github-app-token@/.test(l)))
const JUDGED = APP_JOBS.filter((j) => !has(EXEMPT, j.file, j.job))
const isCheckout = (s) => s.lines.some((l) => /uses: actions\/checkout@/.test(l))
const isWait = (s) => s.lines.some((l) => /uses: \.\/\.github\/actions\/gh-wait\s*$/.test(l))

// covers: T3
test('W9a every App-token job runs exactly one gh-wait step right after its first checkout, within its time limit', () => {
  for (const { file, job, L } of JUDGED) {
    const S = steps(L)
    const co = S.findIndex(isCheckout)
    assert.ok(co >= 0, `${file} ${job}: no checkout`)
    const waits = S.filter(isWait)
    assert.equal(waits.length, 1, `${file} ${job}: exactly one gh-wait step (found ${waits.length})`)
    assert.ok(S[co + 1] && isWait(S[co + 1]), `${file} ${job}: gh-wait must be the next step after the first checkout`)
    const max = Number(waits[0].lines.join('\n').match(/max-minutes:\s*'?(\d+)/)?.[1] ?? 20)
    const timeout = Number(L.find((l) => /^ {4}timeout-minutes:/.test(l))?.split(':')[1])
    assert.ok(Number.isFinite(timeout), `${file} ${job}: no timeout-minutes`)
    assert.ok(max < timeout, `${file} ${job}: max-minutes ${max} must be under timeout-minutes ${timeout}`)
  }
})

test('W9b a sparse first checkout lists scripts and .github/actions/gh-wait as lines of a | block', () => {
  for (const { file, job, L } of JUDGED) {
    const co = steps(L).find(isCheckout)
    const i = co.lines.findIndex((l) => /^\s+sparse-checkout:/.test(l))
    if (i < 0) continue
    assert.match(co.lines[i], /sparse-checkout:\s*\|\s*$/, `${file} ${job}: sparse-checkout must be a | block`)
    const ind = co.lines[i].search(/\S/)
    const paths = []
    for (const l of co.lines.slice(i + 1)) { if (l.search(/\S/) <= ind) break; paths.push(l.trim()) }
    for (const p of ['scripts', '.github/actions/gh-wait']) assert.ok(paths.includes(p), `${file} ${job}: sparse-checkout lacks a "${p}" line`)
  }
})

test('W9c the exempt jobs really have no checkout and run no gh or scripts', () => {
  for (const [file, job] of EXEMPT) {
    const j = APP_JOBS.find((x) => x.file === file && x.job === job)
    assert.ok(j, `${file} ${job}: exempt job not found among App-token jobs`)
    assert.ok(!j.L.some((l) => code(l) && /uses: actions\/checkout@/.test(l)), `${file} ${job}: has a checkout — wire gh-wait instead`)
    const gh = j.L.find((l) => code(l) && RUNS_GH.test(l))
    assert.equal(gh, undefined, `${file} ${job}: runs "${gh?.trim()}" without gh-wait`)
  }
})

test('W9d the corpus check judged at least 47 jobs', () => {
  assert.ok(JUDGED.length >= 47, `only ${JUDGED.length} App-token jobs judged`)
})

test('W9e every gh-wait step after #4639 carries the hashFiles transition guard', () => {
  let guarded = 0
  for (const { file, job, L } of JUDGED) {
    if (has(FIRST_FOUR, file, job)) continue
    const w = steps(L).find(isWait)
    assert.ok(w, `${file} ${job}: no gh-wait step`)
    const cond = w.lines.find((l) => /^\s+(- )?if:/.test(l)) ?? ''
    assert.ok(cond.includes(GUARD), `${file} ${job}: gh-wait step needs if: ${GUARD} != ''`)
    if (file === 'handoff-sweep.yml' && job === 'sweep') assert.ok(cond.includes("steps.pending.outputs.n != '0'"), `${file} ${job}: gh-wait step must keep the pending check`)
    guarded++
  }
  assert.ok(guarded >= 43, `only ${guarded} guarded gh-wait steps`)
})

test('W9f no App-token job runs gh or scripts before its first checkout, bar the sweep\'s workflow-token gate', () => {
  for (const { file, job, L } of JUDGED) {
    const S = steps(L)
    const co = S.findIndex(isCheckout)
    for (const s of S.slice(0, co)) {
      const gh = s.lines.find((l) => RUNS_GH.test(l))
      if (!gh) continue
      assert.ok(file === 'handoff-sweep.yml' && job === 'sweep', `${file} ${job}: "${gh.trim()}" runs before the checkout (no gh-wait yet)`)
      assert.ok(s.lines.some((l) => /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/.test(l)), `${file} ${job}: the pre-checkout gh step must use the workflow token`)
    }
  }
})

// ── G: waitOnLimit, the github-script Octokit hook (#4718) ────────────────────────────────────────────
// A fake Octokit-shaped client: `hook.wrap('request', fn)` keeps fn; the test calls it with a fake
// request, as Octokit would for every REST and github.graphql call.
const THE_LINE = "const ghWait = await import(`${process.env.RUNNER_TEMP}/gh-wait/lib/gh-wait.mjs`).catch((e) => (console.log(`::notice::gh-wait helper not loaded: ${e.message}`), null)); if (ghWait) ghWait.waitOnLimit?.(github) ?? console.log('::notice::gh-wait helper too old: no waitOnLimit')"

function fakeClient() {
  const wraps = []
  return { wraps, hook: { wrap(name, fn) { wraps.push({ name, fn }) } } }
}

function octo(responses, { env = {} } = {}) {
  let t = NOW0
  const sleeps = []; const err = []; const summary = []; const calls = []
  const client = fakeClient()
  const deps = {
    sleep: async (ms) => { sleeps.push(ms); t += ms },
    now: () => t,
    env,
    writeErr: (s) => err.push(s),
    appendSummary: (s) => summary.push(s),
  }
  const request = async (options) => {
    const r = responses[calls.length] ?? responses[responses.length - 1]
    calls.push({ options, at: t })
    if (r instanceof Error) throw r
    return r
  }
  // Octokit nests wraps: each later wrap wraps the earlier chain.
  const send = (options) => client.wraps.reduce((inner, w) => (o) => w.fn(inner, o), request)(options)
  return { client, deps, send, sleeps, err, summary, calls, sec: () => Math.floor(t / 1000) }
}

function httpError(status, message, headers = {}) {
  const e = new Error(message)
  e.status = status
  e.response = { status, headers, data: { message } }
  return e
}

const BASE = Math.floor(NOW0 / 1000)
const OK = { status: 200, headers: {}, data: { id: 1 } }

test('G1 a successful request: one call, result returned, no sleep', async () => {
  const h = octo([OK])
  assert.equal(waitOnLimit(h.client, h.deps), true)
  const opts = { method: 'GET', url: '/repos/{owner}/{repo}' }
  assert.equal(await h.send(opts), OK)
  assert.equal(h.calls.length, 1)
  assert.equal(h.sleeps.length, 0)
})

test('G2 a 404 and a non-limit 403 are rethrown unchanged after one call', async () => {
  for (const e of [httpError(404, 'Not Found'), httpError(403, 'Resource not accessible by integration')]) {
    const h = octo([e, OK])
    waitOnLimit(h.client, h.deps)
    await assert.rejects(h.send({ url: '/x' }), (got) => got === e)
    assert.equal(h.calls.length, 1)
    assert.equal(h.sleeps.length, 0)
  }
})

test('G3 the rule: a limit 403 sleeps once until the reset, then retries the same options', async () => {
  const e = httpError(403, 'API rate limit exceeded for installation ID 1', {
    'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-used': '5000',
    'x-ratelimit-reset': String(BASE + 300), 'x-ratelimit-resource': 'core',
  })
  const h = octo([e, OK])
  waitOnLimit(h.client, h.deps)
  const opts = { method: 'POST', url: '/repos/o/r/pulls/1/merge', data: { merge_method: 'merge' } }
  assert.equal(await h.send(opts), OK)
  assert.equal(h.sleeps.length, 1)
  assert.ok(h.sleeps[0] >= 300000 && h.sleeps[0] <= 305000, `slept ${h.sleeps[0]}`)
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].options, opts)
  assert.ok(h.calls[1].at >= NOW0 + 300000, 'no second call before the sleep')
  assert.match(h.err.join(''), /::warning::GitHub limit \(core, 5000\/h, 0 left, 5000 used\) — waiting until/)
  assert.match(h.summary.join(''), /waiting until/)
})

test('G4 a secondary limit with retry-after 30 sleeps 30 s', async () => {
  const e = httpError(403, 'You have exceeded a secondary rate limit', { 'retry-after': '30' })
  const h = octo([e, OK])
  waitOnLimit(h.client, h.deps)
  assert.equal(await h.send({ url: '/x' }), OK)
  assert.deepEqual(h.sleeps, [30000])
})

test('G5 a reset past the budget: no sleep, ::error:: giveUpLine, the original error rethrown', async () => {
  const e = httpError(403, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 3600) })
  const h = octo([e, OK])
  waitOnLimit(h.client, h.deps)
  await assert.rejects(h.send({ url: '/x' }), (got) => got === e)
  assert.equal(h.sleeps.length, 0)
  assert.equal(h.calls.length, 1)
  assert.ok(h.err.join('').includes(`::error::${giveUpLine(new Date((BASE + 3600) * 1000).toISOString())}`))
})

test('G6 waitOnLimit twice on one client still waits once per refusal', async () => {
  const e = httpError(429, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 60) })
  const h = octo([e, OK])
  assert.equal(waitOnLimit(h.client, h.deps), true)
  assert.equal(waitOnLimit(h.client, h.deps), true)
  assert.equal(h.client.wraps.length, 1)
  assert.equal(await h.send({ url: '/x' }), OK)
  assert.equal(h.sleeps.length, 1)
})

test('G9 GraphQL: a 200 RATE_LIMITED answer waits and retries; another error type returns at once', async () => {
  const limited = {
    status: 200,
    headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 120), 'x-ratelimit-resource': 'graphql' },
    data: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit already exceeded for installation ID 1' }] },
  }
  const good = { status: 200, headers: {}, data: { data: { viewer: { login: 'x' } } } }
  const h = octo([limited, good])
  waitOnLimit(h.client, h.deps)
  const opts = { method: 'POST', url: '/graphql', query: 'q' }
  assert.equal(await h.send(opts), good)
  assert.equal(h.sleeps.length, 1)
  assert.ok(h.sleeps[0] >= 120000 && h.sleeps[0] <= 125000, `slept ${h.sleeps[0]}`)
  assert.equal(h.calls[1].options, opts)

  const other = { status: 200, headers: {}, data: { errors: [{ type: 'NOT_FOUND', message: 'Could not resolve' }] } }
  const h2 = octo([other, good])
  waitOnLimit(h2.client, h2.deps)
  assert.equal(await h2.send({ method: 'POST', url: '/graphql' }), other)
  assert.equal(h2.sleeps.length, 0)
  assert.equal(h2.calls.length, 1)
})

test('G10 switching on writes the gh-wait line exactly once, with the budget', () => {
  const h = octo([OK], { env: { GH_WAIT_MAX_MIN: '15' } })
  waitOnLimit(h.client, h.deps)
  waitOnLimit(h.client, h.deps)
  const lines = h.err.join('').split('\n').filter((l) => l.startsWith('gh-wait: this step waits'))
  assert.deepEqual(lines, ["gh-wait: this step waits for GitHub's limit (budget 15 min)"])
})

test('counterFromHeaders: missing or blank headers become null', () => {
  assert.deepEqual(counterFromHeaders(403, undefined), { status: 403, limit: null, remaining: null, used: null, reset: null, resource: null, retryAfter: null })
  assert.equal(counterFromHeaders(403, { 'x-ratelimit-remaining': ' ' }).remaining, null)
  assert.equal(counterFromHeaders(403, { 'x-ratelimit-remaining': '0' }).remaining, 0)
})

test('G11 the real line: helper present, file missing, module without waitOnLimit', async () => {
  const AsyncFunction = (async () => {}).constructor
  const run = async (runnerTemp) => {
    const logs = []
    const client = fakeClient()
    const fn = new AsyncFunction('github', 'console', 'process', THE_LINE)
    await fn(client, { log: (s) => logs.push(String(s)) }, { env: { RUNNER_TEMP: runnerTemp } })
    return { logs, client }
  }
  // present: the real module, copied the way .github/actions/gh-wait does
  const present = mkdtempSync(join(tmpdir(), 'ghw-g11-'))
  mkdirSync(join(present, 'gh-wait/lib'), { recursive: true })
  for (const f of ['gh-wait.mjs', 'rate-limit.mjs']) copyFileSync(join(ROOT, 'scripts/lib', f), join(present, 'gh-wait/lib', f))
  const p = await run(present)
  assert.deepEqual(p.logs.filter((l) => l.includes('::notice::')), [])
  assert.equal(p.client.wraps.length, 1)
  assert.equal(p.client.wraps[0].name, 'request')

  const missing = await run(mkdtempSync(join(tmpdir(), 'ghw-g11-none-')))
  assert.equal(missing.logs.length, 1)
  assert.match(missing.logs[0], /^::notice::gh-wait helper not loaded: /)

  const old = mkdtempSync(join(tmpdir(), 'ghw-g11-old-'))
  mkdirSync(join(old, 'gh-wait/lib'), { recursive: true })
  writeFileSync(join(old, 'gh-wait/lib/gh-wait.mjs'), 'export const makeNote = () => {}\n')
  const o = await run(old)
  assert.deepEqual(o.logs, ['::notice::gh-wait helper too old: no waitOnLimit'])
  assert.equal(o.client.wraps.length, 0)
})

const APP_SCRIPT_TOKEN = /github-token:\s*\$\{\{\s*steps\.app-token[\w-]*\.outputs\.token\s*\}\}/

// Every github-script step in the workflows as { file, job, L, text, kind: wired | other }.
function scriptSteps() {
  return ALL_JOBS.flatMap(({ file, job, L }) => steps(L).map((s) => {
    const text = s.lines.join('\n')
    const appToken = /uses: actions\/github-script@/.test(text) && APP_SCRIPT_TOKEN.test(text)
    const kind = !appToken ? 'other' : 'wired'
    return { file, job, L, s, text, kind }
  }))
}

function firstScriptLine(s) {
  const si = s.lines.findIndex((l) => /^\s+script:\s*\|\s*$/.test(l))
  return si >= 0 ? (s.lines[si + 1] ?? '').trim() : ''
}

// covers: T3
test('G7 corpus: every App-token github-script step opens its script with the line; no other step has it', () => {
  const all = scriptSteps()
  const wired = all.filter((x) => x.kind === 'wired')
  for (const { file, job, s, text } of wired) {
    assert.equal(firstScriptLine(s), THE_LINE, `${file} ${job}: first script line must be the gh-wait line`)
    assert.equal(text.split(THE_LINE).length - 1, 1, `${file} ${job}: the line appears once`)
  }
  for (const { file, job, text } of all.filter((x) => x.kind !== 'wired')) {
    assert.ok(!text.includes(THE_LINE), `${file} ${job}: only non-exempt App-token github-script steps carry the line`)
  }
  assert.equal(wired.length, 25)
})

// ── C: counting GitHub calls (#4776) ──────────────────────────────────────────────────────────────────────────
// A temp RUNNER_TEMP with the gh-wait folder the setup action makes; log() reads calls.log back.
function countDir() {
  const tmp = mkdtempSync(join(tmpdir(), 'ghw-count-'))
  mkdirSync(join(tmp, 'gh-wait'))
  const file = join(tmp, 'gh-wait/calls.log')
  return { tmp, file, raw: () => (existsSync(file) ? readFileSync(file, 'utf8') : ''), log: () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) }
}
const TOKEN = 'ghs_secretAppToken123'

test('C1 stand-in: counter from args, paged flag, fingerprint of GH_TOKEN; the token is never written', async () => {
  const cases = [
    [['api', 'repos/o/r/issues/1'], 'core', 0],
    [['api', 'graphql', '-f', 'query={viewer{login}}'], 'graphql', 0],
    [['api', 'search/issues?q=x'], 'search', 0],
    [['api', '/search/code?q=x'], 'search', 0],
    [['pr', 'view', '1'], 'other', 0],
    [['api', '--paginate', 'repos/o/r/issues'], 'core', 1],
  ]
  for (const [args, c, p] of cases) {
    assert.equal(ghArgsCounter(args), c, args.join(' '))
    const d = countDir()
    const h = harness({ args, main: () => ({ code: 0, stdout: 'x', stderr: '' }), env: { RUNNER_TEMP: d.tmp, GH_TOKEN: TOKEN, GITHUB_TOKEN: 'other' } })
    assert.equal(await h.run(), 0)
    assert.deepEqual(d.log(), [{ c, t: fingerprint(TOKEN), n: 1, p, r: 0 }], args.join(' '))
    assert.ok(!d.raw().includes(TOKEN), 'token string written to calls.log')
  }
  assert.match(fingerprint(TOKEN), /^[0-9a-f]{12}$/)
  assert.equal(fingerprint(''), 'none')
  assert.equal(fingerprint(undefined), 'none')
  // GITHUB_TOKEN when GH_TOKEN is unset (gh's own order)
  const d = countDir()
  await harness({ main: () => ({ code: 0, stdout: '', stderr: '' }), env: { RUNNER_TEMP: d.tmp, GITHUB_TOKEN: 'gt' } }).run()
  assert.equal(d.log()[0].t, fingerprint('gt'))
})

test('C2 a refused try, its two probes, then success — four lines in order; output and exit code as without counting', async () => {
  const reset = Math.floor(NOW0 / 1000) + 60
  const mk = (env) => harness({
    main: refusedOnce('{"ok":2}'),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset }), stderr: REST_REFUSAL }),
    env,
  })
  const d = countDir()
  const counted = mk({ RUNNER_TEMP: d.tmp, GH_TOKEN: TOKEN })
  const plain = mk({})
  assert.equal(await counted.run(), await plain.run())
  assert.equal(counted.out(), plain.out())
  assert.equal(counted.err(), plain.err())
  const fp = fingerprint(TOKEN)
  assert.deepEqual(d.log(), [
    { c: 'core', t: fp, n: 1, p: 0, r: 1 },
    { c: 'core', t: fp, n: 1, p: 0, r: 0 },
    { c: 'graphql', t: fp, n: 1, p: 0, r: 0 },
    {
      x: 1, cmd: 'api', why: 'rate limit exceeded', k: 'hourly', res: 'core',
      probes: {
        core: { status: 403, left: 0, limit: 5000, reset },
        graphql: { status: 200, left: 4000, limit: 5000, reset: Math.floor(NOW0 / 1000) + 3000 },
      },
      d: 'wait', s: 65,
    },
    { c: 'core', t: fp, n: 1, p: 0, r: 0 },
  ])
})

test('C3 no gh-wait folder, or an unwritable calls.log: no throw, nothing written, output and exit code unchanged', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'ghw-nofolder-'))
  const h = harness({ main: () => ({ code: 3, stdout: 'o', stderr: 'e' }), env: { RUNNER_TEMP: bare, GH_TOKEN: TOKEN } })
  assert.equal(await h.run(), 3)
  assert.equal(h.out(), 'o'); assert.equal(h.err(), 'e')
  assert.deepEqual(readdirSync(bare), [])
  // calls.log is a directory → appendFileSync throws EISDIR (even as root)
  const d = countDir()
  mkdirSync(d.file)
  const h2 = harness({ main: () => ({ code: 0, stdout: 'ok', stderr: '' }), env: { RUNNER_TEMP: d.tmp, GH_TOKEN: TOKEN } })
  assert.equal(await h2.run(), 0)
  assert.equal(h2.out(), 'ok')
  assert.deepEqual(readdirSync(d.file), [])
  assert.doesNotThrow(() => recordCall({}, { counter: 'core' }))
  assert.doesNotThrow(() => recordCall(undefined, { counter: 'core' }))
})

test('C4 waitOnLimit: one line per HTTP try, counter from x-ratelimit-resource, RATE_LIMITED try flagged, token from github.auth()', async () => {
  const d = countDir()
  const res = (resource) => ({ status: 200, headers: resource ? { 'x-ratelimit-resource': resource } : {}, data: {} })
  const h = octo([res('core'), res('graphql'), res('search'), res('integration_manifest'), res(null)], { env: { RUNNER_TEMP: d.tmp } })
  let authCalls = 0
  h.client.auth = async () => { authCalls++; return { type: 'token', token: TOKEN } }
  waitOnLimit(h.client, h.deps)
  for (let i = 0; i < 5; i++) await h.send({ url: '/x' })
  const fp = fingerprint(TOKEN)
  assert.deepEqual(d.log().map((l) => l.c), ['core', 'graphql', 'search', 'other', 'other'])
  assert.ok(d.log().every((l) => l.t === fp && l.r === 0 && l.n === 1))
  assert.equal(authCalls, 1, 'token read once')
  assert.ok(!d.raw().includes(TOKEN))

  const d2 = countDir()
  const limited = { status: 200, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 60), 'x-ratelimit-resource': 'graphql' }, data: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit already exceeded' }] } }
  const good = { status: 200, headers: { 'x-ratelimit-resource': 'graphql' }, data: { data: {} } }
  const g = octo([limited, good], { env: { RUNNER_TEMP: d2.tmp } })
  g.client.auth = async () => ({ token: TOKEN })
  waitOnLimit(g.client, g.deps)
  assert.equal(await g.send({ method: 'POST', url: '/graphql' }), good)
  assert.deepEqual(d2.log(), [
    { c: 'graphql', t: fp, n: 1, p: 0, r: 1 },
    { x: 1, cmd: 'POST /graphql', why: 'RATE_LIMITED', k: 'hourly', res: 'graphql', probes: { graphql: { status: 200, left: 0, limit: null, reset: BASE + 60 } }, d: 'wait', s: 65 },
    { c: 'graphql', t: fp, n: 1, p: 0, r: 0 },
  ])

  // no auth on the client, and a request that throws without a response → 'none', other; error unchanged
  const d3 = countDir()
  const boom = new Error('socket hang up')
  const b = octo([boom], { env: { RUNNER_TEMP: d3.tmp } })
  waitOnLimit(b.client, b.deps)
  await assert.rejects(b.send({ url: '/x' }), (e) => e === boom)
  assert.deepEqual(d3.log(), [{ c: 'other', t: 'none', n: 1, p: 0, r: 0 }])
})

const SAVE_ENV = (tmp, extra = {}) => ({
  RUNNER_TEMP: tmp, JOB_TOKEN: 'ghs_jobToken', GITHUB_OUTPUT: join(tmp, 'out'),
  GITHUB_WORKFLOW_REF: 'FriendlyInternet/nuxt-crouton/.github/workflows/pipeline-metrics.yml@refs/heads/main',
  GITHUB_JOB: 'plan_review.x', GITHUB_RUN_ATTEMPT: '2', ...extra,
})
const NAME_RE = /^gh-calls_[A-Za-z0-9-]+_[A-Za-z0-9-]+_a\d+_c\d+_g\d+_s\d+_o\d+_p\d+_r\d+_w\d+_x[0-9a-f]{8}$/

test('C6 saveCalls: totals (job-token calls to w), calls.json, the exact notice, the name in GITHUB_OUTPUT; missing log → zeros', () => {
  const d = countDir()
  const env = SAVE_ENV(d.tmp)
  for (const c of ['core', 'core', 'graphql', 'search']) recordCall(env, { counter: c, token: TOKEN })
  recordCall(env, { counter: 'core', token: TOKEN, refused: true })
  recordCall(env, { counter: 'other', token: TOKEN, n: 37, paged: true })
  recordCall(env, { counter: 'core', token: env.JOB_TOKEN })
  recordCall(env, { counter: 'graphql', token: env.JOB_TOKEN, refused: true })
  writeFileSync(d.file, `${readFileSync(d.file, 'utf8')}not json\n\n`)
  const out = []
  const r = saveCalls(env, { rand: () => 'deadbeef', writeOut: (s) => out.push(s) })
  const want = { workflow: 'pipeline-metrics', job: 'plan-review-x', attempt: '2', core: 3, graphql: 1, search: 1, other: 37, paged: 37, refused: 1, w: 2 }
  assert.deepEqual(r.totals, want)
  assert.equal(r.name, 'gh-calls_pipeline-metrics_plan-review-x_a2_c3_g1_s1_o37_p37_r1_w2_xdeadbeef')
  assert.match(r.name, NAME_RE)
  assert.equal(r.name, callsArtifactName(want, 'deadbeef'))
  assert.deepEqual(JSON.parse(readFileSync(join(d.tmp, 'gh-wait/calls.json'), 'utf8')), want)
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), `name=${r.name}\n`)
  assert.deepEqual(out, ["::notice::GitHub calls this job (App): core 3, graphql 1, search 1, other 37 (paged 37, refused 1); with the job's own token: 2\n"])

  const e = countDir()
  const z = saveCalls(SAVE_ENV(e.tmp), { rand: () => '00000000', writeOut: () => {} })
  assert.equal(z.name, 'gh-calls_pipeline-metrics_plan-review-x_a2_c0_g0_s0_o0_p0_r0_w0_x00000000')
  assert.match(readFileSync(join(e.tmp, 'out'), 'utf8'), /^name=gh-calls_/)
})

test('C7 (name half) two saveCalls runs with equal env and counts — two matrix legs — get different names', () => {
  const a = countDir(); const b = countDir()
  const n1 = saveCalls(SAVE_ENV(a.tmp), { writeOut: () => {} }).name
  const n2 = saveCalls(SAVE_ENV(b.tmp), { writeOut: () => {} }).name
  assert.match(n1, NAME_RE); assert.match(n2, NAME_RE)
  assert.notEqual(n1, n2)
  assert.equal(n1.replace(/_x\w+$/, ''), n2.replace(/_x\w+$/, ''))
})

const SAVE_IF = "if: always() && env.GH_WAIT_REAL != '' && hashFiles('.github/actions/gh-wait/save/action.yml') != ''"
const SAVE_WHY = '# the call count is a record, never a reason to fail the job (#4776)'
const isSave = (s) => s.lines.some((l) => /^\s+- name: Save GitHub call count\s*$/.test(l))

test('C12 corpus: every gh-wait job ends with the Save GitHub call count step; no other job has it; sparse lists cover it', () => {
  let judged = 0
  for (const { file, job, L } of ALL_JOBS) {
    const S = steps(L)
    const saves = S.filter(isSave)
    if (!S.some(isWait)) { assert.equal(saves.length, 0, `${file} ${job}: has the save step but no gh-wait setup`); continue }
    judged++
    assert.equal(saves.length, 1, `${file} ${job}: exactly one save step (found ${saves.length})`)
    const last = S[S.length - 1]
    assert.ok(isSave(last), `${file} ${job}: the save step must be the job's last step`)
    const t = last.lines.map((l) => l.trim()).filter(Boolean)
    // # why: the expected step text — the count is a record, never a reason to fail the job (#4776)
    assert.deepEqual(t, ['- name: Save GitHub call count', SAVE_IF, `continue-on-error: true ${SAVE_WHY}`, 'uses: ./.github/actions/gh-wait/save'], `${file} ${job}`)
    const co = S.find(isCheckout)
    const i = co.lines.findIndex((l) => /^\s+sparse-checkout:/.test(l))
    if (i < 0) continue
    const ind = co.lines[i].search(/\S/)
    const paths = []
    for (const l of co.lines.slice(i + 1)) { if (l.search(/\S/) <= ind) break; paths.push(l.trim().replace(/\/$/, '')) }
    const target = '.github/actions/gh-wait/save/action.yml'
    assert.ok(paths.some((p) => target === p || target.startsWith(`${p}/`)), `${file} ${job}: sparse-checkout does not cover ${target}`)
  }
  assert.ok(judged >= 47, `only ${judged} gh-wait jobs judged`)
})

test('C13 the save action: pinned upload, 3-day retention, ignore missing file, continue-on-error, JOB_TOKEN, imports the RUNNER_TEMP copy', () => {
  const yml = readFileSync(join(ROOT, '.github/actions/gh-wait/save/action.yml'), 'utf8')
  assert.match(yml, /using: composite/)
  assert.match(yml, /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7\.0\.2/)
  const upload = yml.slice(yml.indexOf('- name: Upload GitHub call count'))
  // # why: the upload must never fail the job — the count is a record (#4776)
  assert.match(upload, /continue-on-error: true/)
  assert.match(upload, /retention-days: 3\b/)
  assert.match(upload, /if-no-files-found: ignore/)
  assert.match(upload, /name: \$\{\{ steps\.sum\.outputs\.name \}\}/)
  assert.match(upload, /path: \$\{\{ runner\.temp \}\}\/gh-wait\/calls\.json/)
  assert.match(yml, /id: sum/)
  assert.match(yml, /JOB_TOKEN: \$\{\{ github\.token \}\}/)
  const after = yml.split('run: |\n')[1].split('\n')
  const run = after.slice(0, after.findIndex((l) => !/^ {8}\S/.test(l)))
  assert.ok(run.length >= 1 && run.length <= 3, `node step is ${run.length} lines`)
  assert.match(run.join('\n'), /node --input-type=module -e/)
  assert.match(run.join('\n'), /process\.env\.RUNNER_TEMP \+ '\/gh-wait\/lib\/gh-wait\.mjs'/)
  assert.doesNotMatch(run.join('\n'), /GITHUB_WORKSPACE|scripts\/lib/)
  assert.match(run.join('\n'), /saveCalls\(process\.env\)/)

  // the step's own command, against a copy laid out like the setup action makes it
  const tmp = mkdtempSync(join(tmpdir(), 'ghw-save-'))
  mkdirSync(join(tmp, 'gh-wait/lib'), { recursive: true })
  for (const f of ['gh-wait.mjs', 'rate-limit.mjs']) copyFileSync(join(ROOT, 'scripts/lib', f), join(tmp, 'gh-wait/lib', f))
  recordCall({ RUNNER_TEMP: tmp }, { counter: 'search', token: TOKEN })
  const env = { ...process.env, ...SAVE_ENV(tmp) }
  const stdout = execFileSync('bash', ['-c', run.map((l) => l.trim()).join('\n')], { env, cwd: tmp }).toString()
  assert.match(stdout, /^::notice::GitHub calls this job \(App\): core 0, graphql 0, search 1, other 0/)
  assert.match(readFileSync(join(tmp, 'out'), 'utf8'), /^name=gh-calls_pipeline-metrics_plan-review-x_a2_c0_g0_s1_o0_p0_r0_w0_x[0-9a-f]{8}\n$/)
})

// ── R: refusal lines (#4966) — every try that waited or gave up leaves one line the save step prints ──────────────────
const xLines = (d) => d.log().filter((l) => l.x)
const at = (sec) => new Date(sec * 1000).toISOString().slice(11, 19)
const saveOut = (env) => { const out = []; saveCalls(env, { rand: () => 'deadbeef', writeOut: (s) => out.push(s) }); return out }

test('R1 stand-in: a refused gh api with the core probe at 0 left → one hourly/core/wait line, printed after the unchanged totals line', async () => {
  const reset = Math.floor(NOW0 / 1000) + 300
  const d = countDir()
  const env = SAVE_ENV(d.tmp, { GH_TOKEN: TOKEN })
  const h = harness({ main: refusedOnce(), rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset }), stderr: REST_REFUSAL }), env })
  assert.equal(await h.run(), 0)
  const x = xLines(d)
  assert.equal(x.length, 1)
  assert.equal(x[0].k, 'hourly'); assert.equal(x[0].res, 'core'); assert.equal(x[0].d, 'wait'); assert.equal(x[0].cmd, 'api')
  assert.equal(x[0].probes.core.left, 0)
  const out = saveOut(env)
  assert.equal(out[0], "::notice::GitHub calls this job (App): core 3, graphql 1, search 0, other 0 (paged 0, refused 1); with the job's own token: 0\n")
  assert.equal(out[1], `gh-wait refused: gh api — hourly limit (rate limit exceeded), core 0/5000 left reset ${at(reset)} UTC (HTTP 403), graphql 4000/5000 left reset ${at(Math.floor(NOW0 / 1000) + 3000)} UTC → waited 305 s\n`)
  assert.equal(out.length, 2)
})

test('R2 a refused gh issue view while both probes say 200 and 4600 left → res null, both numbers kept and printed', async () => {
  const reset = Math.floor(NOW0 / 1000) + 3000
  const d = countDir()
  const env = SAVE_ENV(d.tmp, { GH_TOKEN: TOKEN })
  const h = harness({
    args: ['issue', 'view', '12'],
    main: refusedOnce(),
    rest: () => ({ code: 0, stdout: hdr({ remaining: 4600, reset }), stderr: '' }),
    gql: () => ({ code: 0, stdout: hdr({ remaining: 4600, reset, resource: 'graphql' }), stderr: '' }),
    env,
  })
  assert.equal(await h.run(), 0)
  const [x, more] = xLines(d)
  assert.equal(more, undefined)
  assert.equal(x.cmd, 'issue view')
  assert.equal(x.res, null)
  assert.equal(x.probes.core.left, 4600)
  assert.equal(x.probes.graphql.left, 4600)
  assert.equal(x.s, 60)
  assert.equal(saveOut(env)[1], `gh-wait refused: gh issue view — hourly limit (rate limit exceeded), core 4600/5000 left reset ${at(reset)} UTC, graphql 4600/5000 left reset ${at(reset)} UTC → waited 60 s\n`)
})

test('R3 a secondary limit → k secondary, s 60, why secondary', async () => {
  const d = countDir()
  const h = harness({ main: (n) => (n === 0 ? { code: 1, stdout: '', stderr: SECONDARY } : { code: 0, stdout: 'ok', stderr: '' }), env: { RUNNER_TEMP: d.tmp } })
  assert.equal(await h.run(), 0)
  const x = xLines(d)
  assert.equal(x.length, 1)
  assert.equal(x[0].k, 'secondary'); assert.equal(x[0].s, 60); assert.equal(x[0].why, 'secondary'); assert.equal(x[0].d, 'wait')
})

test('R4 a reset beyond the budget → d give-up, s null, printed → gave up', async () => {
  const reset = Math.floor(NOW0 / 1000) + 3600
  const d = countDir()
  const env = SAVE_ENV(d.tmp)
  const h = harness({
    main: () => ({ code: 4, stdout: '', stderr: REST_REFUSAL }),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset }), stderr: REST_REFUSAL }),
    env,
  })
  assert.equal(await h.run(), 4)
  const x = xLines(d)
  assert.equal(x.length, 1)
  assert.equal(x[0].d, 'give-up'); assert.equal(x[0].s, null)
  assert.match(saveOut(env)[1], /→ gave up\n$/)
})

test('R5 (hook half) waitOnLimit: a GraphQL RATE_LIMITED answer and a REST limit 403 → one line each, counter from the headers, no digits in cmd', async () => {
  const d = countDir()
  const limited = { status: 200, headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 120), 'x-ratelimit-resource': 'graphql' }, data: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit already exceeded for installation ID 1' }] } }
  const rest403 = httpError(403, 'API rate limit exceeded for installation ID 1', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 60), 'x-ratelimit-resource': 'core' })
  const h = octo([limited, OK, rest403, OK], { env: { RUNNER_TEMP: d.tmp } })
  waitOnLimit(h.client, h.deps)
  await h.send({ method: 'POST', url: '/graphql' })
  await h.send({ method: 'post', url: '/repos/o/r/pulls/123/merge?x=1' })
  const x = xLines(d)
  assert.equal(x.length, 2)
  assert.deepEqual(x[0], { x: 1, cmd: 'POST /graphql', why: 'RATE_LIMITED', k: 'hourly', res: 'graphql', probes: { graphql: { status: 200, left: 0, limit: 5000, reset: BASE + 120 } }, d: 'wait', s: 125 })
  assert.equal(x[1].cmd, 'POST /repos/o/r/pulls/N/merge')
  assert.doesNotMatch(x[1].cmd, /\d/)
  assert.equal(x[1].why, 'rate limit exceeded')
  assert.equal(x[1].res, 'core')
  assert.equal(x[1].probes.core.left, 0)
})

test('R6 (hook half) a non-limit 403 through waitOnLimit leaves no refusal line', async () => {
  const d = countDir()
  const e = httpError(403, 'Resource not accessible by integration')
  const h = octo([e], { env: { RUNNER_TEMP: d.tmp } })
  waitOnLimit(h.client, h.deps)
  await assert.rejects(h.send({ url: '/x' }), (got) => got === e)
  assert.equal(d.log().length, 1)
  assert.deepEqual(xLines(d), [])
})

test('R7 21 refusals → 20 lines + … and 1 more; no log dir or no env → no throw, nothing written', () => {
  const d = countDir()
  const env = SAVE_ENV(d.tmp)
  for (let i = 0; i < 21; i++) recordRefusal(env, { cmd: `api`, why: 'rate limit exceeded', k: 'hourly', res: null, probes: {}, d: 'wait', s: i })
  const out = saveOut(env)
  assert.equal(out.length, 22)
  assert.equal(out[1], 'gh-wait refused: gh api — hourly limit (rate limit exceeded), no counter → waited 0 s\n')
  assert.equal(out[20], 'gh-wait refused: gh api — hourly limit (rate limit exceeded), no counter → waited 19 s\n')
  assert.equal(out[21], '… and 1 more\n')
  const bare = mkdtempSync(join(tmpdir(), 'ghw-norefusal-'))
  assert.doesNotThrow(() => recordRefusal({ RUNNER_TEMP: bare }, { d: 'wait' }))
  assert.deepEqual(readdirSync(bare), [])
  assert.doesNotThrow(() => recordRefusal({}, { d: 'wait' }))
  assert.doesNotThrow(() => recordRefusal(undefined, { d: 'wait' }))
})

test('R8 totals and the artifact name ignore refusal lines; a refusal line has no count key', () => {
  const a = countDir(); const b = countDir()
  const ea = SAVE_ENV(a.tmp); const eb = SAVE_ENV(b.tmp)
  for (const env of [ea, eb]) {
    recordCall(env, { counter: 'core', token: TOKEN, refused: true })
    recordCall(env, { counter: 'graphql', token: TOKEN })
  }
  recordRefusal(ea, { cmd: 'api', why: 'rate limit exceeded', k: 'hourly', res: 'core', probes: { core: probeView({ status: 403, remaining: 0, limit: 5000, reset: BASE }) }, d: 'wait', s: 5 })
  recordRefusal(ea, { cmd: 'GET /x', k: 'secondary', d: 'give-up' })
  const ra = saveCalls(ea, { rand: () => 'deadbeef', writeOut: () => {} })
  const rb = saveCalls(eb, { rand: () => 'deadbeef', writeOut: () => {} })
  assert.deepEqual(ra.totals, rb.totals)
  assert.equal(ra.name, rb.name)
  const x = xLines(a)
  assert.equal(x.length, 2)
  for (const l of x) for (const key of ['n', 'c', 't', 'p', 'r']) assert.ok(!(key in l), `refusal line has ${key}`)
})

test('R9 the stand-in: stdout, stderr and exit code byte-identical with and without refusal logging; exactly one refusal line', async () => {
  const reset = Math.floor(NOW0 / 1000) + 60
  const mk = (env) => harness({ args: ['issue', 'view', '7'], main: refusedOnce('{"ok":9}'), rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset }), stderr: REST_REFUSAL }), env })
  const d = countDir()
  const counted = mk({ RUNNER_TEMP: d.tmp, GH_TOKEN: TOKEN })
  const plain = mk({})
  assert.equal(await counted.run(), await plain.run())
  assert.equal(counted.out(), plain.out())
  assert.equal(counted.err(), plain.err())
  assert.equal(xLines(d).length, 1)
})

test('limitWording / cmdFromArgs / cmdFromRequest: GitHub wording only, secondary first; words only; no digits or query', () => {
  assert.equal(limitWording(SECONDARY + ' API rate limit exceeded'), 'secondary')
  assert.equal(limitWording(GRAPHQL_REFUSAL), 'already exceeded')
  assert.equal(limitWording('RATE_LIMITED x'), 'RATE_LIMITED')
  assert.equal(limitWording(REAL_REFUSAL), 'rate limit exceeded')
  assert.equal(limitWording('Too many (HTTP 429)'), 'HTTP 429')
  assert.equal(limitWording('Not Found (HTTP 404)'), null)
  assert.equal(cmdFromArgs(['api', '-i', 'repos/o/r']), 'api')
  assert.equal(cmdFromArgs(['issue', 'view', '12', '--json', 'state']), 'issue view')
  assert.equal(cmdFromArgs(['pr', 'list', '--state', 'open']), 'pr list')
  assert.equal(cmdFromRequest(undefined, '/repos/o/r/issues/123?per_page=5'), 'GET /repos/o/r/issues/N')
})

// ── T: a read GitHub answered with a 5xx is tried again (#5543) ─────────────────────────────────────────────
// The real stderr of run 50909516320 (build review of PR #5520), 22:03:27Z.
const REAL_503 = 'gh: No server is currently available to service your request. Sorry about that. Please try resubmitting your request and contact us if the problem persists. (HTTP 503)\n'
const fail503 = { code: 1, stdout: '{"message":"No server"}', stderr: REAL_503 }
const WRITES = [
  ['api', '-X', 'POST', 'repos/o/r/issues/1/comments'],
  ['api', 'repos/o/r/issues/1/comments', '-f', 'a=b'],
  ['api', 'repos/o/r/issues/1/comments', '-fbody=x'],
  ['api', 'repos/o/r/issues/1/comments', '-iXPOST'],
  ['api', 'repos/o/r/issues/1/comments', '--method=POST'],
  ['api', 'graphql', '-f', 'query={viewer{login}}'],
  ['pr', 'comment', '1', '--body', 'x'],
  ['issue', 'edit', '1', '--add-label', 'x'],
]
const READS = [
  ['issue', 'view', '1', '--json', 'title,body'],
  ['pr', 'checks', '1'],
  ['api', 'repos/o/r', '--jq', '.x', '--paginate'],
  ['api', '-X', 'GET', 'repos/o/r'],
  ['api', '--method=GET', 'repos/o/r'],
]

test('T1 isReadOnlyGh: writes are never repeated on a 5xx — one call, passed through, no sleep', async () => {
  for (const args of WRITES) assert.equal(isReadOnlyGh(args), false, args.join(' '))
  for (const args of READS) assert.equal(isReadOnlyGh(args), true, args.join(' '))
  assert.equal(isReadOnlyGh(['api', '-XGET', 'repos/o/r']), false, 'a joined short flag is a write (safe default)')
  assert.equal(isReadOnlyGh(['api', 'repos/o/r', '--jq=.x']), true)
  for (const args of WRITES) {
    const h = harness({ args, main: () => fail503 })
    assert.equal(await h.run(), 1, args.join(' '))
    assert.equal(h.calls.length, 1, args.join(' '))
    assert.deepEqual(h.sleeps, [], args.join(' '))
    assert.equal(h.out(), fail503.stdout)
    assert.equal(h.err(), REAL_503)
  }
})

test('T2 a read with a 503 then success → two calls, 10 s wait, only the second try reaches the caller', async () => {
  for (const args of [['issue', 'view', '1', '--json', 'title,body'], ['api', 'repos/o/r']]) {
    const h = harness({ args, main: (n) => (n === 0 ? fail503 : { code: 0, stdout: '{"ok":2}', stderr: '' }) })
    assert.equal(await h.run(), 0, args.join(' '))
    assert.equal(h.calls.length, 2)
    assert.deepEqual(h.sleeps, [10000])
    assert.equal(h.out(), '{"ok":2}')
    assert.doesNotMatch(h.err(), /No server/)
    assert.match(h.err(), /::warning::GitHub server error \(HTTP 503\) — trying again in 10 s/)
    assert.ok(h.summary.some((l) => l.includes('::warning::GitHub server error (HTTP 503) — trying again in 10 s')))
  }
  assert.equal(serverErrorLine('x (HTTP 502)', 30), 'GitHub server error (HTTP 502) — trying again in 30 s')
})

test('T3 a 503 on every try → four calls, waits 10/30/60 s, the last try\'s output and exit code', async () => {
  assert.deepEqual(SERVER_WAITS, [10, 30, 60])
  const h = harness({ args: ['issue', 'view', '1'], main: (n) => ({ code: 1, stdout: `try${n}`, stderr: REAL_503 }) })
  assert.equal(await h.run(), 1)
  assert.equal(h.calls.length, 4)
  assert.deepEqual(h.sleeps, [10000, 30000, 60000])
  assert.equal(h.out(), 'try3')
  assert.ok(h.err().endsWith(REAL_503))
})

test('T4 a 5xx wait past the budget is not taken — the try passes through', async () => {
  const h = harness({ args: ['issue', 'view', '1'], env: { GH_WAIT_MAX_MIN: '0.5' }, main: () => fail503 })
  assert.equal(await h.run(), 1)
  assert.equal(h.calls.length, 2)
  assert.deepEqual(h.sleeps, [10000])
  assert.equal(h.out(), fail503.stdout)
})

test('T5 a 503, then a limit refusal, then success → a 10 s server wait, then the limit wait with probes', async () => {
  const reset = Math.floor(NOW0 / 1000) + 300
  const h = harness({
    args: ['issue', 'view', '1'],
    main: (n) => (n === 0 ? fail503 : n === 1 ? { code: 1, stdout: '', stderr: REST_REFUSAL } : { code: 0, stdout: 'ok', stderr: '' }),
    rest: () => ({ code: 1, stdout: hdr({ status: 403, remaining: 0, reset, resource: 'core' }), stderr: REST_REFUSAL }),
  })
  assert.equal(await h.run(), 0)
  assert.equal(h.mainCalls().length, 3)
  assert.equal(h.calls.length, 5, 'two probes after the refusal')
  assert.equal(h.sleeps.length, 2)
  assert.equal(h.sleeps[0], 10000)
  assert.ok(h.sleeps[1] >= 280000 && h.sleeps[1] <= 305000, `slept ${h.sleeps[1]}`)
  assert.equal(h.out(), 'ok')
  assert.match(h.err(), /GitHub server error \(HTTP 503\)[\s\S]*GitHub limit \(core,/)
})

test('T6 a 5xx wait is never reported to the status app; calls.log has one unrefused line per try', async () => {
  const d = countDir()
  const reports = []
  const h = harness({
    args: ['issue', 'view', '1'],
    env: { RUNNER_TEMP: d.tmp, GH_TOKEN: TOKEN },
    report: async (...a) => { reports.push(a) },
    main: (n) => (n < 2 ? fail503 : { code: 0, stdout: 'ok', stderr: '' }),
  })
  assert.equal(await h.run(), 0)
  assert.deepEqual(reports, [])
  const lines = d.log()
  assert.equal(lines.length, 3)
  for (const l of lines) assert.equal(l.r, 0)
})
