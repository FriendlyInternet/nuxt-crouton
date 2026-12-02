// End-to-end: run scripts/smoke-deployed.mjs itself against a local fake app and assert the
// exit code — the rule is "an endpoint the app uses that breaks makes the smoke fail" (#3077).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = resolve(dirname(fileURLToPath(import.meta.url)), 'smoke-deployed.mjs')
let server, url, dir
let syncStatus = 200
// sign-in fault injection (#3654): the next `signInFailures` sign-ins answer `signInFailStatus`
let signInFailures = 0
let signInFailStatus = 500
let signInFailBody = '{"code":"D1_ERROR"}'
let signInCount = 0
// two-block smoke.crud (#3977): every non-auth request is recorded; the booking POST status is injectable
let bookingStatus = 200
const seen = []
// empty get-session injection (#4744): the next `sessionEmptyFirst` reads answer `{}` with HTTP 200
let sessionEmptyFirst = 0
let sessionCount = 0

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'smoke-e2e-'))
  server = createServer((req, res) => {
    const send = (code, body, headers = {}) => { res.writeHead(code, headers); res.end(body) }
    if (req.url === '/api/auth/sign-in/email') {
      signInCount++
      if (signInFailures > 0) { signInFailures--; return send(signInFailStatus, signInFailBody) }
      return send(200, '{}', { 'set-cookie': 'sid=1; Path=/' })
    }
    if (req.url === '/api/auth/get-session') {
      sessionCount++
      if (sessionEmptyFirst > 0) { sessionEmptyFirst--; return send(200, '{}') }
      return send(200, JSON.stringify({ user: { id: 'u1' }, session: { activeOrganizationId: 't1' } }))
    }
    if (req.url === '/api/pkg/teams/t1/sync-status') return send(syncStatus, '{"ok":true}')
    const key = `${req.method} ${req.url}`
    seen.push(key)
    const crudRoutes = {
      'POST /api/teams/t1/things': () => send(200, '{"id":"r1"}'),
      'DELETE /api/teams/t1/things/r1': () => send(200, '{}'),
      'GET /api/teams/t1/bookings-emailtemplates': () => send(200, '[]'),
      'POST /api/crouton-bookings/teams/t1/customer-bookings-batch': () => bookingStatus === 200
        ? send(200, '{"success":true,"bookings":[{"id":"b1"}]}')
        : send(bookingStatus, '{"message":"D1 transaction"}'),
      'GET /api/teams/t1/bookings-bookings?ids=b1': () => send(200, '[{"id":"b1"}]'),
      'DELETE /api/teams/t1/bookings-bookings/b1': () => send(200, '{"success":true}'),
    }
    if (crudRoutes[key]) return crudRoutes[key]()
    send(404, '')
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${server.address().port}`
  writeFileSync(join(dir, 'm.json'), JSON.stringify({
    smoke: { reads: [{ path: '/api/pkg/teams/{teamId}/sync-status', expectIncludes: 'ok' }] },
  }))
  writeFileSync(join(dir, 'crud.json'), JSON.stringify({
    smoke: {
      crud: [
        { create: { path: '/api/teams/{teamId}/things', body: { t: 'smoke-{rand}' } }, delete: { path: '/api/teams/{teamId}/things/{id}' } },
        {
          name: 'booking',
          refuseIf: { path: '/api/teams/{teamId}/bookings-emailtemplates', find: { triggerType: 'booking_created', isActive: true } },
          create: { path: '/api/crouton-bookings/teams/{teamId}/customer-bookings-batch', body: { bookings: [{ id: 'smoke-{rand}' }] } },
          idFrom: 'bookings.0.id',
          read: { path: '/api/teams/{teamId}/bookings-bookings?ids={id}', expectIncludes: '{id}' },
          delete: { path: '/api/teams/{teamId}/bookings-bookings/{id}' },
        },
      ],
    },
  }))
})
after(() => server.close())

// async, not spawnSync: the fake server lives in this process and must keep answering
const run = (extra = []) => new Promise(done => execFile(process.execPath, [
  script, '--url', url, '--manifest', join(dir, 'm.json'), '--out', dir, '--app', 'e2e', ...extra,
], { timeout: 120000, env: { ...process.env, SMOKE_LOGIN_RETRY_DELAYS_MS: '10,10,10' } }, (err, stdout, stderr) => done({ status: err ? (err.code ?? 1) : 0, stdout, stderr })))

test('a read that returns 500 makes the smoke exit non-zero', async () => {
  syncStatus = 500
  const r = await run(['--email', 'a@b.c', '--password', 'x'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /sync-status.*HTTP 500/)
})

test('the same read returning 200 passes', async () => {
  syncStatus = 200
  const r = await run(['--email', 'a@b.c', '--password', 'x'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /reads \/api\/pkg\/teams\/t1\/sync-status → 200/)
})

const resetSignIn = (failures, status = 500) => {
  signInFailures = failures; signInFailStatus = status; signInCount = 0; syncStatus = 200
}

test('a sign-in that returns 500 once then 200 still passes (retried)', async () => {
  resetSignIn(1, 500)
  const r = await run(['--email', 'a@b.c', '--password', 'x'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /sign-in returned HTTP 500 — retrying in 0\.01s \(attempt 1\/4\)/)
  assert.equal(signInCount, 2)
})

test('a sign-in that always returns 500 fails with attempt count and body excerpt', async () => {
  resetSignIn(99, 500)
  const r = await run(['--email', 'a@b.c', '--password', 'x'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /login: sign-in returned HTTP 500 after 4 attempt\(s\)/)
  assert.match(r.stderr, /D1_ERROR/)
  assert.equal(signInCount, 4)
})

test('a 401 on sign-in is not retried', async () => {
  resetSignIn(99, 401)
  const r = await run(['--email', 'a@b.c', '--password', 'x'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /login: sign-in returned HTTP 401 after 1 attempt\(s\)/)
  assert.equal(signInCount, 1)
  resetSignIn(0)
})

// covers: T4
test('#4744 get-session answers {} once, then a user → retried, the empty answer logged with its status', async () => {
  resetSignIn(0)
  sessionEmptyFirst = 1; sessionCount = 0
  const r = await run(['--email', 'a@b.c', '--password', 'x'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /get-session attempt 1\/4: no user \(HTTP 200, body keys: none/)
  assert.match(r.stdout, /✓ login proof/)
  assert.ok(sessionCount >= 2, `get-session read ${sessionCount} time(s)`)
  sessionEmptyFirst = 0
})

test('reads declared but no login fails instead of silently skipping', async () => {
  const r = await run()
  assert.equal(r.status, 1)
  assert.match(r.stderr, /reads: declared but not logged in/)
})

const crudRun = () => run(['--email', 'a@b.c', '--password', 'x', '--manifest', join(dir, 'crud.json')])

// covers: T4
test('an array of smoke.crud blocks runs every block (booking 200 → exit 0)', async () => {
  resetSignIn(0); bookingStatus = 200; seen.length = 0
  const r = await crudRun()
  assert.equal(r.status, 0, r.stderr)
  assert.ok(seen.includes('POST /api/teams/t1/things'))
  assert.ok(seen.includes('DELETE /api/teams/t1/things/r1'))
  assert.ok(seen.includes('POST /api/crouton-bookings/teams/t1/customer-bookings-batch'))
  assert.ok(seen.includes('DELETE /api/teams/t1/bookings-bookings/b1'))
  assert.match(r.stdout, /crud\(booking\)\.create ok \(id=b1\)/)
  assert.match(r.stdout, /crud\(booking\)\.delete ok/)
})

// covers: T5
test('a booking create answering 500 (the #3968 shape) fails the smoke; the first block still cleaned up', async () => {
  resetSignIn(0); bookingStatus = 500; seen.length = 0
  const r = await crudRun()
  bookingStatus = 200
  assert.equal(r.status, 1)
  assert.match(r.stderr, /crud\(booking\)\.create: HTTP 500/)
  assert.ok(seen.includes('DELETE /api/teams/t1/things/r1'))
})

// covers: T7
test('velo\'s real manifest declares the booking smoke next to the pages block', () => {
  const cfg = JSON.parse(readFileSync(resolve(dirname(script), '..', 'apps/velo/deploy.config.json'), 'utf8'))
  const blocks = cfg.smoke.crud
  assert.ok(Array.isArray(blocks))
  const b = blocks.find(x => x.create?.path?.endsWith('/customer-bookings-batch'))
  assert.ok(b, 'booking block present')
  assert.ok(b.delete?.path)
  assert.ok(b.refuseIf?.path?.endsWith('/bookings-emailtemplates'))
  assert.equal(b.create.body.bookings[0].locationId, 'seed:bookings-location:test1:kayak-rental')
  assert.ok(blocks.some(x => x.create?.path?.endsWith('/pages-pages')), 'pages block still there')
})
