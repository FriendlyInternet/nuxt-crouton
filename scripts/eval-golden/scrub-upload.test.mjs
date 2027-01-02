// Tests for scrub-upload.mjs — no key leaves the Model test set in an upload by accident (#5838).
// Every case runs the real CLI (the code path eval-golden-work.yml runs), with the key in the env.
// Run: node --test scripts/eval-golden/scrub-upload.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const CLI = join(HERE, 'scrub-upload.mjs')
const KEY = 'k3y-VALUE-abcdefghij' // 20 characters
const ENV = { ...process.env, REDACT_VARS: 'MODEL_KEY', MODEL_KEY: KEY }
const NO_KEY = { ...process.env, REDACT_VARS: 'MODEL_KEY', MODEL_KEY: '' }

const tmp = () => mkdtempSync(join(tmpdir(), 'scrub-upload-'))
const run = (args, env = ENV, cli = CLI) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env, cwd: ROOT })
const out = (r) => r.stdout + r.stderr

// covers: T2
test('scrub replaces a 20-character key value with [REDACTED:MODEL_KEY]', () => {
  assert.equal(KEY.length, 20)
  const d = tmp()
  mkdirSync(join(d, 'sub'))
  writeFileSync(join(d, 'sub', 'a.md'), `token is ${KEY} here\n`)
  const r = run(['scrub', d])
  assert.equal(r.status, 0, out(r))
  assert.equal(readFileSync(join(d, 'sub', 'a.md'), 'utf8'), 'token is [REDACTED:MODEL_KEY] here\n')
  assert.match(r.stdout, /scrubbed 1 value\(s\) in 1 of 1 file\(s\)/)
  assert.ok(!out(r).includes(KEY))
})

// covers: T2
test('scrub leaves a file with nothing to replace untouched (bytes and mtime)', () => {
  const d = tmp()
  const f = join(d, 'clean.txt')
  writeFileSync(f, 'nothing secret\n')
  const old = new Date('2020-01-01T00:00:00Z')
  utimesSync(f, old, old)
  const r = run(['scrub', d])
  assert.equal(r.status, 0, out(r))
  assert.equal(readFileSync(f, 'utf8'), 'nothing secret\n')
  assert.equal(statSync(f).mtimeMs, old.getTime())
})

// covers: T2
test('scrub ignores a value under 8 characters, and a missing folder is not an error', () => {
  const d = tmp()
  writeFileSync(join(d, 'a.txt'), 'short abc1234 value\n')
  const r = run(['scrub', d, join(d, 'does-not-exist')], { ...process.env, REDACT_VARS: 'MODEL_KEY', MODEL_KEY: 'abc1234' })
  assert.equal(r.status, 0, out(r))
  assert.equal(readFileSync(join(d, 'a.txt'), 'utf8'), 'short abc1234 value\n')
})

// covers: T2
test('assert: a clean folder exits 0 and prints the file and key counts', () => {
  const d = tmp()
  mkdirSync(join(d, 'x', 'y'), { recursive: true })
  writeFileSync(join(d, 'a.txt'), 'a\n')
  writeFileSync(join(d, 'x', 'b.txt'), 'b\n')
  writeFileSync(join(d, 'x', 'y', 'c.bin'), Buffer.from([0, 1, 2, 255]))
  // node_modules is skipped (the workflow deletes it before the scrub)
  mkdirSync(join(d, 'node_modules'))
  writeFileSync(join(d, 'node_modules', 'skip.txt'), 'skip\n')
  const r = run(['assert', '--key-expected', 'true', d, join(d, 'missing')])
  assert.equal(r.status, 0, out(r))
  assert.match(r.stdout, /^checked 3 files for 1 keys$/m)
})

// covers: T2
test('assert: a key value left in a text file, a binary file or a file name exits 1 and never prints it', () => {
  const cases = {
    text: (d) => writeFileSync(join(d, 'report.md'), `oops ${KEY}\n`),
    binary: (d) => writeFileSync(join(d, 'blob.bin'), Buffer.concat([Buffer.from([0, 255, 0]), Buffer.from(KEY), Buffer.from([7])])),
    name: (d) => writeFileSync(join(d, `file-${KEY}.txt`), 'clean\n'),
  }
  for (const [kind, make] of Object.entries(cases)) {
    const d = tmp()
    make(d)
    const r = run(['assert', '--key-expected', 'true', d])
    assert.equal(r.status, 1, `${kind}: ${out(r)}`)
    assert.ok(!out(r).includes(KEY), `${kind}: the output holds the key`)
    assert.match(out(r), /\[REDACTED:MODEL_KEY\]|holds the value of MODEL_KEY/, kind)
    if (kind === 'name') assert.ok(out(r).includes('file-[REDACTED:MODEL_KEY].txt'), out(r))
    if (kind === 'text') assert.ok(out(r).includes('report.md: holds the value of MODEL_KEY'), out(r))
    if (kind === 'binary') assert.ok(out(r).includes('blob.bin: holds the value of MODEL_KEY'), out(r))
  }
})

// covers: T2
test('assert: a symlink inside a path, or a path that is itself a symlink, exits 1', () => {
  const d = tmp()
  writeFileSync(join(d, 'real.txt'), 'x\n')
  symlinkSync('/etc/hostname', join(d, 'link'))
  const r = run(['assert', '--key-expected', 'true', d])
  assert.equal(r.status, 1, out(r))
  assert.match(r.stdout, /link: is a symlink/)

  const e = tmp()
  mkdirSync(join(e, 'target'))
  symlinkSync(join(e, 'target'), join(e, 'top'))
  const s = run(['assert', '--key-expected', 'true', join(e, 'top')])
  assert.equal(s.status, 1, out(s))
  assert.match(s.stdout, /top: is a symlink/)
})

// covers: T2
test('assert: a key expected but none in the env exits 1; none expected exits 0 with 0 keys', () => {
  const d = tmp()
  writeFileSync(join(d, 'a.txt'), 'a\n')
  const t = run(['assert', '--key-expected', 'true', d], NO_KEY)
  assert.equal(t.status, 1, out(t))
  assert.match(t.stdout, /nothing to check for/)
  const f = run(['assert', '--key-expected', 'false', d], NO_KEY)
  assert.equal(f.status, 0, out(f))
  assert.match(f.stdout, /^checked 1 files for 0 keys$/m)
  // a malformed --key-expected is refused, never read as false
  const bad = run(['assert', d], NO_KEY)
  assert.equal(bad.status, 1, out(bad))
})

// ── the test site's token (page-edit, #5972) ──
const SITE_TOKEN = 'site-tok-0123456789abcdef'
const SITE_ENV = { ...process.env, REDACT_VARS: 'MODEL_KEY,SITE_TOKEN', MODEL_KEY: KEY, SITE_TOKEN }

// covers: T4
test('a site-out file holding the site token is scrubbed; left in, the assert fails without printing it', () => {
  const d = tmp()
  const f = join(d, 'site-out', 'pages.json')
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, `{"error":"save_page about: Bearer ${SITE_TOKEN}"}\n`)
  const left = run(['assert', '--key-expected', 'true', join(d, 'site-out')], SITE_ENV)
  assert.equal(left.status, 1, out(left))
  assert.ok(out(left).includes('pages.json: holds the value of SITE_TOKEN'), out(left))
  assert.ok(!out(left).includes(SITE_TOKEN))
  const s = run(['scrub', join(d, 'site-out')], SITE_ENV)
  assert.equal(s.status, 0, out(s))
  assert.equal(readFileSync(f, 'utf8'), '{"error":"save_page about: Bearer [REDACTED:SITE_TOKEN]"}\n')
  const a = run(['assert', '--key-expected', 'true', join(d, 'site-out')], SITE_ENV)
  assert.equal(a.status, 0, out(a))
  assert.match(a.stdout, /^checked 1 files for 2 keys$/m)
})

// covers: T4
test('--key-expected true with only SITE_TOKEN set and no MODEL_KEY exits 1', () => {
  const d = tmp()
  writeFileSync(join(d, 'a.txt'), 'a\n')
  const r = run(['assert', '--key-expected', 'true', d], { ...process.env, REDACT_VARS: 'MODEL_KEY,SITE_TOKEN', MODEL_KEY: '', SITE_TOKEN })
  assert.equal(r.status, 1, out(r))
  assert.match(r.stdout, /nothing to check for: MODEL_KEY was expected but is not in the env/)
  // no model (key not expected): the site token alone is checked and passes
  const f = run(['assert', '--key-expected', 'false', d], { ...process.env, REDACT_VARS: 'MODEL_KEY,SITE_TOKEN', MODEL_KEY: '', SITE_TOKEN })
  assert.equal(f.status, 0, out(f))
  assert.match(f.stdout, /^checked 1 files for 1 keys$/m)
})

// covers: T2 — the real "Stash the helper scripts" block, run as the workflow runs it
test('the stash step lays the scripts out so scrub-upload.mjs runs from the stash', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/eval-golden-work.yml'), 'utf8')
  const m = wf.match(/\n {6}- name: Stash the helper scripts\n {8}run: \|\n((?: {10}.*\n)+)/)
  assert.ok(m, 'no Stash the helper scripts run block in eval-golden-work.yml')
  const script = m[1].replace(/^ {10}/gm, '')
  const temp = tmp()
  const b = spawnSync('bash', ['-euo', 'pipefail', '-c', script], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, RUNNER_TEMP: temp } })
  assert.equal(b.status, 0, b.stderr)
  const stashed = join(temp, 'eg', 'scripts', 'eval-golden', 'scrub-upload.mjs')
  assert.ok(existsSync(stashed), 'scrub-upload.mjs not stashed at eg/scripts/eval-golden/')
  assert.ok(existsSync(join(temp, 'eg', 'scripts', 'pi-session-redact.mjs')), 'pi-session-redact.mjs not stashed at eg/scripts/')
  for (const f of ['dispatch.mjs', 'tasks.mjs', 'bridge-pin.mjs', 'pins.json', 'site-sign-in.mjs', 'site-export.mjs', 'page-edit.seed.json',
    'layout-visitor.seed.json', 'layout-staff.seed.json', 'layout-reception.seed.json', 'block-changes.mjs']) assert.ok(existsSync(join(temp, 'eg', f)), `${f} not stashed flat`)
  // the work job's `site` step runs dispatch.mjs from the stash and names a seed that is there (#6018)
  const site = spawnSync(process.execPath, ['dispatch.mjs', 'site', '--task', 'layout-staff'], { encoding: 'utf8', cwd: join(temp, 'eg') })
  assert.equal(site.status, 0, site.stderr)
  assert.ok(existsSync(join(temp, 'eg', site.stdout.match(/^seed=(.+)$/m)[1])), 'the seed the site step names is not in the stash')
  // site-export.mjs runs from the stash: its ./site-sign-in.mjs import resolves there (#5972)
  const se = spawnSync(process.execPath, [join(temp, 'eg', 'site-export.mjs'), '--site-file', join(temp, 'none.json'), '--out', join(temp, 'p.json')], { encoding: 'utf8' })
  assert.equal(se.status, 0, se.stderr)
  assert.match(readFileSync(join(temp, 'p.json'), 'utf8'), /sign-in: /)
  // runs from there: the ../pi-session-redact.mjs import resolves inside the stash
  const d = tmp()
  writeFileSync(join(d, 'a.txt'), `x ${KEY}\n`)
  const s = run(['scrub', d], ENV, stashed)
  assert.equal(s.status, 0, out(s))
  const a = run(['assert', '--key-expected', 'true', d], ENV, stashed)
  assert.equal(a.status, 0, out(a))
  assert.match(a.stdout, /checked 1 files for 1 keys/)
})
