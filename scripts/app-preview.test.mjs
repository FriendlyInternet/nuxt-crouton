// Contract for the `pnpm preview <app>` helpers (#1777) + the shared one-click
// URL builder. Run: node --test scripts/app-preview.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveApp, readLanding, findDevUrl, waitFor, seedCommand, devSpawnEnv, makeReadyProbe, isDbReady, planSteps, loginSummary, seedSummary, loginTeamFromOutput, packagesNeedingBuild } from './app-preview.mjs'
import { buildLoginUrl } from './seed-review-login.mjs'
// #6102: a namespace import, so a missing helper is a failing case, not a broken file.
import * as preview from './app-preview.mjs'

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

// A fake app tree: files keyed by path; a missing key reads as ENOENT.
function fakeReader(files) {
  return (p) => {
    if (!(p in files)) throw new Error(`ENOENT: ${p}`)
    return files[p]
  }
}
const CLI_PKG = JSON.stringify({ devDependencies: { '@fyit/crouton-cli': 'workspace:*' } })

// covers: T1
test('#6009 seedCommand: every team seeds through crouton-seed with the wrangler d1 name, no db:seed', () => {
  const pins = fakeReader({
    'pocs/pins/package.json': JSON.stringify({ scripts: {}, devDependencies: { '@fyit/crouton-cli': 'workspace:*' } }),
    'pocs/pins/wrangler.jsonc': '{\n  // comment\n  "d1_databases": [{ "binding": "DB", "database_name": "pins-db" }],\n}'
  })
  const pinsCmd = seedCommand('pins', 'test1', { dir: 'pocs/pins', read: pins })
  assert.deepEqual(pinsCmd, { argv: ['--filter', 'pins', 'exec', 'crouton-seed', '--db', 'pins-db', '--team', 'test1'] })
  assert.ok(!pinsCmd.argv.includes('db:seed'))

  const velo = fakeReader({
    'apps/velo/package.json': JSON.stringify({ scripts: { 'db:seed': 'crouton-seed --db velo-db' }, dependencies: { '@fyit/crouton-cli': 'workspace:*' } }),
    'apps/velo/deploy.config.json': JSON.stringify({ seed: true }),
    'apps/velo/wrangler.jsonc': JSON.stringify({ d1_databases: [{ database_name: 'velo-db' }], env: { staging: { d1_databases: [{ database_name: 'velo-staging-db' }] } } })
  })
  assert.deepEqual(seedCommand('velo', 'test1', { dir: 'apps/velo', read: velo }),
    { argv: ['--filter', 'velo', 'exec', 'crouton-seed', '--db', 'velo-db', '--team', 'test1'] })
})

// covers: T1
test('#6009 seedCommand: "seed": false opts out; no crouton-cli or no D1 database skips with the reason', () => {
  const optedOut = fakeReader({
    'pocs/x/deploy.config.json': JSON.stringify({ seed: false }),
    'pocs/x/package.json': CLI_PKG,
    'pocs/x/wrangler.jsonc': JSON.stringify({ d1_databases: [{ database_name: 'x-db' }] })
  })
  assert.deepEqual(seedCommand('x', 'test1', { dir: 'pocs/x', read: optedOut }), { skip: 'opted out' })

  const noCli = fakeReader({ 'pocs/x/package.json': JSON.stringify({ dependencies: {} }) })
  assert.deepEqual(seedCommand('x', 'test1', { dir: 'pocs/x', read: noCli }), { skip: 'no @fyit/crouton-cli dependency' })

  const noWrangler = fakeReader({ 'pocs/x/package.json': CLI_PKG })
  const a = seedCommand('x', 'test1', { dir: 'pocs/x', read: noWrangler })
  assert.equal(a.argv, undefined)
  assert.match(a.skip, /no D1 database/)
  assert.match(a.skip, /wrangler\.jsonc/)

  const noD1 = fakeReader({ 'pocs/x/package.json': CLI_PKG, 'pocs/x/wrangler.jsonc': JSON.stringify({ name: 'x' }) })
  assert.deepEqual(seedCommand('x', 'test1', { dir: 'pocs/x', read: noD1 }), { skip: 'no D1 database in wrangler.jsonc' })
})

// covers: T1
test('#6009 packagesNeedingBuild: a missing non-wildcard dist target needs a build; present or none does not', () => {
  const files = {
    './packages/devtools/package.json': JSON.stringify({ main: './dist/module.mjs', exports: { '.': { import: './dist/module.mjs', types: './dist/types.d.mts' } } }),
    './packages/core/package.json': JSON.stringify({ exports: { './*': './dist/*' }, main: './nuxt.config.ts' }),
    './packages/flow/package.json': JSON.stringify({ main: './nuxt.config.ts', scripts: { build: 'nuxi prepare' } }),
    './packages/mcp/package.json': JSON.stringify({ bin: { 'crouton-mcp': 'dist/index.js' } })
  }
  const readdir = () => ['devtools', 'core', 'flow', 'mcp', 'README.md']
  const read = fakeReader(files)

  const none = packagesNeedingBuild({ readdir, read, exists: () => false })
  assert.deepEqual(none.sort(), ['./packages/devtools/dist/module.mjs', './packages/devtools/dist/types.d.mts', './packages/mcp/dist/index.js'])
  assert.ok(!none.some(p => p.includes('/flow/') || p.includes('/core/')), 'a package with no dist target (or only wildcards) never forces a build')

  assert.deepEqual(packagesNeedingBuild({ readdir, read, exists: () => true }), [])
  const flowOnly = packagesNeedingBuild({ readdir: () => ['flow'], read, exists: () => false })
  assert.deepEqual(flowOnly, [], 'crouton-flow-like (build script, no dist target) counts as built')
})

// covers: T1
test('#6009 seedSummary + loginSummary: a skipped or failed seed says "no example content" with the reason', () => {
  assert.equal(seedSummary({ ok: true, team: 'test1' }), 'example content: loaded (team test1)')
  assert.match(seedSummary({ ok: false, reason: 'opted out' }), /no example content.*: opted out/)
  assert.match(seedSummary({ ok: false, reason: 'crouton-seed failed (exit 1)' }), /no example content.*crouton-seed failed \(exit 1\)/)
  assert.match(seedSummary({ notRun: true }), /not seeded this run \(--no-seed\)/)
  assert.doesNotMatch(seedSummary({ notRun: true }), /no example content/)

  const base = { dir: 'pocs/pins', devUrl: 'http://localhost:3000', loginUrl: 'http://localhost:3000/auth/login', landing: '', rerun: 'node x' }
  const seed = { ok: false, reason: 'no D1 database in wrangler.jsonc' }
  assert.match(loginSummary({ ...base, ok: true, seed }), /no example content.*no D1 database in wrangler\.jsonc/)
  assert.match(loginSummary({ ...base, ok: false, seed }), /no example content.*no D1 database in wrangler\.jsonc/)
})

// The real stdout lines of seed-review-login.mjs (run 52563305358 and its source).
const FALLBACK_OUT = [
  '[seed-review-login] signed up review+local@example.com',
  '[seed-review-login] created team "Review Team" (review-yzyys1)'
].join('\n')
const HAPPY_OUT = [
  '[seed-review-login] attached review+local@example.com to seeded team "test1" (seed:org:test1).',
  '[seed-review-login] set seeded team active for the session.'
].join('\n')
const SET_ACTIVE_FAILED_OUT = [
  '[seed-review-login] attached review+local@example.com to seeded team "test1" (seed:org:test1).',
  '[seed-review-login] created team "Review Team" (review-abc123)'
].join('\n')

// covers: T4
test('#6009 rule: a login that fell back to a new team is named in the summary, even when the seed loaded', () => {
  const base = { ok: true, dir: 'pocs/pins', devUrl: 'http://localhost:3000', loginUrl: 'http://localhost:3000/auth/login', landing: '', rerun: 'node x', expectedTeam: 'test1', seed: { ok: true, team: 'test1' } }

  const fallback = loginTeamFromOutput(FALLBACK_OUT, 'test1')
  assert.deepEqual(fallback, { team: 'Review Team', seeded: false })
  const fallbackSummary = loginSummary({ ...base, joined: fallback })
  assert.match(fallbackSummary, /example content: loaded/)
  assert.match(fallbackSummary, /new empty team "Review Team", not test1/)

  const happy = loginTeamFromOutput(HAPPY_OUT, 'test1')
  assert.deepEqual(happy, { team: 'test1', seeded: true })
  const happySummary = loginSummary({ ...base, joined: happy })
  assert.match(happySummary, /login team: test1/)
  assert.doesNotMatch(happySummary, /new empty team/)

  const setActiveFailed = loginTeamFromOutput(SET_ACTIVE_FAILED_OUT, 'test1')
  assert.deepEqual(setActiveFailed, { team: 'Review Team', seeded: false })
  assert.match(loginSummary({ ...base, joined: setActiveFailed }), /new empty team "Review Team", not test1/)

  assert.match(loginSummary({ ...base, joined: loginTeamFromOutput('', 'test1') }), /login team: unknown/)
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

// covers: T1
test('#4538 makeReadyProbe: a 503 is not ready; any other answer is; a fetch error is not', async () => {
  const statuses = [503, 503, 200]
  let calls = 0
  const fake = async (url, opts) => {
    assert.equal(url, 'http://localhost:3006')
    assert.equal(opts.redirect, 'manual')
    return { status: statuses[calls++] }
  }
  const ready = await waitFor(makeReadyProbe('http://localhost:3006', fake), { timeoutMs: 60_000, intervalMs: 500, sleep: async () => {} })
  assert.equal(ready, true)
  assert.equal(calls, 3)

  const answering = status => makeReadyProbe('http://x', async () => ({ status }))()
  assert.equal(await answering(302), true)
  assert.equal(await answering(500), true)
  assert.equal(await answering(503), false)
  assert.equal(await makeReadyProbe('http://x', async () => { throw new Error('ECONNREFUSED') })(), false)
})

// covers: T2
test('#4538 isDbReady: needs the file and a user table, and never creates the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-preview-db-'))
  try {
    const path = join(dir, 'sqlite.db')
    assert.equal(isDbReady(path), false)
    assert.equal(existsSync(path), false, 'the probe must not create the database')

    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
    const db = new DatabaseSync(path)
    db.exec('CREATE TABLE other (id INTEGER)')
    assert.equal(isDbReady(path), false)
    db.exec('CREATE TABLE user (id TEXT)')
    assert.equal(isDbReady(path), true)
    db.close()

    const junk = join(dir, 'junk.db')
    writeFileSync(junk, 'not a sqlite file at all, just text padding it out')
    assert.equal(isDbReady(junk), false)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// covers: T3
test('#4538 loginSummary: the one-click block only when the login was made', () => {
  const base = { dir: 'apps/velo', devUrl: 'http://localhost:3006', loginUrl: 'http://localhost:3006/auth/login?email=a', landing: '', rerun: 'node scripts/seed-review-login.mjs --url http://localhost:3006' }
  const failed = loginSummary({ ...base, ok: false })
  assert.doesNotMatch(failed, /One-click login/)
  assert.match(failed, /no review login was made/)
  assert.ok(failed.includes(base.rerun))
  const made = loginSummary({ ...base, ok: true })
  assert.match(made, /One-click login/)
  assert.ok(made.includes(base.loginUrl))
})

// covers: T4
test('#4538 planSteps gates the db wait, seed and login', () => {
  assert.deepEqual(planSteps({ ready: false, seed: true, login: true }), { waitDb: false, seed: false, login: false })
  assert.deepEqual(planSteps({ ready: true, dbReady: false, seed: true, login: true }), { waitDb: true, seed: false, login: false })
  assert.equal(planSteps({ ready: true, seed: false, login: false }).waitDb, false)
  assert.deepEqual(planSteps({ ready: true, dbReady: true, seed: false, login: true }), { waitDb: true, seed: false, login: true })
  assert.deepEqual(planSteps({ ready: true, dbReady: true, seed: true, login: true }), { waitDb: true, seed: true, login: true })
  assert.equal(planSteps({ ready: true, seed: false, login: true }).waitDb, true, 'not probed yet still asks for the db wait')
})

// ── #6102 --check: the verdict and its helpers (T2) ──

const SEEDED_LOGIN = { exitCode: 0, stdout: 'attached\nset seeded team active for the session.\n' }
const GOOD = { answered: true, status: 200, body: '<html>', logLines: [], dbReady: true, seed: { ok: true, team: 'test1' }, seedOptOut: false, login: SEEDED_LOGIN, expectedTeam: 'test1' }

test('#6102 T2 checkVerdict: all stages good → ok, no stage, no reason', () => {
  assert.deepEqual(preview.checkVerdict(GOOD), { ok: true, stage: null, reason: null })
})

test('#6102 T2 checkVerdict: never answered → boot', () => {
  const v = preview.checkVerdict({ ...GOOD, answered: false, status: undefined, body: undefined })
  assert.equal(v.ok, false)
  assert.equal(v.stage, 'boot')
  assert.equal(v.reason, 'never answered')
})

test('#6102 T2 checkVerdict: a 500 with a JSON { message } body → boot with that message', () => {
  const body = JSON.stringify({ statusCode: 500, message: "Cannot find module '/scripts/lib/cf-logs-core.mjs'" })
  const v = preview.checkVerdict({ ...GOOD, status: 500, body })
  assert.deepEqual(v, { ok: false, stage: 'boot', reason: "Cannot find module '/scripts/lib/cf-logs-core.mjs'" })
})

test('#6102 T2 checkVerdict: a nitro build-error line → boot, even with a 200', () => {
  const line = '[error] [nitro] RollupError: layers/site/server/api/public/pages/[slug].get.ts (2:0): "pagesPages" is not exported'
  const v = preview.checkVerdict({ ...GOOD, logLines: [line] })
  assert.equal(v.stage, 'boot')
  assert.equal(v.reason, line)
})

test('#6102 T2 checkVerdict: a Failed to apply migration line → migrations', () => {
  const line = 'Failed to apply migration 0003_add_role.sql'
  assert.deepEqual(preview.checkVerdict({ ...GOOD, logLines: [line] }), { ok: false, stage: 'migrations', reason: line })
  assert.equal(preview.checkVerdict({ ...GOOD, dbReady: false }).stage, 'migrations')
})

test('#6102 T2 checkVerdict: no content without an opt-out → seed; "seed": false is not a failure', () => {
  const v = preview.checkVerdict({ ...GOOD, seed: { ok: false, reason: 'crouton-seed failed (exit 1)' } })
  assert.deepEqual(v, { ok: false, stage: 'seed', reason: 'crouton-seed failed (exit 1)' })
  assert.equal(preview.checkVerdict({ ...GOOD, seed: { ok: false, reason: 'opted out' }, seedOptOut: true }).ok, true)
})

test('#6102 T2 checkVerdict: login exit 1 or another team → login', () => {
  assert.equal(preview.checkVerdict({ ...GOOD, login: { exitCode: 1, stdout: '' } }).stage, 'login')
  const other = preview.checkVerdict({ ...GOOD, login: { exitCode: 0, stdout: 'created team "x"\n' } })
  assert.equal(other.stage, 'login')
  assert.match(other.reason, /"x"/)
})

test('#6102 T2 isBuildErrorLine / isMigrationErrorLine match both nitro formats and nothing else', () => {
  assert.equal(preview.isBuildErrorLine('[error] [nitro] RollupError: x'), true)
  assert.equal(preview.isBuildErrorLine(' ERROR  [nitro] ERROR Cannot resolve'), true)
  assert.equal(preview.isBuildErrorLine('[nitro] ✔ Nuxt Nitro server built in 900ms'), false)
  assert.equal(preview.isMigrationErrorLine('Failed to apply migration 0001'), true)
  assert.equal(preview.isMigrationErrorLine('Applied migration 0001'), false)
})

test('#6102 T2 bootReason: JSON message, else last build-error line, else never answered', () => {
  assert.equal(preview.bootReason({ body: '{"message":"boom"}', logLines: [] }), 'boom')
  assert.equal(preview.bootReason({ body: '<html>', logLines: ['[error] [nitro] a', 'noise', '[error] [nitro] b'] }), '[error] [nitro] b')
  assert.equal(preview.bootReason({ body: undefined, logLines: [] }), 'never answered')
})

test('#6102 T2 localDbFiles returns only sqlite.db*', () => {
  const readdir = (p) => {
    assert.equal(p, 'pocs/x/.data/db')
    return ['sqlite.db', 'sqlite.db-wal', 'sqlite.db-shm', 'migrations', 'other.db']
  }
  assert.deepEqual(preview.localDbFiles('pocs/x', readdir), ['pocs/x/.data/db/sqlite.db', 'pocs/x/.data/db/sqlite.db-wal', 'pocs/x/.data/db/sqlite.db-shm'])
  assert.deepEqual(preview.localDbFiles('pocs/none', () => { throw new Error('ENOENT') }), [])
})

test('#6102 T2 resultLine prints exactly { app, ok, seconds, stage, reason }', () => {
  assert.deepEqual(JSON.parse(preview.resultLine({ app: 'notes', ok: true, seconds: 31, stage: null, reason: null })), { app: 'notes', ok: true, seconds: 31, stage: null, reason: null })
  const bad = JSON.parse(preview.resultLine({ app: 'status', ok: false, seconds: 82, stage: 'boot', reason: 'x', extra: 1 }))
  assert.deepEqual(Object.keys(bad), ['app', 'ok', 'seconds', 'stage', 'reason'])
  assert.equal(bad.stage, 'boot')
})
