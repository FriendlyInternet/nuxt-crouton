/**
 * #3418 contract — the email-send probe.
 *
 *   node --test scripts/email-probe.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { probeOutcome, isEmailApp, probeMode, probeAddress, hasEmailKey, verdict, probeHeaders, probeUserSql } from './email-probe.mjs'

test('isEmailApp', () => {
  const velo = JSON.parse(readFileSync(new URL('../apps/velo/deploy.config.json', import.meta.url), 'utf8'))
  assert.equal(isEmailApp(velo), true)
  assert.equal(isEmailApp({ layerPackages: '@fyit/crouton-core' }), false)
  assert.equal(isEmailApp({}), false)
  assert.equal(isEmailApp({ layerPackages: '@fyit/crouton-core @fyit/crouton-email-extra' }), false)
})

test('probeMode', () => {
  assert.equal(probeMode({}), 'password-reset')
  assert.equal(probeMode({ emailProbe: 'magic-link' }), 'magic-link')
  assert.throws(() => probeMode({ emailProbe: 'carrier-pigeon' }))
})

test('probeAddress', () => {
  assert.equal(probeAddress('velo'), 'delivered+velo@resend.dev')
})

test('hasEmailKey', () => {
  assert.equal(hasEmailKey('[{"name":"NUXT_EMAIL_RESEND_API_KEY","type":"secret_text"}]'), true)
  assert.equal(hasEmailKey('[{"name":"RESEND_API_KEY"}]'), true)
  assert.equal(hasEmailKey('[{"name":"BETTER_AUTH_SECRET"}]'), false)
  assert.equal(hasEmailKey(''), false)
  assert.equal(hasEmailKey('not json'), false)
})

test('verdict', () => {
  const wrap = results => JSON.stringify([{ results, success: true }])
  assert.deepEqual(verdict(wrap([{ status: 'sent', error: null }])), { ok: true })
  assert.deepEqual(verdict(wrap([{ status: 'delivered', error: null }])), { ok: true })
  assert.deepEqual(verdict(wrap([{ status: 'failed', error: 'boom' }])), { ok: false, reason: 'boom' })
  assert.deepEqual(verdict(wrap([{ status: 'pending', error: null }])), { ok: false, reason: 'never confirmed' })
  assert.deepEqual(verdict(wrap([])), { ok: false, reason: 'no send recorded' })
})

// Workflow-shape rules: protect against the "probe silently skipped" ordering bug.
const wf = readFileSync(new URL('../.github/workflows/deploy-app.yml', import.meta.url), 'utf8')
const names = [...wf.matchAll(/^ {6}- name: (.+)$/gm)].map(m => ({ name: m[1].trim(), idx: m.index }))
const at = n => {
  const hit = names.findIndex(s => s.name.startsWith(n))
  assert.ok(hit >= 0, `step "${n}" missing`)
  return hit
}

test('step order: detect → key → probe, after all secret steps; gate last', () => {
  const detect = at('Email app? (crouton-email)')
  const key = at('Ensure email key on the Worker')
  const probe = at('Probe email send')
  assert.ok(detect < key && key < probe)
  for (const before of ['Ensure BETTER_AUTH_SECRET', 'Push status-app secrets']) assert.ok(at(before) < detect)
  // gate last — bar the job's GitHub call count step, which every gh-wait job ends with (#4776)
  assert.equal(names.at(-1).name, 'Save GitHub call count')
  assert.equal(at('Gate on email probe'), names.length - 2)
  assert.ok(!names.some(s => s.name.startsWith('Probe status magic-link send')))
  assert.ok(!wf.slice(0, names[detect].idx).includes('steps.email-app'))
})

test('gate fires on anything but pass (a skipped probe goes red)', () => {
  const g = wf.slice(names[at('Gate on email probe')].idx)
  assert.ok(g.includes(`fromJSON('["pass","skip","warn"]')`))
  assert.ok(g.includes('!contains('))
  assert.ok(!g.includes("== 'fail'"))
})

// #3437 — production checks the email key BEFORE the deploy and never sends.
const wfText = readFileSync(new URL('../.github/workflows/deploy-app.yml', import.meta.url), 'utf8')
function stepBlock(name) {
  const start = wfText.indexOf(`- name: ${name}`)
  assert.notEqual(start, -1, `step not found: ${name}`)
  const next = wfText.indexOf('\n      - name:', start + 1)
  return wfText.slice(start, next === -1 ? undefined : next)
}

test('production: key check runs before deploy; staging steps and send stay non-production', () => {
  const check = 'Require email key for production (before deploy)'
  const deploy = 'Deploy (build'
  assert.ok(wfText.indexOf(`- name: ${check}`) < wfText.indexOf(`- name: ${deploy}`), 'check must precede deploy')
  const blk = stepBlock(check)
  assert.ok(blk.includes("inputs.environment == 'production'"))
  assert.ok(blk.includes('email-key-check.mjs" before deploy.config.json'), 'calls the tested check (#3441)')
  assert.ok(!blk.includes('secret put NUXT') || !/\|\s*npx wrangler secret put/.test(blk), 'never pushes a key')
  assert.ok(stepBlock('Ensure email key on the Worker').includes("inputs.environment != 'production'"))
  assert.ok(stepBlock('Probe email send').includes("inputs.environment != 'production'"))
})

test('bundleHasEmailKey: key only in WORKER_SECRETS_JSON → deploy proceeds', async () => {
  // helper unit cases; the bundle-vs-Worker decision itself is tested in email-key-check.test.mjs (#3441)
  const { bundleHasEmailKey, hasEmailKey } = await import('./email-probe.mjs')
  assert.equal(bundleHasEmailKey('{"NUXT_EMAIL_RESEND_API_KEY":"x"}'), true)
  assert.equal(bundleHasEmailKey('{"OTHER":"x"}'), false)
  assert.equal(bundleHasEmailKey(''), false)
  assert.equal(bundleHasEmailKey('[1]'), false)
  assert.equal(hasEmailKey('[{"name":"NUXT_EMAIL_RESEND_API_KEY"}]'), true)
  assert.equal(hasEmailKey('[]'), false)
})

test('production: pre-deploy accepts bundle or Worker, post-sync confirms Worker', () => {
  const pre = stepBlock('Require email key for production (before deploy)')
  assert.ok(pre.includes('email-key-check.mjs" before') && pre.includes('WORKER_SECRETS_JSON'))
  const post = stepBlock('Confirm email key on the production Worker')
  assert.ok(post.includes("inputs.environment == 'production'") && post.includes('email-key-check.mjs" after'))
  assert.ok(wfText.indexOf('- name: Sync explicit Worker secrets') < wfText.indexOf('- name: Confirm email key on the production Worker'))
})

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { requestDecision, retryDelays, PROBE_RETRY_DELAYS_MS } from './email-probe.mjs'

test('#3497 requestDecision', () => {
  const d = (status, attempt = 1, threw = false) => requestDecision({ status, threw, attempt, maxAttempts: 3 })
  assert.equal(d(200), 'ok')
  assert.equal(d(422), 'ok')
  assert.equal(d(500), 'retry')
  assert.equal(d(503), 'retry')
  assert.equal(d(0, 1, true), 'retry')
  assert.equal(d(500, 3), 'give-up')
  assert.equal(d(400), 'give-up')
  assert.equal(d(403), 'give-up')
})

test('#3497 retry delays', () => {
  assert.ok(PROBE_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) <= 60000)
  assert.deepEqual(retryDelays({ EMAIL_PROBE_RETRY_DELAYS_MS: '0,0' }), [0, 0])
  assert.deepEqual(retryDelays({ EMAIL_PROBE_RETRY_DELAYS_MS: 'x,1' }), PROBE_RETRY_DELAYS_MS)
  assert.deepEqual(retryDelays({}), PROBE_RETRY_DELAYS_MS)
})

async function runSend(statuses) {
  let hits = 0
  const origins = []
  const server = createServer((req, res) => {
    req.resume()
    origins.push(req.headers.origin)
    // mimic better-auth: sec-fetch-* without Origin is refused
    if (req.headers['sec-fetch-mode'] && !req.headers.origin) {
      res.statusCode = 403
      return res.end('MISSING_OR_NULL_ORIGIN')
    }
    const code = statuses[Math.min(hits, statuses.length - 1)]
    hits++
    res.statusCode = code
    res.end(`body-${code}`)
  })
  await new Promise(r => server.listen(0, r))
  const url = `http://127.0.0.1:${server.address().port}/x`
  const child = spawn('node', [new URL('./email-probe.mjs', import.meta.url).pathname, 'send', url, '{}'], {
    env: { ...process.env, EMAIL_PROBE_RETRY_DELAYS_MS: '0,0,0' },
  })
  let out = ''
  child.stdout.on('data', d => (out += d))
  const code = await new Promise(r => child.on('close', r))
  const port = Number(new URL(url).port)
  server.close()
  return { code, hits, out, origins, port }
}

test('#3497 send end-to-end', async () => {
  const ok = await runSend([500, 500, 200])
  assert.equal(ok.code, 0)
  assert.equal(ok.hits, 3)
  const bad = await runSend([500])
  assert.equal(bad.code, 1)
  assert.match(bad.out, /body-500/)
  const four = await runSend([400])
  assert.equal(four.code, 1)
  assert.equal(four.hits, 1)
})

test('#3514 probeHeaders sets Origin to the target origin', () => {
  assert.deepEqual(probeHeaders('https://velo.pmcp.dev/api/auth/sign-up/email'), { 'Content-Type': 'application/json', Origin: 'https://velo.pmcp.dev' })
  assert.equal(probeHeaders('https://velo-pr-12.x.workers.dev/a/b').Origin, 'https://velo-pr-12.x.workers.dev')
  assert.equal(probeHeaders('http://127.0.0.1:1234/x').Origin, 'http://127.0.0.1:1234')
})

test('#3514 send carries Origin end-to-end', async () => {
  const r = await runSend([200])
  assert.equal(r.code, 0)
  assert.equal(r.origins[0], `http://127.0.0.1:${r.port}`)
})

// #3505 — a probed app must have a real sender, else crouton-email falls back to example.com.
import { senderVerdict, secretNamesOf } from './email-probe.mjs'
import { readdirSync, existsSync } from 'node:fs'

test('#3505 senderVerdict', () => {
  const v = (src, secretNames = []) => senderVerdict({ app: 'x', nuxtConfigSource: src, secretNames })
  const bad = { ok: false, reason: 'no sender address configured for x' }
  assert.deepEqual(v("runtimeConfig:{ email:{ from:'noreply@messages.friendlyinter.net' } }"), { ok: true })
  assert.deepEqual(v('runtimeConfig:{ foo: 1 }'), bad)
  assert.deepEqual(v("email:{ from:'noreply@example.com' }"), bad)
  assert.deepEqual(v("email:{ from:'a@mail.example.com' }"), bad)
  assert.deepEqual(v("email:{ from:'' }"), bad)
  assert.deepEqual(v("email:{ fromName:'Acme' }"), bad)
  assert.deepEqual(v("email:{ fromName:'Acme' }", ['NUXT_EMAIL_FROM']), { ok: true })
  assert.deepEqual(v("email:{ from:'x@notexample.com' }"), { ok: true })
})

test('#3505 every probed email app has a sender', () => {
  const root = new URL('../', import.meta.url).pathname
  let n = 0
  for (const dir of ['apps', 'pocs']) {
    for (const app of readdirSync(`${root}${dir}`)) {
      const cfg = `${root}${dir}/${app}/deploy.config.json`
      if (!existsSync(cfg) || !isEmailApp(JSON.parse(readFileSync(cfg, 'utf8')))) continue
      n++
      const src = readFileSync(`${root}${dir}/${app}/nuxt.config.ts`, 'utf8')
      const r = senderVerdict({ app, nuxtConfigSource: src, secretNames: ['NUXT_EMAIL_FROM'] })
      const own = senderVerdict({ app, nuxtConfigSource: src, secretNames: [] })
      // status gets its sender from the Worker secret; every other app must set it in config
      assert.equal(r.ok, true, `${app}: ${r.reason}`)
      if (app !== 'status') assert.equal(own.ok, true, `${app}: ${own.reason}`)
    }
  }
  assert.ok(n >= 4)
})

test('#3505 sender check runs before any send', () => {
  const b = stepBlock('Probe email send')
  const s = b.indexOf('email-probe.mjs" sender')
  const r = b.indexOf('email-probe.mjs" requests')
  assert.ok(s > 0 && r > s)
})

test('secretNamesOf', () => {
  assert.deepEqual(secretNamesOf('[{"name":"A"},{"name":"B"}]'), ['A', 'B'])
  assert.deepEqual(secretNamesOf(''), [])
  assert.deepEqual(secretNamesOf('not json'), [])
})

const Q = 'You have reached your daily email sending quota.'
test('#3586 probeOutcome', () => {
  const o = (kind, reason) => probeOutcome({ kind, reason })
  assert.equal(o('preview', undefined), 'skip')
  assert.equal(o('preview', Q), 'skip')
  assert.equal(o('staging', Q), 'warn')
  assert.equal(o('staging', 'no send recorded'), 'fail')
  assert.equal(o('staging', 'never confirmed'), 'fail')
  assert.equal(o('staging', 'Invalid API key'), 'fail')
  assert.equal(o('staging', 'sent'), 'pass')
  assert.equal(o('bogus', 'sent'), 'fail')
})

test('#3586 outcome CLI', () => {
  const run = (...a) => spawnSync('node', [new URL('./email-probe.mjs', import.meta.url).pathname, 'outcome', ...a], { encoding: 'utf8' })
  const w = run('staging', Q)
  assert.equal(w.stdout.trim(), 'warn')
  assert.equal(w.status, 0)
  assert.equal(run('preview').stdout.trim(), 'skip')
})

test('#3586 workflow wiring', () => {
  const b = stepBlock('Probe email send')
  assert.ok(b.includes('outcome "$KIND"') && b.includes('result=skip') && b.includes('::warning::'))
  assert.ok(b.indexOf('result=skip') < b.indexOf('wrangler'))
})

// #3972 — invite-only apps silently refuse the probe's sign-up, so the probe inserts its own user.
test('#3972 T1 probeUserSql: one idempotent, lower-cased insert; quotes refused', () => {
  const sql = probeUserSql('Delivered+Velo@resend.dev', 1_700_000_000_000)
  assert.ok(sql.startsWith('INSERT OR IGNORE INTO "user"'))
  assert.equal(sql.split(';').length, 1, 'exactly one statement')
  assert.ok(sql.includes("'email-probe:delivered+velo@resend.dev'"))
  assert.ok(sql.includes("'delivered+velo@resend.dev', 1, 1700000000, 1700000000"), 'emailVerified 1 + unix seconds')
  assert.ok(!sql.includes('Velo'))
  assert.throws(() => probeUserSql("x'@resend.dev"))
  assert.throws(() => probeUserSql(undefined))
  // the real CLI entry point the workflow calls
  const r = spawnSync(process.execPath, [new URL('./email-probe.mjs', import.meta.url).pathname, 'ensure-user-sql', 'delivered+velo@resend.dev'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.ok(r.stdout.trim().startsWith('INSERT OR IGNORE INTO "user"'))
  const bad = spawnSync(process.execPath, [new URL('./email-probe.mjs', import.meta.url).pathname, 'ensure-user-sql', "x'@resend.dev"], { encoding: 'utf8' })
  assert.notEqual(bad.status, 0)
})

test('#3972 T2 workflow ensures the probe user before the requests call', () => {
  const b = stepBlock('Probe email send')
  const ensure = b.indexOf('ensure-user-sql')
  assert.notEqual(ensure, -1, 'Probe email send must run ensure-user-sql')
  assert.ok(ensure < b.indexOf('requests "$MODE"'), 'ensure-user-sql must come before requests')
  assert.ok(b.slice(b.lastIndexOf('\n', ensure), ensure).includes('wrangler d1 execute DB --remote $TARGET'))
})
