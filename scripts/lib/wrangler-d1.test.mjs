/**
 * Regression for #1056 — a teardown re-run must be idempotent: an already-absent
 * Worker/D1/KV is "already gone", not a failure. The bug was that runWrangler's
 * thrown Error didn't carry wrangler's stderr, and the classifier missed the real
 * Cloudflare phrasings ("Couldn't find DB", "[code: 10007]").
 *
 *   node --test scripts/lib/wrangler-d1.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { isAlreadyGone, isUserTable, wranglerError, queryD1Args, dropTablesSql, redactLinks } from './wrangler-d1.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..', '..')
const libPath = join(here, 'wrangler-d1.mjs')

test('Worker already gone — the real CF phrasing (#1056)', () => {
  assert.equal(isAlreadyGone('This Worker does not exist on your account. [code: 10007]'), true)
  assert.equal(isAlreadyGone('wrangler exited with code 1: npx wrangler delete --name x\nThis Worker does not exist on your account. [code: 10007]'), true)
})

test('D1 already gone — the contraction the old regex missed (#1056)', () => {
  assert.equal(isAlreadyGone("Couldn't find DB with name 'three-demo-staging-db'"), true)
  assert.equal(isAlreadyGone('Could not find database'), true)
})

test('KV already gone', () => {
  assert.equal(isAlreadyGone('KV namespace not found'), true)
  assert.equal(isAlreadyGone('no such namespace'), true)
})

test('a genuine failure is NOT treated as already-gone', () => {
  assert.equal(isAlreadyGone('Authentication error [code: 10000]'), false)
  assert.equal(isAlreadyGone('A request to the Cloudflare API failed: 403 Forbidden'), false)
  assert.equal(isAlreadyGone('connect ETIMEDOUT'), false)
  assert.equal(isAlreadyGone(''), false)
  assert.equal(isAlreadyGone(undefined), false)
})

test('isUserTable skips SQLite/Cloudflare internals, keeps app tables (#3416)', () => {
  for (const n of ['_cf_KV', '_cf_METADATA', 'sqlite_sequence']) assert.equal(isUserTable(n), false, n)
  for (const n of ['user', 'auth_email_log', 'd1_migrations', 'bookings_bookings', 'xcfy_table', 'a_cf_b', 'cf_notes']) assert.equal(isUserTable(n), true, n)
})

test('wranglerError surfaces stdout JSON errors (stderr empty)', () => {
  const m = wranglerError({ status: 1, stderr: '', stdout: '{"error":{"text":"D1_ERROR: boom"}}' }, ['wrangler', 'd1'])
  assert.match(m, /D1_ERROR: boom/)
})

test('T7 — queryD1Args adds --config only when given (#4004)', () => {
  assert.deepEqual(queryD1Args('db', 'SELECT 1'), ['d1', 'execute', 'db', '--remote', '--json', '--command', 'SELECT 1'])
  assert.deepEqual(queryD1Args('db', 'SELECT 1', { config: 'w.json' }), ['d1', 'execute', 'db', '--remote', '--json', '--command', 'SELECT 1', '--config', 'w.json'])
})

test('dropTablesSql defers foreign keys and drops each table (#4004)', () => {
  assert.equal(dropTablesSql(['a', 'b']), 'PRAGMA defer_foreign_keys = TRUE;\nDROP TABLE IF EXISTS "a";\nDROP TABLE IF EXISTS "b";\n')
})

test('wranglerError keeps both streams; null on success', () => {
  const m = wranglerError({ status: 1, stderr: 'E-ERR', stdout: 'O-OUT' }, ['wrangler'])
  assert.match(m, /E-ERR/)
  assert.match(m, /O-OUT/)
  assert.equal(wranglerError({ status: 0, stderr: 'x', stdout: 'y' }, ['wrangler']), null)
})

// ── #6006 — a signed export link never reaches a (public) log ──

const EXPORT_LINE = 'You can also download your export from the following URL manually. This link will be valid for one hour: https://abc123.r2.cloudflarestorage.com/bucket/x.sql?X-Amz-Signature=deadbeef'
const ERR_LINE = 'err https://abc123.r2.cloudflarestorage.com/y?X-Amz-Signature=1'
const MARK = '@@RESULT@@'

/**
 * Run the REAL runWrangler in a child node process with a fake `npx` first on PATH, stdout piped
 * (not a terminal, as in CI). The fake prints FAKE_OUT on stdout, FAKE_ERR on stderr, exits FAKE_EXIT.
 */
function runWithFakeNpx({ out = '', err = '', exit = 0, capture = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'fake-npx-'))
  try {
    writeFileSync(join(dir, 'npx'), '#!/bin/sh\nprintf \'%s\\n\' "$FAKE_OUT"\nprintf \'%s\\n\' "$FAKE_ERR" >&2\nexit "$FAKE_EXIT"\n')
    chmodSync(join(dir, 'npx'), 0o755)
    const code = `import { runWrangler } from ${JSON.stringify(libPath)}
let out, msg
try { out = runWrangler(['d1', 'export', 'x'], { capture: ${capture} }) } catch (e) { msg = e?.message }
process.stdout.write('\\n${MARK}' + JSON.stringify({ msg, out }) + '\\n')`
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_OUT: out, FAKE_ERR: err, FAKE_EXIT: String(exit) }
    })
    const [printed, json] = res.stdout.split(MARK)
    return { printed: printed + res.stderr, result: JSON.parse(json) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const posixOnly = { skip: process.platform === 'win32' ? 'fake npx is a POSIX shell script' : false }

test('T1 — export link on stdout and stderr, exit 0: both replaced, rest kept (#6006)', posixOnly, () => {
  const { printed } = runWithFakeNpx({ out: EXPORT_LINE, err: ERR_LINE, exit: 0 })
  assert.equal(printed.split('[link removed]').length - 1, 2, printed)
  assert.doesNotMatch(printed, /cloudflarestorage\.com/)
  assert.match(printed, /You can also download your export/)
})

test('T2 — link printed and exit 1: neither the log nor the thrown message carries it (#6006)', posixOnly, () => {
  const { printed, result } = runWithFakeNpx({ out: EXPORT_LINE, err: ERR_LINE, exit: 1 })
  assert.ok(result.msg, 'runWrangler must throw on exit 1')
  for (const text of [printed, result.msg]) {
    assert.doesNotMatch(text, /cloudflarestorage\.com/)
    assert.doesNotMatch(text, /X-Amz-Signature/)
  }
})

test('T3 — already-gone still classified; capture return stays raw (#6006)', posixOnly, () => {
  const gone = runWithFakeNpx({ err: "Couldn't find DB with name 'x'", exit: 1 })
  assert.equal(isAlreadyGone(gone.result.msg), true, gone.result.msg)
  const raw = `[{"results":[]}]\n${EXPORT_LINE}`
  const cap = runWithFakeNpx({ out: raw, exit: 0, capture: true })
  assert.equal(cap.result.out, `${raw}\n`)
})

test('T4 — redactLinks removes only signed/storage links (#6006)', () => {
  for (const keep of ['https://dash.cloudflare.com/x?to=y', 'https://velo.pmcp.dev']) assert.equal(redactLinks(`see ${keep} now`), `see ${keep} now`)
  assert.equal(redactLinks('a https://a.r2.cloudflarestorage.com/b?X-Amz-Signature=c b'), 'a [link removed] b')
  assert.equal(redactLinks('https://s3.example.com/k?X-Amz-Signature=z'), '[link removed]')
  assert.equal(redactLinks('\x1b[90mvalid: https://a.r2.cloudflarestorage.com/b?q=1\x1b[39m'), '\x1b[90mvalid: [link removed]\x1b[39m')
  assert.equal(redactLinks(null), '')
  assert.equal(redactLinks(undefined), '')
})

const EXPORT_ARGS = /['"]d1['"]\s*,\s*['"]export['"]/
const SHELL_EXPORT = /\bwrangler\b.*\bd1\s+export\b/
const IMPORTS_RUN_WRANGLER = /import\s*\{[^}]*\brunWrangler\b[^}]*\}\s*from\s*['"]\.\/lib\/wrangler-d1\.mjs['"]/
const SPAWNS_WRANGLER = /\b(?:spawn|spawnSync|execSync|execFileSync|exec|execFile)\s*\(\s*['"`](?:npx|wrangler)\b/

/** Every place a `d1 export` could bypass runWrangler's redaction. Pure over { path, text }[]. */
function exportBypasses(files) {
  const hits = []
  for (const { path, text } of files) {
    if (/\.(ya?ml|sh)$|(^|\/)package\.json$/.test(path)) {
      text.split('\n').forEach((line, i) => { if (SHELL_EXPORT.test(line)) hits.push(`${path}:${i + 1}`) })
    } else if (/^scripts\/.*\.mjs$/.test(path) && !/\.test\.mjs$/.test(path) && EXPORT_ARGS.test(text)) {
      if (!IMPORTS_RUN_WRANGLER.test(text) || SPAWNS_WRANGLER.test(text)) hits.push(path)
    }
  }
  return hits
}

test('T5 — every d1 export goes through runWrangler (#6006)', () => {
  const ls = spawnSync('git', ['ls-files', '*.yml', '*.yaml', '*.sh', '*package.json', 'scripts/*.mjs'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const paths = ls.stdout.split('\n').filter(Boolean)
  assert.ok(paths.length > 10, 'git ls-files found the corpus')
  const files = paths.map(path => { try { return { path, text: readFileSync(join(repoRoot, path), 'utf8') } } catch { return null } }).filter(Boolean)
  assert.deepEqual(exportBypasses(files), [])
  const exporters = files.filter(f => /^scripts\/.*\.mjs$/.test(f.path) && !f.path.endsWith('.test.mjs') && EXPORT_ARGS.test(f.text)).map(f => f.path)
  assert.ok(exporters.includes('scripts/teardown-app.mjs') && exporters.includes('scripts/db-clone.mjs'), exporters.join(', '))

  // Planted examples: each bypass shape is reported.
  assert.deepEqual(exportBypasses([
    { path: '.github/workflows/x.yml', text: 'run: |\n  npx wrangler d1 export db --output a.sql' },
    { path: 'apps/a/package.json', text: '"backup": "wrangler d1 export db"' },
    { path: 'scripts/raw.mjs', text: "spawnSync('npx', ['wrangler', 'd1', 'export', db])" },
    { path: 'scripts/mixed.mjs', text: "import { runWrangler } from './lib/wrangler-d1.mjs'\nrunWrangler(['d1', 'export', db])\nexecSync('wrangler d1 list')" },
    { path: 'scripts/ok.mjs', text: "import { runWrangler } from './lib/wrangler-d1.mjs'\nrunWrangler(['d1', 'export', db])" },
    { path: 'scripts/x.test.mjs', text: "spawnSync('npx', ['wrangler', 'd1', 'export'])" }
  ]), ['.github/workflows/x.yml:2', 'apps/a/package.json:1', 'scripts/raw.mjs', 'scripts/mixed.mjs'])
})
