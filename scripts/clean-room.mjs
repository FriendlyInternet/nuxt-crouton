#!/usr/bin/env node
// clean-room (#3394) — prove a newcomer can install crouton from a registry, with no monorepo help.
// The job (.github/workflows/clean-room.yml) packs every public @fyit/* package, publishes the
// tarballs to a local verdaccio, runs scripts/clean-room/commands.txt in an empty folder, then
// checks the app really installed OUR tarballs and that its pages answer.
//
// Usage:
//   node scripts/clean-room.mjs pack <outDir>              → <outDir>/*.tgz + manifest.json
//   node scripts/clean-room.mjs script <commands> <out>    → bash script built from the command file
//   node scripts/clean-room.mjs verify <appDir> <manifest> → registry + store + per-package integrity
//   node scripts/clean-room.mjs page <url> <code> <text> [timeoutSec]
// Pure functions are exported for scripts/clean-room.test.mjs; main() only runs from the CLI
// (the test also drives `verify` and `page` through the CLI, the way the job runs them).

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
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

/** Command file → the non-empty, non-comment lines, in order. */
export function parseCommands(text) {
  return String(text || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))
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

function cmdScript(commandsFile, outFile) {
  const appdirFile = join(process.env.RUNNER_TEMP || '/tmp', 'clean-room-appdir')
  const commands = parseCommands(readFileSync(commandsFile, 'utf8'))
  if (!commands.length) {
    console.error(`::error::${commandsFile} has no commands`)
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

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'pack' && args[0]) return cmdPack(args[0])
  if (cmd === 'script' && args[1]) return cmdScript(args[0], args[1])
  if (cmd === 'verify' && args[1]) return cmdVerify(args[0], args[1])
  if (cmd === 'page' && args[2]) return cmdPage(...args)
  console.error('usage: clean-room.mjs pack <outDir> | script <commands> <out> | verify <appDir> <manifest> | page <url> <code> <text> [timeoutSec]')
  process.exit(2)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
