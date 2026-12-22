#!/usr/bin/env node
// clean-room (#3394) — prove a newcomer can install crouton from a registry, with no monorepo help.
// The job (.github/workflows/clean-room.yml) packs every public @fyit/* package, publishes the
// tarballs to a local verdaccio, runs the getting-started Quick start block
// (docs/content/1.getting-started/2.quick-start.md) in an empty folder, then checks the app really
// installed OUR tarballs and that its pages answer.
//
// The page marks the block it wants run with a line `<!-- clean-room -->` directly above a fenced
// code block (blank lines between are allowed). Exactly one mark per page; every non-blank,
// non-comment line in the fence is one command. `pnpm dev` is dropped before running and comparing
// (the Page checks step starts the dev server).
//
// Usage:
//   node scripts/clean-room.mjs pack <outDir>              → <outDir>/*.tgz + manifest.json
//   node scripts/clean-room.mjs script <page.md> <out>     → bash script built from the page's marked block
//   node scripts/clean-room.mjs verify <appDir> <manifest> → registry + store + per-package integrity
//   node scripts/clean-room.mjs page <url> <code> <text> [timeoutSec]
//   node scripts/clean-room.mjs steps <initLog> <page.md>  → init's printed Next steps match the page's marked block
//   node scripts/clean-room.mjs signup <baseUrl> [timeoutSec] [email] → one user signs up (the --site owner's e-mail on an invite-only site, #5192); team settings not 500
//   node scripts/clean-room.mjs generate <appDir> → one collection's columns are right; a misspelled type is refused (#5542)
// Pure functions are exported for scripts/clean-room.test.mjs; main() only runs from the CLI
// (the test also drives `verify` and `page` through the CLI, the way the job runs them).

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { publicPackages } from './pack-check.mjs'

/** The sha512 integrity string pnpm writes into a lockfile for this tarball. */
export function tarballIntegrity(buf) {
  return `sha512-${createHash('sha512').update(buf).digest('base64')}`
}

/**
 * Every @fyit/* entry in a pnpm-lock v9 `packages:` section → Map<'@fyit/x@ver', integrity|null>.
 * An entry with no sha512 integrity (e.g. `resolution: {tarball: …}`) maps to null, so the caller
 * names it as a problem instead of it vanishing from the report.
 */
export function lockIntegrities(text) {
  const out = new Map()
  const src = String(text || '')
  const start = src.search(/^packages:\s*$/m)
  if (start < 0) return out
  const rest = src.slice(start)
  const body = rest.indexOf('\n') + 1
  const end = body > 0 ? rest.slice(body).search(/^\S/m) : -1
  const section = end < 0 ? rest : rest.slice(0, body + end)
  const re = /^ {2}'?(@fyit\/[^@'\s]+)@([^':\s]+)'?:[ \t]*\n((?: {4}.*\n?)*)/gm
  for (const m of section.matchAll(re)) {
    const integrity = m[3].match(/^ {4}resolution: \{[^}\n]*\bintegrity: (sha512-[^,}\s]+)/m)
    out.set(`${m[1]}@${m[2]}`, integrity ? integrity[1] : null)
  }
  return out
}

/** Compare lock integrities with the packed manifest → { ok: [lines], problems: [lines] }. */
export function compareIntegrities(lock, manifest) {
  const ok = []
  const problems = []
  const byKey = new Map((manifest || []).map(e => [`${e.name}@${e.version}`, e.integrity]))
  if (!lock || lock.size === 0) {
    problems.push('no @fyit/* entries in pnpm-lock.yaml — the install pulled none of our packages')
    return { ok, problems }
  }
  for (const [key, integrity] of [...lock].sort(([a], [b]) => a.localeCompare(b))) {
    const at = key.lastIndexOf('@')
    const name = key.slice(0, at)
    const ver = key.slice(at + 1)
    const want = byKey.get(key)
    if (!integrity) problems.push(`${name} ${ver} — no sha512 integrity in pnpm-lock.yaml (can't prove it is our tarball)`)
    else if (!want) problems.push(`${name} ${ver} — not in the packed manifest (came from somewhere else)`)
    else if (want !== integrity) problems.push(`${name} ${ver} — integrity ${integrity} differs from our tarball ${want}`)
    else ok.push(`${name} ${ver} — local ✓`)
  }
  return { ok, problems }
}

/** Command text → the non-empty, non-comment lines, in order. */
export function parseCommands(text) {
  return String(text || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))
}

/** The line that marks the docs block the clean-room job runs word for word (#3396). */
export const CLEAN_ROOM_MARK = '<!-- clean-room -->'

/**
 * The commands in the page's one `<!-- clean-room -->` block, `pnpm dev` included (#3396).
 * Throws when the page has no mark, more than one, or a mark not followed by a code fence.
 */
export function pageCommands(markdown) {
  const lines = String(markdown || '').split('\n')
  const marks = lines.reduce((acc, l, i) => (l.trim() === CLEAN_ROOM_MARK ? [...acc, i] : acc), [])
  if (marks.length === 0) throw new Error(`no ${CLEAN_ROOM_MARK} block on the page`)
  if (marks.length > 1) throw new Error(`${marks.length} ${CLEAN_ROOM_MARK} blocks on the page, expected 1`)
  let i = marks[0] + 1
  while (i < lines.length && !lines[i].trim()) i++
  const open = (lines[i] || '').trim().match(/^(`{3,})[\w-]*$/)
  if (!open) throw new Error(`${CLEAN_ROOM_MARK} is not followed by a code block`)
  const body = []
  for (i++; i < lines.length && lines[i].trim() !== open[1]; i++) body.push(lines[i])
  if (i >= lines.length) throw new Error(`${CLEAN_ROOM_MARK} code block is never closed`)
  return parseCommands(body.join('\n'))
}

/** The commands the job runs: everything but `pnpm dev` (the Page checks step starts that). */
export const runCommands = cmds => cmds.filter(c => !/^pnpm dev\b/.test(c))

/**
 * The commands under init's printed "Next steps:" block (up to "Deploy:"), in order (#4950).
 * Numbered lines give the text after the number; indented un-numbered lines give the trimmed
 * line; a trailing ` # comment` is dropped; a numbered line ending in `:` is a heading, not a
 * command. → string[], or null when the log has no "Next steps:" block.
 */
export function printedSteps(log) {
  const lines = stripVTControlCharacters(String(log || '')).split('\n')
  const start = lines.findIndex(l => l.trim() === 'Next steps:')
  if (start < 0) return null
  const out = []
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim()
    if (line === 'Deploy:') break
    if (!line) continue
    const num = line.match(/^\d+\.\s+(.*)$/)
    let text = num ? num[1].trim() : line
    if (num && text.endsWith(':')) continue
    text = text.replace(/\s+#.*$/, '').trim()
    if (text) out.push(text)
  }
  return out
}

/**
 * Compare init's printed steps with the page's commands (#4950). Expected = printed minus `pnpm dev`
 * (the Page checks step starts that); actual = the page's commands after the init line.
 * → { ok, problems: [lines] } naming the first differing position.
 */
export function compareSteps(printed, commands) {
  const expected = (printed || []).filter(c => !/^pnpm dev\b/.test(c))
  const list = commands || []
  const initAt = list.findIndex(c => /@fyit\/crouton-cli\b.*\binit\b/.test(c))
  const actual = initAt < 0 ? list : list.slice(initAt + 1)
  const n = Math.max(expected.length, actual.length)
  for (let i = 0; i < n; i++) {
    if (expected[i] !== actual[i]) {
      const show = v => (v === undefined ? '(nothing)' : `"${v}"`)
      const problem = expected[i] === undefined
        ? `step ${i + 1}: the page has ${show(actual[i])}, init prints (nothing)`
        : `step ${i + 1}: init prints ${show(expected[i])}, the page has ${show(actual[i])}`
      return { ok: false, problems: [problem] }
    }
  }
  return { ok: true, problems: [] }
}

const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`

/** Bash script that runs the commands, names the failing line, and records the final folder. */
export function buildScript(commands, appdirFile) {
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `trap 'echo "::error::clean-room command failed (line $CR_LINE): $CR_CMD"' ERR`,
    ...commands.flatMap((c, i) => [`CR_LINE=${i + 1}; CR_CMD=${shq(c)}`, `echo "+ ${c.replace(/["$`\\]/g, '\\$&')}"`, c]),
    `pwd > ${shq(appdirFile)}`,
    '',
  ].join('\n')
}

const slash = u => String(u || '').replace(/\/+$/, '')

function pnpmOut(args, cwd) {
  return execFileSync('pnpm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function cmdPack(outDir) {
  const out = resolve(outDir)
  mkdirSync(out, { recursive: true })
  const manifest = []
  for (const { dir, pkg } of publicPackages(resolve(import.meta.dirname, '..'))) {
    const before = new Set(readdirSync(out))
    try {
      execFileSync('pnpm', ['pack', '--pack-destination', out], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
    }
    catch (e) {
      console.error(`::error::pnpm pack failed for ${pkg.name}`)
      console.error(String(e.stderr || e.stdout || e.message))
      process.exit(1)
    }
    const file = readdirSync(out).find(f => f.endsWith('.tgz') && !before.has(f))
    if (!file) {
      console.error(`::error::pnpm pack produced no tarball for ${pkg.name}`)
      process.exit(1)
    }
    manifest.push({ name: pkg.name, version: pkg.version, file, integrity: tarballIntegrity(readFileSync(join(out, file))) })
    console.log(`packed ${pkg.name}@${pkg.version} → ${file}`)
  }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`${manifest.length} packages packed`)
}

/** The page's run commands, or exit 1 with `::error::<page>: <why>`. */
function readPage(pageFile) {
  try {
    return runCommands(pageCommands(readFileSync(pageFile, 'utf8')))
  }
  catch (e) {
    console.error(`::error::${pageFile}: ${e.message}`)
    process.exit(1)
  }
}

function cmdScript(pageFile, outFile) {
  const appdirFile = join(process.env.RUNNER_TEMP || '/tmp', 'clean-room-appdir')
  const commands = readPage(pageFile)
  if (!commands.length) {
    console.error(`::error::${pageFile}: the ${CLEAN_ROOM_MARK} block has no commands`)
    process.exit(1)
  }
  writeFileSync(outFile, buildScript(commands, appdirFile))
  console.log(`${commands.length} commands → ${outFile}`)
}

function cmdVerify(appDir, manifestFile) {
  const problems = []
  const wantReg = slash(process.env.CLEAN_ROOM_REGISTRY)
  const reg = pnpmOut(['config', 'get', 'registry'], appDir)
  if (!wantReg || slash(reg) !== wantReg) problems.push(`clean-room used registry ${reg}, expected ${wantReg || '(CLEAN_ROOM_REGISTRY unset)'}`)
  else console.log(`registry: ${reg} — local ✓`)
  const wantStore = process.env.CLEAN_ROOM_STORE
  const store = pnpmOut(['store', 'path'], appDir)
  if (!wantStore || !store.startsWith(wantStore)) problems.push(`clean-room used store ${store}, expected ${wantStore || '(CLEAN_ROOM_STORE unset)'}`)
  else console.log(`store: ${store} — clean ✓`)
  const lock = lockIntegrities(readFileSync(join(appDir, 'pnpm-lock.yaml'), 'utf8'))
  const res = compareIntegrities(lock, JSON.parse(readFileSync(manifestFile, 'utf8')))
  for (const l of res.ok) console.log(l)
  problems.push(...res.problems)
  for (const p of problems) console.error(`::error::${p}`)
  if (problems.length) process.exit(1)
  console.log(`${res.ok.length} @fyit packages installed from our tarballs`)
}

async function cmdPage(url, code, text, timeoutSec = '300') {
  const deadline = Date.now() + Number(timeoutSec) * 1000
  let got = 'no answer'
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { redirect: 'manual' })
      const body = await r.text()
      got = String(r.status)
      if (got === String(code) && body.includes(text)) {
        console.log(`page ${url} → ${got} + "${text}" ✓`)
        return
      }
    }
    catch {}
    await new Promise(r => setTimeout(r, Math.max(0, Math.min(5000, deadline - Date.now()))))
  }
  console.error(`::error::page check failed: ${url} expected ${code}+"${text}", got ${got}`)
  process.exit(1)
}

function cmdSteps(initLog, pageFile) {
  const printed = printedSteps(readFileSync(initLog, 'utf8'))
  if (!printed) {
    console.error(`::error::no "Next steps:" block in ${initLog}`)
    process.exit(1)
  }
  const res = compareSteps(printed, readPage(pageFile))
  for (const p of res.problems) console.error(`::error::${p}`)
  if (!res.ok) process.exit(1)
  const n = printed.filter(c => !/^pnpm dev\b/.test(c)).length
  console.log(`printed steps match the getting-started page (${n} commands, pnpm dev left to Page checks) ✓`)
}

/** `set-cookie` headers → one `Cookie` header value (name=value pairs only). */
function cookieHeader(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  return list.map(c => c.split(';')[0]).join('; ')
}

async function cmdSignup(baseUrl, timeoutSec = '120', email) {
  const base = slash(baseUrl)
  const origin = new URL(base).origin
  // An invite-only --site lets only its owner e-mail make the first account (#5192).
  email = email || `clean-room-${Date.now()}@example.com`
  const body = JSON.stringify({ name: 'Clean Room', email, password: randomBytes(12).toString('hex') })
  const deadline = Date.now() + Number(timeoutSec) * 1000
  let res
  let text = ''
  while (!res) {
    try {
      // better-auth checks Origin against trusted origins on state-changing requests.
      res = await fetch(`${base}/api/auth/sign-up/email`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Origin': origin }, body })
      text = await res.text()
    }
    catch {
      if (Date.now() >= deadline) {
        console.error(`::error::sign-up failed: no answer from ${base}`)
        process.exit(1)
      }
      await new Promise(r => setTimeout(r, Math.max(0, Math.min(5000, deadline - Date.now()))))
    }
  }
  let json = null
  try {
    json = JSON.parse(text)
  }
  catch {}
  if (res.status !== 200 || !json?.user?.id) {
    console.error(`::error::sign-up failed: ${res.status} ${text.slice(0, 300)}`)
    process.exit(1)
  }
  console.log(`sign-up ✓ (${email})`)
  const site = await fetch(`${base}/api/teams/test1/settings/site`, { headers: { Cookie: cookieHeader(res) } })
  const siteText = await site.text()
  if (site.status >= 500) {
    console.error(`::error::team settings answered ${site.status}: ${siteText.slice(0, 300)}`)
    process.exit(1)
  }
  console.log(`team settings → ${site.status} ✓`)
}

// ---- generate (#5542) ----

/** The fields files the generate step feeds the newcomer's generator: one good, one with a typo. */
export const GENERATE_FIELDS = {
  goods: { qty: { type: 'number' }, when: { type: 'date' }, ok: { type: 'boolean' } },
  typos: { name: { type: 'strng' } }
}

/** The column each `goods` field must become (core's manifest, #5536). */
const EXPECTED_COLUMNS = [
  ['qty', 'integer(\'qty\')'],
  ['when', 'integer(\'when\', { mode: \'timestamp\' })'],
  ['ok', 'integer(\'ok\', { mode: \'boolean\' })']
]

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Problems with a generated schema.ts: one per `goods` column that is not the expected type. */
export function checkColumns(schemaSrc) {
  const src = String(schemaSrc ?? '')
  const problems = []
  for (const [name, want] of EXPECTED_COLUMNS) {
    if (new RegExp(`^\\s*${name}:\\s*${escapeRe(want)}`, 'm').test(src)) continue
    const line = src.match(new RegExp(`^\\s*${name}:.*$`, 'm'))
    problems.push(`column ${name}: expected ${want}, got ${line ? line[0].trim() : 'no such column'}`)
  }
  return problems
}

/** Problems with how the generator handled the misspelled type: it must refuse, for that reason, and write nothing. */
export function checkRefusal({ status, output, wrote }) {
  const problems = []
  if (status === 0) problems.push('a misspelled field type ("strng") was accepted')
  else if (!String(output ?? '').includes('unknown type "strng"'))
    problems.push(`generate failed for another reason, not the typo: ${String(output ?? '').slice(-300)}`)
  if (wrote) problems.push('a refused collection still wrote layers/shop/collections/typos')
  return problems
}

function runGenerate(appDir, collection, fieldsFile) {
  const r = spawnSync('pnpm', ['exec', 'crouton', 'generate', 'shop', collection, '--fields-file', fieldsFile], { cwd: appDir, encoding: 'utf8' })
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`
  console.log(output)
  return { status: r.status, output }
}

function cmdGenerate(appDir) {
  const dir = mkdtempSync(join(tmpdir(), 'clean-room-fields-'))
  const files = {}
  for (const [name, fields] of Object.entries(GENERATE_FIELDS)) {
    files[name] = join(dir, `${name}.json`)
    writeFileSync(files[name], `${JSON.stringify(fields, null, 2)}\n`)
  }
  const problems = []
  const goods = runGenerate(appDir, 'goods', files.goods)
  if (goods.status !== 0) problems.push(`generate shop goods exited ${goods.status}: ${goods.output.slice(-300)}`)
  const schemaPath = join(appDir, 'layers/shop/collections/goods/server/database/schema.ts')
  if (!existsSync(schemaPath)) problems.push(`generate shop goods wrote no ${schemaPath}`)
  else problems.push(...checkColumns(readFileSync(schemaPath, 'utf8')))
  const typos = runGenerate(appDir, 'typos', files.typos)
  problems.push(...checkRefusal({ ...typos, wrote: existsSync(join(appDir, 'layers/shop/collections/typos')) }))
  if (problems.length) {
    for (const p of problems) console.error(`::error::${p}`)
    process.exit(1)
  }
  console.log('generated shop/goods: qty → integer, when → integer (timestamp), ok → integer (boolean) ✓')
  console.log('misspelled type "strng" refused ✓')
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'pack' && args[0]) return cmdPack(args[0])
  if (cmd === 'script' && args[1]) return cmdScript(args[0], args[1])
  if (cmd === 'verify' && args[1]) return cmdVerify(args[0], args[1])
  if (cmd === 'page' && args[2]) return cmdPage(...args)
  if (cmd === 'steps' && args[1]) return cmdSteps(args[0], args[1])
  if (cmd === 'signup' && args[0]) return cmdSignup(...args)
  if (cmd === 'generate' && args[0]) return cmdGenerate(args[0])
  console.error('usage: clean-room.mjs pack <outDir> | script <page.md> <out> | verify <appDir> <manifest> | page <url> <code> <text> [timeoutSec] | steps <initLog> <page.md> | signup <baseUrl> [timeoutSec] [email] | generate <appDir>')
  process.exit(2)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
