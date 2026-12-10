// gh-wait wait reports (#4920): a waiting CI job tells the status app (pocs/status /api/gh-wait, #4909)
// with one signed POST before it sleeps. R1–R5 from the ticket's plan. Fake fetch everywhere — no
// network. Every env is built by hand (never spread from process.env), so a CI runner's own
// GH_WAIT_REPORT_FILE can never leak into a test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reportWait, deriveWaitKey, writeReportKey, WAIT_KEY_LABEL, runGhWait, waitOnLimit } from './lib/gh-wait.mjs'
import { waitingFetch } from './lib/github-fetch.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NOW = 1796070000 * 1000
const BASE = Math.floor(NOW / 1000)
const KEY = 'a'.repeat(64)
const SHARED_VECTOR = 'a5103f02bd79060039d52a0b297c94be3f77f9e009f9a6a320bd8e14c2be6d2a'

// A temp folder with report.key holding `key`; returns the CI env that turns reporting on.
function ciEnv({ key = KEY, extra = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gh-wait-report-'))
  const file = join(dir, 'report.key')
  if (key != null) writeFileSync(file, key)
  return {
    dir,
    env: {
      GITHUB_ACTIONS: 'true',
      GITHUB_RUN_ID: '123456789',
      GITHUB_RUN_ATTEMPT: '2',
      GITHUB_WORKFLOW: 'On comment',
      GITHUB_JOB: 'reply',
      GH_WAIT_LEG: '0123456789abcdef',
      GH_WAIT_REPORT_FILE: file,
      ...extra,
    },
  }
}

function fakeFetch(answer = () => new Response(null, { status: 204 })) {
  const calls = []
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return answer(url, init) }
  return { calls, fetchImpl }
}

const COUNTER = { resource: 'core', limit: 5000, remaining: 0, used: 5000, reset: BASE + 300 }

// ── R1: one signed POST with the receiver's exact body ───────────────────────────────────────────────
test('R1 a CI env with a key file sends exactly one signed POST; body keys, order and string ids', async () => {
  const { env } = ciEnv()
  const f = fakeFetch()
  const untilMs = NOW + 305000
  assert.equal(await reportWait(env, { counter: COUNTER, untilMs, secondary: false }, { fetchImpl: f.fetchImpl }), 'sent')
  assert.equal(f.calls.length, 1)
  const { url, init } = f.calls[0]
  assert.equal(url, 'https://status.pmcp.dev/api/gh-wait')
  assert.equal(init.method, 'POST')
  assert.equal(init.headers['content-type'], 'application/json')
  const body = JSON.parse(init.body)
  assert.deepEqual(Object.keys(body), ['run_id', 'run_attempt', 'workflow', 'job', 'leg', 'counter', 'secondary', 'until'])
  assert.deepEqual(body, {
    run_id: '123456789', run_attempt: '2', workflow: 'On comment', job: 'reply', leg: '0123456789abcdef',
    counter: 'core', secondary: false, until: new Date(untilMs).toISOString(),
  })
  assert.equal(typeof body.run_id, 'string')
  assert.equal(typeof body.run_attempt, 'string')
  const want = createHmac('sha256', KEY).update(init.body).digest('hex')
  assert.equal(init.headers['x-hub-signature-256'], `sha256=${want}`)
})

test('R1 GH_WAIT_STATUS_URL overrides the URL; long names are cut to 100; no counter → null; attempt defaults to "1"', async () => {
  const { env } = ciEnv({ extra: { GH_WAIT_STATUS_URL: 'http://localhost:9/api/gh-wait', GITHUB_WORKFLOW: 'w'.repeat(150), GITHUB_JOB: 'j'.repeat(150), GITHUB_RUN_ATTEMPT: '' } })
  const f = fakeFetch()
  assert.equal(await reportWait(env, { counter: null, untilMs: NOW, secondary: true }, { fetchImpl: f.fetchImpl }), 'sent')
  assert.equal(f.calls[0].url, 'http://localhost:9/api/gh-wait')
  const body = JSON.parse(f.calls[0].init.body)
  assert.equal(body.workflow.length, 100)
  assert.equal(body.job.length, 100)
  assert.equal(body.counter, null)
  assert.equal(body.secondary, true)
  assert.equal(body.run_attempt, '1')
})

// ── R2: when nothing is sent ────────────────────────────────────────────────────────────────────────
test('R2 skipped with no fetch unless set up in a real CI job (and never inside a test runner)', async () => {
  const cases = {
    'GITHUB_ACTIONS not true': (e) => { e.GITHUB_ACTIONS = 'false' },
    'key file missing': (e) => { e.GH_WAIT_REPORT_FILE = join(dirname(e.GH_WAIT_REPORT_FILE), 'nope.key') },
    'key file empty': (e) => { writeFileSync(e.GH_WAIT_REPORT_FILE, '  \n') },
    'GH_WAIT_REPORT_FILE unset': (e) => { delete e.GH_WAIT_REPORT_FILE },
    'GH_WAIT_LEG unset': (e) => { delete e.GH_WAIT_LEG },
    'GITHUB_RUN_ID unset': (e) => { delete e.GITHUB_RUN_ID },
    'NODE_TEST_CONTEXT set': (e) => { e.NODE_TEST_CONTEXT = 'child-v8' },
    'VITEST set': (e) => { e.VITEST = 'true' },
  }
  for (const [name, change] of Object.entries(cases)) {
    const { env } = ciEnv()
    change(env)
    const f = fakeFetch()
    assert.equal(await reportWait(env, { counter: COUNTER, untilMs: NOW }, { fetchImpl: f.fetchImpl }), 'skipped', name)
    assert.equal(f.calls.length, 0, name)
  }
})

test('R2 the same wait reported again within 60 s is not sent twice; a later wait is', async () => {
  const { env, dir } = ciEnv()
  const f = fakeFetch()
  const deps = { fetchImpl: f.fetchImpl }
  assert.equal(await reportWait(env, { counter: COUNTER, untilMs: NOW }, deps), 'sent')
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'reported.json'), 'utf8')), { reply: NOW })
  assert.equal(await reportWait(env, { counter: COUNTER, untilMs: NOW + 30000 }, deps), 'already-reported')
  assert.equal(f.calls.length, 1)
  assert.equal(await reportWait(env, { counter: COUNTER, untilMs: NOW + 300000 }, deps), 'sent')
  assert.equal(f.calls.length, 2)
  // another job on the same runner keeps its own marker
  assert.equal(await reportWait({ ...env, GITHUB_JOB: 'other' }, { counter: COUNTER, untilMs: NOW + 300000 }, deps), 'sent')
  assert.equal(f.calls.length, 3)
})

test('R2b deriveWaitKey matches the status app vector and an HMAC computed here; writeReportKey writes it 0600', () => {
  assert.equal(WAIT_KEY_LABEL, 'gh-wait-report')
  assert.equal(deriveWaitKey('s'), SHARED_VECTOR)
  assert.equal(deriveWaitKey('s'), createHmac('sha256', 's').update('gh-wait-report').digest('hex'))
  const p = join(mkdtempSync(join(tmpdir(), 'gh-wait-key-')), 'report.key')
  assert.equal(writeReportKey(p, 's'), undefined)
  assert.equal(readFileSync(p, 'utf8'), SHARED_VECTOR)
  assert.equal(statSync(p).mode & 0o777, 0o600)
})

// ── R3: a failure never fails the job ───────────────────────────────────────────────────────────────
test('R3 a throwing, a 500 and a never-settling fetch → failed, one note, no throw, no key in the note', async () => {
  const cases = {
    throws: { fetchImpl: async () => { throw new Error('ECONNREFUSED') }, reason: /ECONNREFUSED/ },
    500: { fetchImpl: async () => new Response('no', { status: 500 }), reason: /HTTP 500/ },
    hangs: { fetchImpl: () => new Promise(() => {}), reason: /timeout/ },
  }
  for (const [name, c] of Object.entries(cases)) {
    const { env, dir } = ciEnv()
    const notes = []
    const t0 = Date.now()
    const r = await reportWait(env, { counter: COUNTER, untilMs: NOW }, { fetchImpl: c.fetchImpl, note: (l) => notes.push(l), timeoutMs: 50 })
    assert.equal(r, 'failed', name)
    assert.ok(Date.now() - t0 < 2000, `${name} took too long`)
    assert.equal(notes.length, 1, name)
    assert.match(notes[0], /^gh-wait: could not tell the status app about this wait \(/)
    assert.match(notes[0], c.reason, name)
    assert.ok(!notes[0].includes(KEY), `${name} leaked the key`)
    assert.ok(!existsSync(join(dir, 'reported.json')), `${name} marked a failed report as sent`)
  }
})

// ── R4: the three wait points report once per wait, after the line and before the sleep ──────────────
const REST_REFUSAL = 'gh: API rate limit exceeded for installation ID 1. (HTTP 403)\n'
const hdr403 = (reset) => [
  'HTTP/2.0 403 Forbidden',
  'X-Ratelimit-Limit: 5000', 'X-Ratelimit-Remaining: 0', `X-Ratelimit-Reset: ${reset}`,
  'X-Ratelimit-Resource: core', 'X-Ratelimit-Used: 5000', '', '{}',
].join('\n')

function eventLog() {
  const log = []
  let clock = NOW
  return {
    log,
    now: () => clock,
    sleep: async (ms) => { log.push('sleep'); clock += ms },
    writeErr: (s) => { if (/::warning::/.test(String(s))) log.push('line') },
    report: async (env, info) => { log.push('report'); log.reports = [...(log.reports || []), info] },
  }
}

async function driveStandin(refusals) {
  const ev = eventLog()
  let n = 0
  const exec = async (_cmd, a) => {
    if (a[1] === '-i') return { code: 1, stdout: hdr403(BASE + 300 + n * 600), stderr: REST_REFUSAL }
    return n++ < refusals ? { code: 1, stdout: '', stderr: REST_REFUSAL } : { code: 0, stdout: 'ok', stderr: '' }
  }
  const code = await runGhWait({
    args: ['api', 'repos/o/r'], env: { GH_WAIT_REAL: '/x/gh', GH_WAIT_MAX_MIN: '60', GITHUB_REPOSITORY: 'o/r' },
    exec, sleep: ev.sleep, now: ev.now, writeOut: () => {}, writeErr: ev.writeErr, report: ev.report,
  })
  assert.equal(code, 0)
  return ev.log
}

async function driveOctokit(refusals) {
  const ev = eventLog()
  const wraps = []
  const client = { hook: { wrap: (_name, fn) => wraps.push(fn) } }
  waitOnLimit(client, { sleep: ev.sleep, now: ev.now, env: { GH_WAIT_MAX_MIN: '60' }, writeErr: ev.writeErr, appendSummary: () => {}, report: ev.report })
  let n = 0
  const request = async () => {
    if (n++ < refusals) {
      const e = new Error('API rate limit exceeded')
      e.status = 403
      e.response = { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 300 + n * 600), 'x-ratelimit-resource': 'core' } }
      throw e
    }
    return { status: 200, headers: {}, data: { ok: 1 } }
  }
  const res = await wraps[0](request, { method: 'GET', url: '/repos/o/r' })
  assert.equal(res.status, 200)
  return ev.log
}

async function driveFetch(refusals) {
  const ev = eventLog()
  let n = 0
  const fetchImpl = async () => (n++ < refusals
    ? new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(BASE + 300 + n * 600), 'x-ratelimit-resource': 'core' } })
    : new Response('{}', { status: 200 }))
  const res = await waitingFetch('https://api.github.com/x', {}, { fetchImpl, sleep: ev.sleep, now: ev.now, env: { GH_WAIT_MAX_MIN: '60' }, writeErr: ev.writeErr, appendSummary: () => {}, report: ev.report })
  assert.equal(res.status, 200)
  return ev.log
}

for (const [name, drive] of Object.entries({ runGhWait: driveStandin, waitOnLimit: driveOctokit, waitingFetch: driveFetch })) {
  test(`R4 ${name} reports once per wait, after the limit line and before the sleep`, async () => {
    const one = await drive(1)
    assert.deepEqual([...one], ['line', 'report', 'sleep'])
    assert.equal(one.reports[0].counter?.resource, 'core')
    assert.equal(typeof one.reports[0].untilMs, 'number')
    assert.equal(one.reports[0].secondary, false)
    const two = await drive(2)
    assert.deepEqual([...two], ['line', 'report', 'sleep', 'line', 'report', 'sleep'])
  })
}

// ── R5: corpus — every gh-wait step passes the secret; the action stores only the derived key ────────
const WF = join(ROOT, '.github/workflows')
const STEP = /^(\s*)(- )?uses: \.\/\.github\/actions\/gh-wait\s*$/

test('R5 every gh-wait step carries report-key from STATUS_WEBHOOK_SECRET', () => {
  let steps = 0
  const missing = []
  for (const file of readdirSync(WF).filter((f) => f.endsWith('.yml'))) {
    const lines = readFileSync(join(WF, file), 'utf8').split('\n')
    lines.forEach((l, i) => {
      const m = l.match(STEP)
      if (!m) return
      steps++
      const ind = m[1].length + (m[2] ? 2 : 0)
      const block = []
      for (let j = i + 1; j < lines.length; j++) {
        const w = lines[j]
        if (w.trim() && w.length - w.trimStart().length < ind) break
        if (w.trim() && w.length - w.trimStart().length === ind && w.trim() !== 'with:') break
        block.push(w.trim())
      }
      if (!block.includes('report-key: ${{ secrets.STATUS_WEBHOOK_SECRET }}')) missing.push(`${file}:${i + 1}`)
    })
  }
  assert.ok(steps >= 47, `only ${steps} gh-wait steps found`)
  assert.deepEqual(missing, [])
})

test('R5 the called workflows get the secret through secrets: inherit, not a secrets: block', () => {
  for (const f of ['automerge-epic-subpr.yml', 'postmortem.yml', 'release-waiting.yml']) {
    const lines = readFileSync(join(WF, f), 'utf8').split('\n')
    const at = lines.findIndex((l) => /^\s*workflow_call:\s*$/.test(l))
    assert.ok(at >= 0, `${f} has workflow_call`)
    const ind = lines[at].length - lines[at].trimStart().length
    for (let j = at + 1; j < lines.length; j++) {
      const w = lines[j]
      if (!w.trim() || w.trim().startsWith('#')) continue
      if (w.length - w.trimStart().length <= ind) break
      assert.doesNotMatch(w, /^\s*secrets:/, `${f}:${j + 1}`)
    }
  }
  assert.match(readFileSync(join(ROOT, 'scripts/gh-wait.test.mjs'), 'utf8'), /delete e\.GH_WAIT_REPORT_FILE/)
})

function runAction(extraEnv) {
  const yml = readFileSync(join(ROOT, '.github/actions/gh-wait/action.yml'), 'utf8')
  assert.match(yml, /REPORT_KEY: \$\{\{ inputs\.report-key \}\}/)
  const script = yml.split('run: |\n')[1].split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n')
  const tmp = mkdtempSync(join(tmpdir(), 'gh-wait-action-report-'))
  const ENV = join(tmp, 'env'); const PATHF = join(tmp, 'path')
  writeFileSync(ENV, ''); writeFileSync(PATHF, '')
  execFileSync('bash', ['-c', script], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME || tmp, RUNNER_TEMP: tmp, GITHUB_WORKSPACE: ROOT, GITHUB_ENV: ENV, GITHUB_PATH: PATHF, MAX_MIN: '7', ...extraEnv },
    stdio: 'pipe',
  })
  return { tmp, envText: readFileSync(ENV, 'utf8'), keyFile: join(tmp, 'gh-wait/report.key') }
}

test('R5 the action writes only the derived key (0600), GH_WAIT_REPORT_FILE and a 16-hex GH_WAIT_LEG', () => {
  const secret = 'test-secret-4920'
  const r = runAction({ REPORT_KEY: secret })
  assert.equal(readFileSync(r.keyFile, 'utf8'), deriveWaitKey(secret))
  assert.equal(statSync(r.keyFile).mode & 0o777, 0o600)
  assert.match(r.envText, new RegExp(`^GH_WAIT_REPORT_FILE=${r.keyFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'))
  assert.match(r.envText, /^GH_WAIT_LEG=[0-9a-f]{16}$/m)
  assert.ok(!r.envText.includes(secret), 'secret written to $GITHUB_ENV')
  assert.ok(!r.envText.includes(deriveWaitKey(secret)), 'derived key written to $GITHUB_ENV')

  const preset = runAction({ REPORT_KEY: secret, GH_WAIT_LEG: 'fedcba9876543210' })
  assert.doesNotMatch(preset.envText, /GH_WAIT_LEG=/)
  assert.match(preset.envText, /^GH_WAIT_REPORT_FILE=/m)

  const off = runAction({ REPORT_KEY: '' })
  assert.ok(!existsSync(off.keyFile))
  assert.doesNotMatch(off.envText, /GH_WAIT_REPORT_FILE|GH_WAIT_LEG/)
})
