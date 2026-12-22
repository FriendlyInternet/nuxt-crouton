// Tests for scripts/clean-room.mjs (#3394) — the pure helpers behind the clean-room job.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildScript, checkColumns, checkRefusal, compareIntegrities, compareSteps, lockIntegrities, pageCommands, parseCommands, printedSteps, runCommands, tarballIntegrity } from './clean-room.mjs'

const PAGE_URL = new URL('../docs/content/1.getting-started/2.quick-start.md', import.meta.url)
const PAGE = fileURLToPath(PAGE_URL)
const RUN = ['npx -y @fyit/crouton-cli init my-site --site --owner-email you@example.com', 'cd my-site', 'pnpm install', 'pnpm db:generate']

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

// covers: T9
test('parseCommands drops comments and blanks, keeps order; the getting-started page runs init/cd/install/db:generate', () => {
  assert.deepEqual(parseCommands('# c\n\n  a b \n#x\nc\n'), ['a b', 'c'])
  const shipped = runCommands(pageCommands(readFileSync(PAGE_URL, 'utf8')))
  assert.deepEqual(shipped, RUN)
  assert.ok(!shipped.some(c => /pnpm dev/.test(c)))
})

// covers: T1
test('pageCommands: a page with no <!-- clean-room --> mark throws', () => {
  assert.throws(() => pageCommands('# Title\n\n```bash\nls\n```\n'), /no <!-- clean-room --> block/)
})

// covers: T1
test('pageCommands: two marked blocks throw', () => {
  const md = '<!-- clean-room -->\n```bash\nls\n```\n\n<!-- clean-room -->\n```bash\npwd\n```\n'
  assert.throws(() => pageCommands(md), /2 <!-- clean-room --> blocks/)
})

// covers: T1
test('pageCommands: a mark not followed by a code fence throws', () => {
  assert.throws(() => pageCommands('<!-- clean-room -->\n\nSome prose.\n\n```bash\nls\n```\n'), /not followed by a code block/)
})

// covers: T1
test('pageCommands on the real page gives all 5 lines; runCommands drops pnpm dev', () => {
  const all = pageCommands(readFileSync(PAGE_URL, 'utf8'))
  assert.deepEqual(all, [...RUN, 'pnpm dev'])
  assert.deepEqual(runCommands(all), RUN)
})

// covers: T1
test('CLI script: the real page gives a script with the init line and no pnpm dev', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'clean-room-script-')), 'clean-room.sh')
  const r = await runCli(['script', PAGE, out])
  assert.equal(r.code, 0, r.err)
  const s = readFileSync(out, 'utf8')
  assert.ok(s.includes('\nnpx -y @fyit/crouton-cli init my-site --site --owner-email you@example.com\n'))
  assert.ok(!s.split('\n').some(l => /^pnpm dev\b/.test(l)), 'pnpm dev must not be run by the script')
})

// covers: T1
test('CLI script: a page with no mark exits 1 with ::error::', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clean-room-script-'))
  const page = join(dir, 'page.md')
  writeFileSync(page, '# No block\n\n```bash\nls\n```\n')
  const r = await runCli(['script', page, join(dir, 'out.sh')])
  assert.equal(r.code, 1)
  assert.match(r.err, /::error::.*no <!-- clean-room --> block/)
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
      ? [200, '<p>friendlyinter.net</p>']
      : req.url === '/auth/login' ? [200, '<title>Something else</title>'] : [500, 'friendlyinter.net']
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
    const r = await runCli(['page', `${base}/`, '200', 'friendlyinter.net', '5'])
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /→ 200 \+ "friendlyinter\.net" ✓/)
  })
})

test('CLI page: fails the job when the text is missing, the status is wrong, or nothing answers', async () => {
  await withServer(async (base) => {
    const missing = await runCli(['page', `${base}/auth/login`, '200', '<title>Login</title>', '1'])
    assert.equal(missing.code, 1)
    assert.match(missing.err, /::error::page check failed: .*\/auth\/login expected 200\+"<title>Login<\/title>", got 200/)

    const status = await runCli(['page', `${base}/boom`, '200', 'friendlyinter.net', '1'])
    assert.equal(status.code, 1)
    assert.match(status.err, /got 500/)
  })
  const dead = await runCli(['page', 'http://127.0.0.1:1/', '200', 'x', '1'])
  assert.equal(dead.code, 1)
  assert.match(dead.err, /got no answer/)
})

// covers: T1
test('the job runs verify and both page checks through this CLI, with nothing swallowing a failure', () => {
  const wf = readFileSync(new URL('../.github/workflows/clean-room.yml', import.meta.url), 'utf8')
  assert.match(wf, /CLEAN_ROOM_REGISTRY: http:\/\/localhost:4873\//)
  assert.match(wf, /CLEAN_ROOM_STORE: \$\{\{ runner\.temp \}\}\/clean-store/)
  assert.match(wf, /run: node scripts\/clean-room\.mjs verify "\$\(cat "\$RUNNER_TEMP\/clean-room-appdir"\)" "\$RUNNER_TEMP\/tgz\/manifest\.json"/)
  assert.match(wf, /node scripts\/clean-room\.mjs page http:\/\/localhost:3000\/ 200 'friendlyinter\.net' \d+/)
  assert.match(wf, /node scripts\/clean-room\.mjs page http:\/\/localhost:3000\/auth\/login 200 '<title>Login<\/title>' \d+/)
  // covers: T9 — init's output is captured (pipefail so tee can't hide a failure), its printed
  // steps are compared with the getting-started page, and one user signs up after the page checks.
  assert.match(wf, /run: \|\n\s+set -o pipefail\n\s+test ! -e "\$RUNNER_TEMP\/clean-store"/)
  assert.ok(wf.includes('clean-room.sh" 2>&1 | tee "$RUNNER_TEMP/init.log"'))
  assert.ok(wf.includes('clean-room.mjs script docs/content/1.getting-started/2.quick-start.md "$RUNNER_TEMP/clean-room.sh"'))
  assert.ok(wf.includes('clean-room.mjs steps "$RUNNER_TEMP/init.log" docs/content/1.getting-started/2.quick-start.md'))
  const signupAt = wf.indexOf('node scripts/clean-room.mjs signup http://localhost:3000')
  assert.ok(signupAt > wf.indexOf('page http://localhost:3000/auth/login'), 'signup runs after the page checks')
  assert.ok(!/continue-on-error/.test(wf), 'no step may continue on error')
  // covers: T4 (#5542) — a collection is generated after sign-up, through this CLI.
  const generateLine = 'node scripts/clean-room.mjs generate "$(cat "$RUNNER_TEMP/clean-room-appdir")"'
  assert.ok(wf.includes(`run: ${generateLine}`), 'the workflow runs the generate check')
  assert.ok(wf.indexOf(generateLine) > signupAt, 'generate runs after signup')
  for (const line of wf.split('\n').filter(l => /clean-room\.mjs (?:verify|page|signup|steps|generate)/.test(l)))
    assert.ok(!/\|\|\s*true/.test(line), `failure swallowed: ${line.trim()}`)
})

// ---- init's printed steps vs the getting-started page (#4950) ----

// Verbatim from `crouton init my-site --site` (source run, plan comment on #4950), with colour codes.
const INIT_LOG = `[start] Step 2/4 — Generating collections from config...
  Step 3/4 — Migrations deferred

  \x1B[1mNext steps:\x1B[22m

  1.  cd my-site
  2.  pnpm install
  3.  Generate migrations (needed before first deploy):
        pnpm db:generate   # drizzle-kit writes server/db/migrations/** (resolves the schema — no Nuxt process)
  4.  pnpm dev

  Deploy:
  1.  pnpm cf:deploy
`

// main before the fix: generate threw, init said "no collections" and dropped the migration step.
const BROKEN_LOG = `  Next steps:

  1.  cd my-site
  2.  pnpm install
  3.  pnpm dev

  Deploy:
`

const SHIPPED = () => runCommands(pageCommands(readFileSync(PAGE_URL, 'utf8')))

// covers: T12
test('printedSteps reads the Next steps block: heading skipped, # comment dropped, colour stripped', () => {
  assert.deepEqual(printedSteps(INIT_LOG), ['cd my-site', 'pnpm install', 'pnpm db:generate', 'pnpm dev'])
  assert.deepEqual(printedSteps(BROKEN_LOG), ['cd my-site', 'pnpm install', 'pnpm dev'])
  assert.equal(printedSteps('[warn] something\nno block here\n'), null)
})

// covers: T12
test('compareSteps: the fixed init matches the shipped file; drift either way names the step', () => {
  assert.deepEqual(compareSteps(printedSteps(INIT_LOG), SHIPPED()), { ok: true, problems: [] })

  const broken = compareSteps(printedSteps(BROKEN_LOG), SHIPPED())
  assert.equal(broken.ok, false)
  assert.deepEqual(broken.problems, ['step 3: the page has "pnpm db:generate", init prints (nothing)'])

  const stale = compareSteps(printedSteps(INIT_LOG), ['npx -y @fyit/crouton-cli init my-site --site', 'cd my-site', 'pnpm install'])
  assert.equal(stale.ok, false)
  assert.deepEqual(stale.problems, ['step 3: init prints "pnpm db:generate", the page has (nothing)'])

  assert.equal(compareSteps(printedSteps(BROKEN_LOG), ['npx -y @fyit/crouton-cli init my-site --site', 'cd my-site', 'pnpm install']).ok, true)
})

// covers: T12
test('CLI steps: exits 0 on a match, 1 with ::error:: on a mismatch and on a missing block', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clean-room-steps-'))
  const commands = PAGE
  const write = (name, text) => {
    const p = join(dir, name)
    writeFileSync(p, text)
    return p
  }

  const ok = await runCli(['steps', write('ok.log', INIT_LOG), commands])
  assert.equal(ok.code, 0, ok.err)
  assert.match(ok.out, /printed steps match the getting-started page \(3 commands, pnpm dev left to Page checks\) ✓/)

  const bad = await runCli(['steps', write('bad.log', BROKEN_LOG), commands])
  assert.equal(bad.code, 1)
  assert.match(bad.err, /::error::step 3: the page has "pnpm db:generate", init prints \(nothing\)/)

  const none = await runCli(['steps', write('none.log', 'nothing printed\n'), commands])
  assert.equal(none.code, 1)
  assert.match(none.err, /::error::no "Next steps:" block in /)
})

// ---- signup (#4950) ----

/** A stand-in app: sign-up answers `signup`, team settings answers `site`; records the sign-up request. */
async function withAuthServer({ signup, site }, fn) {
  const seen = {}
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => {
      body += d
    })
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/api/auth/sign-up/email') {
        seen.signup = { headers: req.headers, body }
        res.writeHead(signup[0], { 'content-type': 'application/json', 'set-cookie': 'better-auth.session_token=abc; Path=/; HttpOnly' })
        res.end(signup[1])
      }
      else if (req.url === '/api/teams/test1/settings/site') {
        seen.site = { headers: req.headers }
        res.writeHead(site[0])
        res.end(site[1])
      }
      else {
        res.writeHead(404)
        res.end()
      }
    })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, seen)
  }
  finally {
    server.close()
  }
}

// covers: T3
test('CLI signup: an e-mail argument is the address it signs up with (#5192)', async () => {
  await withAuthServer({ signup: [200, '{"user":{"id":"u1"},"token":"t"}'], site: [404, 'not found'] }, async (base, seen) => {
    const r = await runCli(['signup', base, '5', 'you@example.com'])
    assert.equal(r.code, 0, r.err)
    assert.equal(JSON.parse(seen.signup.body).email, 'you@example.com')
  })
})

/** The address after `--owner-email` on the quick-start's clean-room init line. */
function pageOwnerEmail() {
  const init = pageCommands(readFileSync(PAGE, 'utf8')).find(c => /@fyit\/crouton-cli\b.*\binit\b/.test(c))
  const m = init && init.match(/--owner-email\s+(\S+)/)
  assert.ok(m, `the quick-start init line passes --owner-email: ${init}`)
  return m[1]
}

// covers: T3
test('the workflow signs up with the same owner e-mail the quick-start passes to --owner-email (#5192)', () => {
  const owner = pageOwnerEmail()
  const wf = readFileSync(new URL('../.github/workflows/clean-room.yml', import.meta.url), 'utf8')
  const line = wf.split('\n').find(l => l.includes('node scripts/clean-room.mjs signup http://localhost:3000'))
  assert.ok(line, 'the workflow has a signup line')
  assert.equal(line.trim().split(/\s+/).at(-1), owner)
})

// covers: T3
test('the quick-start sends the owner to the register form with the --owner-email address (#5192)', () => {
  const owner = pageOwnerEmail()
  const page = readFileSync(PAGE, 'utf8')
  assert.ok(page.includes(`/auth/register?email=${owner}`), 'the page links /auth/register?email=<owner>')
})

// covers: T8
test('CLI signup: exits 0 when sign-up gives a user and team settings answers 404; sends Origin + JSON', async () => {
  await withAuthServer({ signup: [200, '{"user":{"id":"u1"},"token":"t"}'], site: [404, 'not found'] }, async (base, seen) => {
    const r = await runCli(['signup', base, '5'])
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /sign-up ✓ \(clean-room-\d+@example\.com\)/)
    assert.match(r.out, /team settings → 404 ✓/)
    assert.equal(seen.signup.headers.origin, base)
    assert.match(seen.signup.headers['content-type'], /application\/json/)
    const sent = JSON.parse(seen.signup.body)
    assert.match(sent.email, /^clean-room-\d+@example\.com$/)
    assert.equal(typeof sent.password, 'string')
    assert.ok(sent.password.length >= 8)
    assert.match(seen.site.headers.cookie, /better-auth\.session_token=abc/)
  })
})

// covers: T8
test('CLI signup: a missing auth table (sign-up 500) fails the job with the body', async () => {
  await withAuthServer({ signup: [500, '{"message":"no such table: organization"}'], site: [200, '{}'] }, async (base) => {
    const r = await runCli(['signup', base, '5'])
    assert.equal(r.code, 1)
    assert.match(r.err, /::error::sign-up failed: 500 .*no such table: organization/)
  })
})

// ---- generate (#5542) ----

const GOOD_COLUMNS = `export const shopGoods = sqliteTable('shop_goods', {
  qty: integer('qty'),
  when: integer('when', { mode: 'timestamp' }),
  ok: integer('ok', { mode: 'boolean' }).$default(() => false),
})
`
const TEXT_COLUMNS = `export const shopGoods = sqliteTable('shop_goods', {
  qty: text('qty'),
  when: text('when'),
  ok: text('ok'),
})
`
const UNKNOWN_TYPE = 'Error: Error loading schema: Field "name" has unknown type "strng": allowed array, boolean, date'

// covers: T1
test('checkColumns: the right columns pass; text columns and a missing schema name each column', () => {
  assert.deepEqual(checkColumns(GOOD_COLUMNS), [])
  const bad = checkColumns(TEXT_COLUMNS)
  assert.equal(bad.length, 3)
  assert.match(bad[0], /^column qty: expected integer\('qty'\), got qty: text\('qty'\),$/)
  assert.match(bad[1], /^column when: .*got when: text\('when'\),$/)
  assert.match(bad[2], /^column ok: .*got ok: text\('ok'\),$/)
  const empty = checkColumns('')
  assert.equal(empty.length, 3)
  for (const p of empty) assert.match(p, /got no such column$/)
})

// covers: T2
test('checkRefusal: only a non-zero exit for the typo, writing nothing, passes', () => {
  assert.deepEqual(checkRefusal({ status: 1, output: `x\n${UNKNOWN_TYPE}\n`, wrote: false }), [])
  assert.deepEqual(checkRefusal({ status: 0, output: '', wrote: false }), ['a misspelled field type ("strng") was accepted'])
  const other = checkRefusal({ status: 1, output: 'No field types found', wrote: false })
  assert.equal(other.length, 1)
  assert.match(other[0], /^generate failed for another reason, not the typo: No field types found/)
  assert.deepEqual(checkRefusal({ status: 1, output: UNKNOWN_TYPE, wrote: true }), ['a refused collection still wrote layers/shop/collections/typos'])
})

/**
 * An app folder plus a stand-in `pnpm` that plays `pnpm exec crouton generate shop <c> --fields-file <f>`:
 * logs its args, copies the fields file, and for `goods` writes `schema` as schema.ts and exits
 * `goodsExit`; for `typos` prints `typosOut` and exits `typosExit` (writing nothing).
 */
function generateFixture({ schema = GOOD_COLUMNS, goodsExit = 0, typosExit = 1, typosOut = UNKNOWN_TYPE }) {
  const root = mkdtempSync(join(tmpdir(), 'clean-room-gen-'))
  const app = join(root, 'my-site')
  const bin = join(root, 'bin')
  mkdirSync(app)
  mkdirSync(bin)
  writeFileSync(join(root, 'schema.ts'), schema)
  writeFileSync(join(root, 'typos.out'), typosOut)
  const pnpm = join(bin, 'pnpm')
  writeFileSync(pnpm, `#!/bin/sh
echo "$*" >> "${root}/args.log"
cp "$7" "${root}/$5.fields.json"
if [ "$5" = goods ]; then
  mkdir -p layers/shop/collections/goods/server/database
  cp "${root}/schema.ts" layers/shop/collections/goods/server/database/schema.ts
  echo "Running database migration..."
  exit ${goodsExit}
fi
cat "${root}/typos.out" >&2
exit ${typosExit}
`)
  chmodSync(pnpm, 0o755)
  return { root, args: ['generate', app], env: { PATH: `${bin}${delimiter}${process.env.PATH}` } }
}

// covers: T3
test('CLI generate: right columns and a refused typo pass, through pnpm exec crouton', { skip: skipWin }, async () => {
  const f = generateFixture({})
  const r = await runCli(f.args, f.env)
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /generated shop\/goods: qty → integer, when → integer \(timestamp\), ok → integer \(boolean\) ✓/)
  assert.match(r.out, /misspelled type "strng" refused ✓/)
  const calls = readFileSync(join(f.root, 'args.log'), 'utf8').trim().split('\n')
  assert.equal(calls.length, 2)
  assert.match(calls[0], /^exec crouton generate shop goods --fields-file \S+goods\.json$/)
  assert.match(calls[1], /^exec crouton generate shop typos --fields-file \S+typos\.json$/)
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, 'goods.fields.json'), 'utf8')), { qty: { type: 'number' }, when: { type: 'date' }, ok: { type: 'boolean' } })
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, 'typos.fields.json'), 'utf8')), { name: { type: 'strng' } })
})

// covers: T3
test('CLI generate: text columns, an accepted typo, or a failing generate fail the job', { skip: skipWin }, async () => {
  const text = generateFixture({ schema: TEXT_COLUMNS })
  const t = await runCli(text.args, text.env)
  assert.equal(t.code, 1)
  assert.match(t.err, /::error::column qty/)

  const accepted = generateFixture({ typosExit: 0, typosOut: '' })
  const a = await runCli(accepted.args, accepted.env)
  assert.equal(a.code, 1)
  assert.match(a.err, /::error::.*was accepted/)

  const crashed = generateFixture({ goodsExit: 2 })
  const c = await runCli(crashed.args, crashed.env)
  assert.equal(c.code, 1)
  assert.match(c.err, /::error::generate shop goods exited 2/)
})

// covers: T8
test('CLI signup: team settings answering 500 fails the job', async () => {
  await withAuthServer({ signup: [200, '{"user":{"id":"u1"}}'], site: [500, 'no such table: organization'] }, async (base) => {
    const r = await runCli(['signup', base, '5'])
    assert.equal(r.code, 1)
    assert.match(r.err, /::error::team settings answered 500: no such table: organization/)
  })
})
