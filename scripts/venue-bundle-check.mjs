#!/usr/bin/env node
// Venue-bundle check (#5844) — start the kassa node-server bundle the way a venue
// box does: from a folder that is NOT the checkout.
//
// The old checks started it inside the repo, where the build machine's absolute
// `.data` path and the parent `node_modules` both resolve — so a bundle that
// could not start anywhere else passed. This copies `apps/kassa/.output` to a
// temp folder, moves `apps/kassa/.data` aside (always restored), and checks:
//   a) every relative import in server/**/*.mjs (outside node_modules) exists
//   b) output/server/migrate.mjs runs twice; the second run applies 0
//   c) the server starts and /auth/login answers 200 within 30 s
//   d) a sign-up answers 200 and its row lands in the TEMP folder's database
//   e) that account (marked verified) signs in, makes a team, and
//      /admin/<team>/sales/devices answers 200
//   f) the blob storage dir baked into the bundle is relative
//   g) a second copy from its own temp folder, set up from install.sh --dry-run's
//      unit and a claimed device.env, pairs with the first and syncs (menu, PIN,
//      orders online/offline, no sign-up, live price, no accounts) — #5905,
//      scripts/lib/venue-two-copies.mjs
// Every part runs; all failures are listed (with the server log) before exit 1.
//
// No top-level npm import: `@libsql/client` is loaded from the copied bundle, and
// the import scan is a pure function tested in venue-bundle-check.test.mjs.
//
//   node scripts/venue-bundle-check.mjs [--output apps/kassa/.output]
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkTwoCopies, cleanEnv, freePort, startBundle, stopBundle } from './lib/venue-two-copies.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// ── A tokenizer just good enough to tell code from strings, comments,
// templates and regex literals. Tokens: { t: 'str'|'tpl'|'regex'|'word'|'punc', v }.

const REGEX_AFTER_WORD = /^(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/
const NON_CODE = new Set(['str', 'tpl', 'regex'])

function regexAllowed(out) {
  const p = out[out.length - 1]
  if (!p) return true
  if (NON_CODE.has(p.t)) return false
  if (p.t === 'word') return REGEX_AFTER_WORD.test(p.v)
  return !/^[)\]}]$/.test(p.v)
}

/** Skip whitespace and comments; true when something was skipped. */
function skipTrivia(s) {
  const c = s.src[s.i], d = s.src[s.i + 1]
  if (/\s/.test(c)) { s.i++; return true }
  if (c === '/' && d === '/') {
    const e = s.src.indexOf('\n', s.i)
    s.i = e < 0 ? s.src.length : e
    return true
  }
  if (c === '/' && d === '*') {
    const e = s.src.indexOf('*/', s.i + 2)
    s.i = e < 0 ? s.src.length : e + 2
    return true
  }
  return false
}

function readString(s) {
  const q = s.src[s.i++]
  let v = ''
  while (s.i < s.src.length && s.src[s.i] !== q && s.src[s.i] !== '\n') {
    if (s.src[s.i] === '\\') { v += s.src[s.i + 1]; s.i += 2 } else v += s.src[s.i++]
  }
  s.i++
  s.out.push({ t: 'str', v })
}

/** Read template text from just after ` (or after the } closing a ${…}). */
function readTemplate(s) {
  let v = ''
  while (s.i < s.src.length) {
    const c = s.src[s.i]
    if (c === '\\') { v += s.src.slice(s.i, s.i + 2); s.i += 2; continue }
    if (c === '`') { s.i++; break }
    if (c === '$' && s.src[s.i + 1] === '{') { s.i += 2; s.braces.push('tpl'); break }
    v += c; s.i++
  }
  s.out.push({ t: 'tpl', v })
}

function readRegex(s) {
  s.i++
  let inClass = false
  while (s.i < s.src.length && s.src[s.i] !== '\n') {
    const d = s.src[s.i++]
    if (d === '\\') s.i++
    else if (d === '[' || d === ']') inClass = d === '['
    else if (d === '/' && !inClass) break
  }
  while (/[a-z]/i.test(s.src[s.i] ?? '')) s.i++
  s.out.push({ t: 'regex', v: '' })
}

function readWord(s) {
  const m = /^[\w$]+/.exec(s.src.slice(s.i, s.i + 256))
  s.i += m[0].length
  s.out.push({ t: 'word', v: m[0] })
}

function readBrace(s) {
  const c = s.src[s.i++]
  if (c === '{') { s.braces.push('code'); s.out.push({ t: 'punc', v: c }); return }
  if (s.braces.pop() === 'tpl') { readTemplate(s); return }
  s.out.push({ t: 'punc', v: c })
}

function readToken(s) {
  const c = s.src[s.i]
  if (c === '"' || c === "'") return readString(s)
  if (c === '`') { s.i++; return readTemplate(s) }
  if (c === '{' || c === '}') return readBrace(s)
  if (c === '/' && regexAllowed(s.out)) return readRegex(s)
  if (/[\w$]/.test(c)) return readWord(s)
  s.out.push({ t: 'punc', v: c }); s.i++
}

function tokenize(src) {
  const s = { src, i: 0, out: [], braces: [] }
  while (s.i < src.length) {
    if (!skipTrivia(s)) readToken(s)
  }
  return s.out
}

/** The specifier a token run starting at k imports, or null. */
function specifierAt(toks, k) {
  const a = toks[k], b = toks[k + 1]
  if (a.t !== 'word' || !b) return null
  if ((a.v === 'from' || a.v === 'import') && b.t === 'str') return b.v
  if (a.v === 'import' && b.v === '(' && toks[k + 2]?.t === 'str') return toks[k + 2].v
  return null
}

/** Module specifiers of static imports/exports and `import('…')` in one source. */
export function importSpecifiers(source) {
  const toks = tokenize(source)
  return toks.map((_, k) => specifierAt(toks, k)).filter(v => v !== null)
}

/**
 * Pure: every relative import that points to a file that doesn't exist.
 * @param {{ path: string, source: string }[]} files
 * @param {(p: string) => boolean} exists
 * @returns {{ file: string, spec: string, resolved: string }[]}
 */
export function findMissingRelativeImports(files, exists) {
  const missing = []
  for (const { path, source } of files) {
    for (const spec of importSpecifiers(source)) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) continue
      const resolved = resolve(dirname(path), spec.split(/[?#]/)[0])
      if (!exists(resolved)) missing.push({ file: path, spec, resolved })
    }
  }
  return missing
}

// ── The check itself ────────────────────────────────────────────────────────

function walkMjs(dir, { skipNodeModules }) {
  const files = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory() && !(skipNodeModules && e.name === 'node_modules')) files.push(...walkMjs(p, { skipNodeModules }))
    else if (e.name.endsWith('.mjs')) files.push(p)
  }
  return files
}

function makeReport() {
  const failures = []
  return {
    failures,
    fail: (what) => { failures.push(what); console.log(`  ❌ ${what}`) },
    pass: (what) => console.log(`  ✅ ${what}`)
  }
}

/** Move the build machine's data aside so an absolute build path can't pass. */
function moveDataAside() {
  const data = join(ROOT, 'apps/kassa/.data')
  const aside = join(ROOT, 'apps/kassa/.data.venue-check-aside')
  let moved = false
  if (existsSync(data)) { renameSync(data, aside); moved = true; console.log(`moved ${data} aside`) }
  return () => { if (moved && !existsSync(data)) { renameSync(aside, data); moved = false } }
}

function checkImports(ctx, r) {
  const files = walkMjs(join(ctx.out, 'server'), { skipNodeModules: true })
    .map(p => ({ path: p, source: readFileSync(p, 'utf8') }))
  const missing = findMissingRelativeImports(files, existsSync)
  for (const m of missing) r.fail(`missing import: ${m.file.slice(ctx.out.length + 1)} -> ${m.spec}`)
  if (!missing.length) r.pass(`a) ${files.length} server files, 0 missing relative imports`)
}

function checkMigrate(ctx, r) {
  const migrator = join(ctx.out, 'server/migrate.mjs')
  if (!existsSync(migrator)) {
    r.fail('b) no output/server/migrate.mjs — copy apps/kassa/deploy/migrate.mjs into .output/server/ after the build')
    return
  }
  const runs = [1, 2].map(() => spawnSync(process.execPath, [migrator], { cwd: ctx.tmp, encoding: 'utf8' }))
  runs.forEach((x, k) => console.log(`  migrate run ${k + 1} (exit ${x.status}): ${(x.stdout + x.stderr).trim()}`))
  const [first, second] = runs.map(x => x.status === 0 ? /applied (\d+)/.exec(x.stdout)?.[1] : undefined)
  if (!(Number(first) >= 1)) r.fail(`b) first migrate run did not apply migrations (exit ${runs[0].status})`)
  else if (second !== '0') r.fail(`b) second migrate run applied ${second ?? '?'} (expected 0, exit ${runs[1].status})`)
  else r.pass(`b) migrated: applied ${first}, then 0`)
}

/** c) start the online copy; the port is picked once, so g) can restart it on the same one and folder. */
async function startServer(ctx, r) {
  ctx.port ??= await freePort()
  ctx.origin = `http://127.0.0.1:${ctx.port}`
  const env = {
    ...cleanEnv(process.env),
    NITRO_PORT: String(ctx.port),
    NITRO_HOST: '127.0.0.1',
    BETTER_AUTH_SECRET: 'venue-check',
    BETTER_AUTH_URL: ctx.origin,
    // The online copy plays Cloudflare, which has no drainer: its own would fail the Pi's empty mirror jobs and stamp the heartbeat itself (#6020).
    CROUTON_PRINTING_DRAINER: '0'
  }
  ctx.server = await startBundle({ out: ctx.out, cwd: ctx.tmp, port: ctx.port, env, onLog: (d) => { ctx.log += d } })
  if (ctx.server) { r.pass('c) server started from the temp folder, /auth/login 200'); return true }
  r.fail('c) /auth/login did not answer 200 within 30 s (see the online log)')
  return false
}

const postJson = (ctx, path, body, cookie) => fetch(`${ctx.origin}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: ctx.origin, ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body)
})
const excerpt = async res => `${res.status}: ${(await res.text()).slice(0, 200)}`

/** d) sign-up lands in the temp DB; returns an open DB client, or null. */
async function checkSignUp(ctx, r, account) {
  const su = await postJson(ctx, '/api/auth/sign-up/email', { ...account, name: 'Venue Check' })
  const clientPath = join(ctx.out, 'server/node_modules/@libsql/client/lib-esm/node.js')
  const dbPath = join(ctx.tmp, '.data/db/sqlite.db')
  const problem = su.status !== 200 ? `sign-up answered ${await excerpt(su)}`
    : !existsSync(clientPath) ? `no @libsql/client in the bundle (${clientPath})`
    : !existsSync(dbPath) ? `no database at ${dbPath}` : null
  if (problem) { r.fail(`d) ${problem}`); return null }
  const { createClient } = await import(pathToFileURL(clientPath).href)
  const client = createClient({ url: pathToFileURL(dbPath).href })
  const rows = await client.execute({ sql: 'select count(*) as n from user where email = ?', args: [account.email] })
  const n = Number(rows.rows[0].n)
  if (n === 1) r.pass('d) sign-up 200, row in the temp folder\'s database')
  else r.fail(`d) sign-up answered 200 but ${n} rows for it in ${dbPath}`)
  return client
}

/** e) verified account → sign in → team → devices page; the team for g), or null. */
async function checkTeamFlow(ctx, r, account, client) {
  await client.execute({ sql: 'update user set emailVerified = 1 where email = ?', args: [account.email] })
  client.close()
  const si = await postJson(ctx, '/api/auth/sign-in/email', account)
  const cookie = si.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  if (si.status !== 200 || !cookie) return failNull(r, `e) sign-in answered ${si.status}${cookie ? '' : ' (no session cookie)'}`)
  const slug = 'venue-check'
  const org = await postJson(ctx, '/api/auth/organization/create', { name: 'Venue Check', slug }, cookie)
  if (org.status !== 200) return failNull(r, `e) organization/create answered ${await excerpt(org)}`)
  const teamId = (await org.json())?.id
  // manual: a redirect to the login page must not count as a 200
  const page = await fetch(`${ctx.origin}/admin/${slug}/sales/devices`, { headers: { cookie }, redirect: 'manual' })
  const to = page.headers.get('location')
  if (page.status !== 200) return failNull(r, `e) /admin/${slug}/sales/devices answered ${page.status}${to ? ` → ${to}` : ''}`)
  r.pass(`e) signed in, made team "${slug}", /admin/${slug}/sales/devices 200`)
  return teamId ? { cookie, teamId, slug } : failNull(r, 'e) organization/create returned no id')
}

const failNull = (r, what) => { r.fail(what); return null }

async function checkAuth(ctx, r) {
  const account = { email: `venue-check-${Date.now()}@example.com`, password: 'venue-check-password-1' }
  const client = await checkSignUp(ctx, r, account)
  const team = client ? await checkTeamFlow(ctx, r, account, client) : null
  if (!team) return
  await checkTwoCopies(ctx, r, {
    ...team,
    origin: ctx.origin,
    port: ctx.port,
    cwd: ctx.tmp,
    out: ctx.out,
    start: () => startServer(ctx, r),
    stop: () => stopBundle(ctx.server)
  })
}

function checkBlob(ctx, r) {
  const sources = walkMjs(join(ctx.out, 'server'), { skipNodeModules: false })
    .filter(p => p.split(sep).includes('blob.mjs') || readFileSync(p, 'utf8').includes('createBlobStorage('))
    .map(p => readFileSync(p, 'utf8'))
  const dirs = sources.flatMap(src => [...src.matchAll(/createDriver\(\{[^}]*?"dir":"([^"]*)"/g)].map(m => m[1]))
  if (!dirs.length) r.fail('f) could not find the blob storage dir in the bundle (createDriver({"dir":…}))')
  else if (dirs.some(d => d.startsWith('/'))) r.fail(`f) blob dir is absolute: ${dirs.join(', ')}`)
  else r.pass(`f) blob dir is relative: ${dirs.join(', ')}`)
}

function parseOutput(argv) {
  const oi = argv.indexOf('--output')
  return resolve(oi >= 0 ? argv[oi + 1] : join(ROOT, 'apps/kassa/.output'))
}

async function runChecks(ctx, r) {
  checkImports(ctx, r)
  checkMigrate(ctx, r)
  if (await startServer(ctx, r)) await checkAuth(ctx, r)
  checkBlob(ctx, r)
}

function finish(ctx, r) {
  if (!r.failures.length) {
    console.log('\nvenue-bundle-check: the bundle runs from a temp folder — all checks passed')
    return
  }
  console.log(`\nvenue-bundle-check: ${r.failures.length} failure(s)`)
  for (const f of r.failures) console.log(`  - ${f}`)
  console.log('\n--- online log ---\n' + (ctx.log.trim() || '(empty)'))
  if (ctx.pi) console.log('\n--- pi log ---\n' + (ctx.pi.piLog.trim() || '(empty)'))
  process.exit(1)
}

async function main() {
  const output = parseOutput(process.argv.slice(2))
  if (!existsSync(join(output, 'server/index.mjs'))) {
    console.error(`venue-bundle-check: no built bundle at ${output} (run the node-server build first)`)
    process.exit(2)
  }
  const tmp = mkdtempSync(join(tmpdir(), 'venue-check-'))
  const ctx = { tmp, out: join(tmp, 'output'), server: null, log: '', origin: '', port: null, pi: null }
  cpSync(output, ctx.out, { recursive: true })
  console.log(`venue-bundle-check: copied ${output} → ${ctx.out}`)

  const restore = moveDataAside()
  const stop = () => { if (ctx.server?.exitCode === null) ctx.server.kill('SIGKILL') }
  const onSig = () => { stop(); ctx.pi?.killNow(); restore(); process.exit(130) }
  process.on('SIGINT', onSig)
  process.on('SIGTERM', onSig)

  const r = makeReport()
  try {
    await runChecks(ctx, r)
  } finally {
    stop()
    await ctx.pi?.cleanup()
    restore()
    rmSync(tmp, { recursive: true, force: true })
  }
  finish(ctx, r)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
