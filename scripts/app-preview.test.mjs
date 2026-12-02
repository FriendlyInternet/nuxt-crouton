// Contract for the `pnpm preview <app>` helpers (#1777) + the shared one-click
// URL builder. Run: node --test scripts/app-preview.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveApp, readLanding, findDevUrl, waitFor, seedCommand, devSpawnEnv } from './app-preview.mjs'
import { buildLoginUrl } from './seed-review-login.mjs'

test('resolveApp finds an app in either workspace, apps/ first', () => {
  const exists = p => ['apps/kassa/package.json', 'pocs/notes/package.json'].includes(p)
  assert.deepEqual(resolveApp('kassa', exists), { workspace: 'apps', dir: 'apps/kassa' })
  assert.deepEqual(resolveApp('notes', exists), { workspace: 'pocs', dir: 'pocs/notes' })
  assert.equal(resolveApp('nope', exists), null)
})

test('readLanding reads reviewLogin.landing, and is silent when absent or unreadable', () => {
  const withLanding = () => JSON.stringify({ reviewLogin: { landing: '/admin/test1/x' } })
  assert.equal(readLanding('apps/kassa', withLanding), '/admin/test1/x')
  assert.equal(readLanding('apps/velo', () => JSON.stringify({ stagingUrl: 'x' })), '')
  assert.equal(readLanding('apps/gone', () => { throw new Error('ENOENT') }), '')
})

test('#4141 seedCommand: test1 keeps db:seed; another team seeds it through crouton-seed --team', () => {
  assert.deepEqual(seedCommand('kassa', 'test1', { 'db:seed': 'pnpm db:seed:local' }), ['--filter', 'kassa', 'db:seed'])
  assert.deepEqual(seedCommand('kassa', 'kdm', { 'db:seed': 'pnpm db:seed:local', 'db:seed:local': 'crouton-seed --db kassa-db' }),
    ['--filter', 'kassa', 'exec', 'crouton-seed', '--db', 'kassa-db', '--team', 'kdm'])
  assert.deepEqual(seedCommand('b', 'kdm', { 'db:seed': 'crouton-seed --db b-db' }),
    ['--filter', 'b', 'exec', 'crouton-seed', '--db', 'b-db', '--team', 'kdm'])
  assert.deepEqual(seedCommand('x', 'kdm', { 'db:seed': 'node seed.mjs' }), ['--filter', 'x', 'db:seed', '--team', 'kdm'])
})

test('findDevUrl picks the localhost URL out of a Nuxt boot chunk', () => {
  assert.equal(findDevUrl('  ➜ Local:    http://localhost:3007/\n  ➜ Network: use --host'), 'http://localhost:3007')
  assert.equal(findDevUrl('ℹ Nuxt Icon server bundle mode is set to local'), null)
})

test('buildLoginUrl encodes the credentials — a bare + would decode as a space', () => {
  const url = buildLoginUrl({
    url: 'http://localhost:3007/',
    email: 'review+kassa-pr12@example.com',
    password: 'a+b c',
    landing: '/admin/test1/sales/events/vlaamsekermis'
  })
  const q = new URL(url).searchParams
  assert.equal(new URL(url).pathname, '/auth/login')
  assert.ok(!url.includes('review+kassa'), 'the + must be percent-encoded')
  // Round-trip is what matters: the app must read back exactly what we put in.
  assert.equal(q.get('email'), 'review+kassa-pr12@example.com')
  assert.equal(q.get('password'), 'a+b c')
  assert.equal(q.get('redirect'), '/admin/test1/sales/events/vlaamsekermis')
})

test('waitFor returns as soon as the check passes', async () => {
  let calls = 0
  const value = await waitFor(() => (++calls >= 3 ? 'ready' : null), { timeoutMs: 1000, intervalMs: 0 })
  assert.equal(value, 'ready')
  assert.equal(calls, 3)
})

test('waitFor gives up at the deadline and hands back the falsy value', async () => {
  // Injected clock: no real waiting, and the deadline is deterministic.
  let t = 0
  const value = await waitFor(() => false, {
    timeoutMs: 500,
    intervalMs: 100,
    now: () => t,
    sleep: async (ms) => { t += ms }
  })
  assert.equal(value, false)
  assert.ok(t >= 500, 'must not return before the timeout elapsed')
})

test('buildLoginUrl omits redirect when there is no landing path', () => {
  const url = buildLoginUrl({ url: 'https://kassa.pmcp.dev', email: 'a@b.c', password: 'p' })
  assert.equal(new URL(url).searchParams.get('redirect'), null)
})

// #4081 — a fresh runner has no auth secret; crouton-auth throws without one.
const noDotenv = () => { throw new Error('ENOENT') }

test('devSpawnEnv injects a fresh secret when neither env nor .env has one', () => {
  const env = { PATH: '/bin' }
  const a = devSpawnEnv(env, 'apps/velo', noDotenv)
  const b = devSpawnEnv(env, 'apps/velo', noDotenv)
  assert.match(a.BETTER_AUTH_SECRET, /^[0-9a-f]{64}$/)
  assert.ok(a.BETTER_AUTH_SECRET.length >= 32)
  assert.notEqual(a.BETTER_AUTH_SECRET, b.BETTER_AUTH_SECRET)
  assert.equal(a.PATH, '/bin')
  assert.deepEqual(env, { PATH: '/bin' }, 'input env is not mutated')
})

test('devSpawnEnv leaves env alone when the env already has a secret', () => {
  const env = { BETTER_AUTH_SECRET: 'mine' }
  assert.equal(devSpawnEnv(env, 'apps/velo', noDotenv), env)
})

test('devSpawnEnv leaves env alone when the app .env sets the secret', () => {
  const env = { PATH: '/bin' }
  const read = p => (p === 'apps/velo/.env' ? 'FOO=1\nBETTER_AUTH_SECRET=abc123\n' : noDotenv())
  assert.equal(devSpawnEnv(env, 'apps/velo', read), env)
})

test('devSpawnEnv injects when .env has an empty secret line, or is unreadable', () => {
  const empty = devSpawnEnv({}, 'apps/velo', () => 'BETTER_AUTH_SECRET=\nOTHER=1\n')
  assert.match(empty.BETTER_AUTH_SECRET, /^[0-9a-f]{64}$/)
  const unreadable = devSpawnEnv({}, 'apps/velo', noDotenv)
  assert.match(unreadable.BETTER_AUTH_SECRET, /^[0-9a-f]{64}$/)
  const emptyEnvVar = devSpawnEnv({ BETTER_AUTH_SECRET: '' }, 'apps/velo', noDotenv)
  assert.match(emptyEnvVar.BETTER_AUTH_SECRET, /^[0-9a-f]{64}$/)
})
