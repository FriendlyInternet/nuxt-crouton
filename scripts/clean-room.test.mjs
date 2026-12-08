// Tests for scripts/clean-room.mjs (#3394) — the pure helpers behind the clean-room job.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildScript, compareIntegrities, lockIntegrities, parseCommands, tarballIntegrity } from './clean-room.mjs'

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@fyit/crouton-core':
        specifier: ^0.1.0
        version: 0.1.0(vue@3.5.0)

packages:

  '@babel/core@7.26.0':
    resolution: {integrity: sha512-babel==}
    engines: {node: '>=6.9.0'}

  '@fyit/crouton-auth@0.1.0':
    resolution: {integrity: sha512-AUTH+/==, tarball: http://localhost:4873/@fyit/crouton-auth/-/crouton-auth-0.1.0.tgz}

  '@fyit/crouton-core@0.1.0':
    resolution: {integrity: sha512-CORE==}
    peerDependencies:
      vue: ^3.5.0

  vue@3.5.0:
    resolution: {integrity: sha512-vue==}

snapshots:

  '@fyit/crouton-ghost@0.1.0':
    resolution: {integrity: sha512-GHOST==}
`

// covers: T1
test('tarballIntegrity gives the sha512 string pnpm writes into a lockfile', () => {
  // sha512('hello') in base64, precomputed
  assert.equal(
    tarballIntegrity(Buffer.from('hello')),
    'sha512-m3HSJL1i83hdltRq0+o9czGb+8KJDKra4t/3JRlnPKcjI8PZm6XBHXx6zG4UuMXaDEZjR1wuXDre9G9zvN7AQw==',
  )
})

// covers: T2
test('lockIntegrities pulls every @fyit entry from the packages section and ignores the rest', () => {
  const m = lockIntegrities(LOCK)
  assert.deepEqual([...m], [
    ['@fyit/crouton-auth@0.1.0', 'sha512-AUTH+/=='],
    ['@fyit/crouton-core@0.1.0', 'sha512-CORE=='],
  ])
  assert.equal(lockIntegrities('lockfileVersion: \'9.0\'\n\npackages:\n\n  vue@3.5.0:\n    resolution: {integrity: sha512-vue==}\n').size, 0)
  assert.equal(lockIntegrities('').size, 0)
})

// covers: T3
test('compareIntegrities: ok per match, names mismatch and unknown packages, zero entries is a problem', () => {
  const manifest = [
    { name: '@fyit/crouton-auth', version: '0.1.0', integrity: 'sha512-AUTH+/==' },
    { name: '@fyit/crouton-core', version: '0.1.0', integrity: 'sha512-OTHER==' },
  ]
  const lock = new Map([
    ['@fyit/crouton-auth@0.1.0', 'sha512-AUTH+/=='],
    ['@fyit/crouton-core@0.1.0', 'sha512-CORE=='],
    ['@fyit/crouton-pages@0.1.0', 'sha512-PAGES=='],
  ])
  const r = compareIntegrities(lock, manifest)
  assert.deepEqual(r.ok, ['@fyit/crouton-auth 0.1.0 — local ✓'])
  assert.equal(r.problems.length, 2)
  assert.match(r.problems[0], /^@fyit\/crouton-core 0\.1\.0 — integrity/)
  assert.match(r.problems[1], /^@fyit\/crouton-pages 0\.1\.0 — not in the packed manifest/)

  const empty = compareIntegrities(new Map(), manifest)
  assert.deepEqual(empty.ok, [])
  assert.equal(empty.problems.length, 1)
  assert.match(empty.problems[0], /no @fyit/)
})

// covers: T4
test('parseCommands drops comments and blanks, keeps order; the shipped command file is init/cd/install', () => {
  assert.deepEqual(parseCommands('# c\n\n  a b \n#x\nc\n'), ['a b', 'c'])
  const shipped = parseCommands(readFileSync(new URL('./clean-room/commands.txt', import.meta.url), 'utf8'))
  assert.deepEqual(shipped, ['npx -y @fyit/crouton-cli init my-site --site', 'cd my-site', 'pnpm install'])
  assert.ok(!shipped.some(c => /pnpm dev/.test(c)))
})

test('lockIntegrities keeps an @fyit entry with no sha512 integrity, and compareIntegrities names it as a problem', () => {
  const lock = lockIntegrities(`packages:

  '@fyit/crouton-auth@0.1.0':
    resolution: {tarball: http://localhost:4873/@fyit/crouton-auth/-/crouton-auth-0.1.0.tgz}

  '@fyit/crouton-core@0.1.0':
    resolution: {integrity: sha512-CORE==}
`)
  assert.deepEqual([...lock], [['@fyit/crouton-auth@0.1.0', null], ['@fyit/crouton-core@0.1.0', 'sha512-CORE==']])
  const r = compareIntegrities(lock, [
    { name: '@fyit/crouton-auth', version: '0.1.0', integrity: 'sha512-AUTH==' },
    { name: '@fyit/crouton-core', version: '0.1.0', integrity: 'sha512-CORE==' }
  ])
  assert.deepEqual(r.ok, ['@fyit/crouton-core 0.1.0 — local ✓'])
  assert.equal(r.problems.length, 1)
  assert.match(r.problems[0], /^@fyit\/crouton-auth 0\.1\.0 — no sha512 integrity/)
})

test('buildScript runs every command under set -euo pipefail and records the final folder', () => {
  const s = buildScript(['cd my-site', 'echo "it\'s"'], '/tmp/x dir')
  assert.match(s, /^#!\/usr\/bin\/env bash\nset -euo pipefail\ntrap /)
  assert.ok(s.includes(`CR_LINE=1; CR_CMD='cd my-site'\n`))
  assert.ok(s.includes(`CR_LINE=2; CR_CMD='echo "it'\\''s"'\n`))
  assert.ok(s.indexOf('cd my-site') < s.indexOf('pwd >'))
  assert.ok(s.trimEnd().endsWith(`pwd > '/tmp/x dir'`))
})

// ---- Through the CLI, the way .github/workflows/clean-room.yml runs it ----

const CLI = fileURLToPath(new URL('./clean-room.mjs', import.meta.url))
const REG = 'http://localhost:4873/'
const STORE = '/tmp/clean-store'

/** Run `node scripts/clean-room.mjs ...args` → { code, out, err }. */
function runCli(args, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => {
      out += d
    })
    p.stderr.on('data', (d) => {
      err += d
    })
    p.on('close', code => resolve({ code, out, err }))
  })
}

/**
 * An app folder with a pnpm-lock.yaml and a manifest, plus a stand-in `pnpm` on PATH that answers
 * `config get registry` / `store path` with the values given — the only two pnpm calls verify makes.
 */
function verifyFixture({ lock, manifest, registry = REG, store = `${STORE}/v10` }) {
  const root = mkdtempSync(join(tmpdir(), 'clean-room-test-'))
  const app = join(root, 'my-site')
  const bin = join(root, 'bin')
  mkdirSync(app)
  mkdirSync(bin)
  writeFileSync(join(app, 'pnpm-lock.yaml'), lock)
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest))
  const pnpm = join(bin, 'pnpm')
  writeFileSync(pnpm, `#!/bin/sh\ncase "$1 $2" in\n  "config get") echo '${registry}' ;;\n  "store path") echo '${store}' ;;\n  *) exit 3 ;;\nesac\n`)
  chmodSync(pnpm, 0o755)
  return {
    args: ['verify', app, join(root, 'manifest.json')],
    env: { PATH: `${bin}${delimiter}${process.env.PATH}`, CLEAN_ROOM_REGISTRY: REG, CLEAN_ROOM_STORE: STORE }
  }
}

const GOOD_MANIFEST = [
  { name: '@fyit/crouton-auth', version: '0.1.0', integrity: 'sha512-AUTH+/==' },
  { name: '@fyit/crouton-core', version: '0.1.0', integrity: 'sha512-CORE==' }
]

const skipWin = process.platform === 'win32' ? 'stand-in pnpm is a sh script' : false

test('CLI verify: exits 0 and prints one local ✓ line per package when everything is ours', { skip: skipWin }, async () => {
  const f = verifyFixture({ lock: LOCK, manifest: GOOD_MANIFEST })
  const r = await runCli(f.args, f.env)
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /registry: http:\/\/localhost:4873\/ — local ✓/)
  assert.match(r.out, /store: \/tmp\/clean-store\/v10 — clean ✓/)
  assert.match(r.out, /@fyit\/crouton-auth 0\.1\.0 — local ✓/)
  assert.match(r.out, /@fyit\/crouton-core 0\.1\.0 — local ✓/)
  assert.match(r.out, /2 @fyit packages installed from our tarballs/)
})

test('CLI verify: a lock entry with no integrity fails the job and names the package', { skip: skipWin }, async () => {
  const lock = LOCK.replace(
    '{integrity: sha512-AUTH+/==, tarball: http://localhost:4873/@fyit/crouton-auth/-/crouton-auth-0.1.0.tgz}',
    '{tarball: http://localhost:4873/@fyit/crouton-auth/-/crouton-auth-0.1.0.tgz}'
  )
  const f = verifyFixture({ lock, manifest: GOOD_MANIFEST })
  const r = await runCli(f.args, f.env)
  assert.equal(r.code, 1)
  assert.match(r.err, /::error::@fyit\/crouton-auth 0\.1\.0 — no sha512 integrity/)
})

test('CLI verify: a package that is not our tarball fails the job and names it', { skip: skipWin }, async () => {
  const f = verifyFixture({ lock: LOCK, manifest: [GOOD_MANIFEST[0], { ...GOOD_MANIFEST[1], integrity: 'sha512-OTHER==' }] })
  const r = await runCli(f.args, f.env)
  assert.equal(r.code, 1)
  assert.match(r.err, /::error::@fyit\/crouton-core 0\.1\.0 — integrity sha512-CORE== differs/)
})

test('CLI verify: a lockfile with none of our packages fails the job', { skip: skipWin }, async () => {
  const f = verifyFixture({ lock: 'lockfileVersion: \'9.0\'\n\npackages:\n\n  vue@3.5.0:\n    resolution: {integrity: sha512-vue==}\n', manifest: GOOD_MANIFEST })
  const r = await runCli(f.args, f.env)
  assert.equal(r.code, 1)
  assert.match(r.err, /::error::no @fyit\/\* entries/)
})

test('CLI verify: the public registry or a reused store fails the job', { skip: skipWin }, async () => {
  const reg = verifyFixture({ lock: LOCK, manifest: GOOD_MANIFEST, registry: 'https://registry.npmjs.org/' })
  const r1 = await runCli(reg.args, reg.env)
  assert.equal(r1.code, 1)
  assert.match(r1.err, /::error::clean-room used registry https:\/\/registry\.npmjs\.org\//)

  const store = verifyFixture({ lock: LOCK, manifest: GOOD_MANIFEST, store: '/home/runner/.local/share/pnpm/store/v10' })
  const r2 = await runCli(store.args, store.env)
  assert.equal(r2.code, 1)
  assert.match(r2.err, /::error::clean-room used store \/home\/runner\/\.local/)
})

/** A local server: `/` → 200 with the home text, `/auth/login` → 200 without it, `/boom` → 500. */
async function withServer(fn) {
  const server = createServer((req, res) => {
    const [status, body] = req.url === '/'
      ? [200, '<p>friendlyintern.net</p>']
      : req.url === '/auth/login' ? [200, '<title>Something else</title>'] : [500, 'friendlyintern.net']
    res.writeHead(status)
    res.end(body)
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`)
  }
  finally {
    server.close()
  }
}

test('CLI page: exits 0 when the page answers with the status and the text', async () => {
  await withServer(async (base) => {
    const r = await runCli(['page', `${base}/`, '200', 'friendlyintern.net', '5'])
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /→ 200 \+ "friendlyintern\.net" ✓/)
  })
})

test('CLI page: fails the job when the text is missing, the status is wrong, or nothing answers', async () => {
  await withServer(async (base) => {
    const missing = await runCli(['page', `${base}/auth/login`, '200', '<title>Login</title>', '1'])
    assert.equal(missing.code, 1)
    assert.match(missing.err, /::error::page check failed: .*\/auth\/login expected 200\+"<title>Login<\/title>", got 200/)

    const status = await runCli(['page', `${base}/boom`, '200', 'friendlyintern.net', '1'])
    assert.equal(status.code, 1)
    assert.match(status.err, /got 500/)
  })
  const dead = await runCli(['page', 'http://127.0.0.1:1/', '200', 'x', '1'])
  assert.equal(dead.code, 1)
  assert.match(dead.err, /got no answer/)
})

test('the job runs verify and both page checks through this CLI, with nothing swallowing a failure', () => {
  const wf = readFileSync(new URL('../.github/workflows/clean-room.yml', import.meta.url), 'utf8')
  assert.match(wf, /CLEAN_ROOM_REGISTRY: http:\/\/localhost:4873\//)
  assert.match(wf, /CLEAN_ROOM_STORE: \$\{\{ runner\.temp \}\}\/clean-store/)
  assert.match(wf, /run: node scripts\/clean-room\.mjs verify "\$\(cat "\$RUNNER_TEMP\/clean-room-appdir"\)" "\$RUNNER_TEMP\/tgz\/manifest\.json"/)
  assert.match(wf, /node scripts\/clean-room\.mjs page http:\/\/localhost:3000\/ 200 'friendlyintern\.net' \d+/)
  assert.match(wf, /node scripts\/clean-room\.mjs page http:\/\/localhost:3000\/auth\/login 200 '<title>Login<\/title>' \d+/)
  assert.ok(!/continue-on-error/.test(wf), 'no step may continue on error')
  for (const line of wf.split('\n').filter(l => /clean-room\.mjs (?:verify|page)/.test(l)))
    assert.ok(!/\|\|\s*true/.test(line), `failure swallowed: ${line.trim()}`)
})
