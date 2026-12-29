#!/usr/bin/env node
// scrub-upload.mjs — keep the model's key out of what the Model test set uploads (#5838, epic #5732).
//
// The repo is public: anyone signed in can download a run's uploads, and GitHub's log masking does
// not apply to them. The model works with a shell, so it can write its key into any file it leaves.
// So eval-golden-work.yml runs two commands on everything it is about to upload:
//
//   scrub <path>…                               replace every key value (env names in REDACT_VARS,
//                                               values of 8+ characters) and every token shape with
//                                               [REDACTED…], using pi-session-redact.mjs. A file is
//                                               written back only when something was replaced; a
//                                               missing path is not an error.
//   assert --key-expected <true|false> <path>…  read the RAW BYTES of every file (binary too) and
//                                               every file and folder name; exit 1 when a key value
//                                               is still there, on any symlink (the path itself
//                                               included), or when a key was expected but none is
//                                               in the env ("nothing to check for"; checked by
//                                               the name MODEL_KEY, #5972). Prints
//                                               `checked N files for M keys`. Output never holds a
//                                               key value: names are printed with it replaced.
//
// `node_modules` folders are skipped by both; the workflow deletes them before the scrub.
// It stops accidents, not a model that disguises the key on purpose.
// Dependency-free (node built-ins only). Pure core + thin CLI, like dispatch.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { secretsFromEnv, redactText } from '../pi-session-redact.mjs'

const SKIP_DIRS = new Set(['node_modules'])

/** `str` with every secret value replaced by `[REDACTED:<NAME>]` — safe to print. */
export function mask(str, secrets = []) {
  let out = String(str)
  for (const { name, value } of secrets) out = out.split(value).join(`[REDACTED:${name}]`)
  return out
}

/**
 * Everything under `paths`, never following a symlink (lstat).
 * Returns `{ files, dirs, symlinks, errors }` — full paths; a missing path is skipped.
 */
export function walk(paths) {
  const acc = { files: [], dirs: [], symlinks: [], errors: [] }
  const stack = [...paths].reverse()
  while (stack.length) stack.push(...visit(stack.pop(), acc))
  return acc
}

const errorOf = (p, e) => ({ path: p, message: e.code || e.message })

/** lstat one path, or null when it is missing (an unreadable path is recorded as an error). */
function lstatOrNull(p, acc) {
  try { return fs.lstatSync(p) } catch (e) {
    if (e.code !== 'ENOENT') acc.errors.push(errorOf(p, e))
    return null
  }
}

/** Sort one path into `acc`. Returns the children still to visit (in stack order). */
function visit(p, acc) {
  const st = lstatOrNull(p, acc)
  if (!st) return []
  if (st.isSymbolicLink()) { acc.symlinks.push(p); return [] }
  if (st.isFile()) { acc.files.push(p); return [] }
  if (!st.isDirectory()) return []
  acc.dirs.push(p)
  let names
  try { names = fs.readdirSync(p).sort() } catch (e) { acc.errors.push(errorOf(p, e)); return [] }
  return names.filter((n) => !SKIP_DIRS.has(n)).reverse().map((n) => path.join(p, n))
}

/** Redact every file under `paths` in place. Writes a file back only when something was replaced. */
export function scrubPaths(paths, secrets = []) {
  const { files } = walk(paths)
  let changed = 0, values = 0
  for (const f of files) {
    const before = fs.readFileSync(f, 'utf8')
    const { text, count } = redactText(before, secrets)
    if (count > 0) { fs.writeFileSync(f, text); changed++; values += count }
  }
  return { files: files.length, changed, values }
}

/** Check every file under `paths` holds no key value. Returns `{ ok, checked, keys, problems }`. */
export function assertPaths(paths, secrets = [], { keyExpected = false } = {}) {
  const problems = []
  // By name (#5972): the site's token (SITE_TOKEN) in the env must not stand in for a missing model key.
  if (keyExpected && !secrets.some((s) => s.name === 'MODEL_KEY')) problems.push('nothing to check for: MODEL_KEY was expected but is not in the env')
  const { files, dirs, symlinks, errors } = walk(paths)
  const show = (p) => mask(p, secrets)
  for (const s of symlinks) problems.push(`${show(s)}: is a symlink`)
  for (const e of errors) problems.push(`${show(e.path)}: could not be read (${e.message})`)
  for (const p of [...dirs, ...files, ...symlinks]) problems.push(...nameProblems(p, secrets, show))
  let checked = 0
  for (const f of files) {
    const found = contentProblems(f, secrets, show)
    if (found.read) checked++
    problems.push(...found.problems)
  }
  return { ok: problems.length === 0, checked, keys: secrets.length, problems }
}

/** Problems for a path whose name holds a key value. */
function nameProblems(p, secrets, show) {
  return secrets.filter(({ value }) => p.includes(value)).map(({ name }) => `${show(p)}: its name holds the value of ${name}`)
}

/** Problems for one file's raw bytes. `read` is false when the file could not be read. */
function contentProblems(f, secrets, show) {
  let buf
  try { buf = fs.readFileSync(f) } catch (e) {
    return { read: false, problems: [`${show(f)}: could not be read (${e.code || e.message})`] }
  }
  const problems = secrets.filter(({ value }) => buf.indexOf(value) !== -1).map(({ name }) => `${show(f)}: holds the value of ${name}`)
  return { read: true, problems }
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const USAGE = 'usage: scrub-upload.mjs scrub <path>… | assert --key-expected <true|false> <path>…'

/** Runs one command. Returns `{ code, out }`; never prints a key value. */
export function main(argv, env = process.env) {
  const [cmd, ...rest] = argv
  const secrets = secretsFromEnv(env)
  if (cmd === 'scrub') {
    const r = scrubPaths(rest, secrets)
    return { code: 0, out: `scrubbed ${r.values} value(s) in ${r.changed} of ${r.files} file(s)` }
  }
  if (cmd === 'assert') {
    if (rest[0] !== '--key-expected' || !['true', 'false'].includes(rest[1])) return { code: 1, out: USAGE }
    const r = assertPaths(rest.slice(2), secrets, { keyExpected: rest[1] === 'true' })
    const lines = [`checked ${r.checked} files for ${r.keys} keys`, ...r.problems.map((p) => `problem: ${p}`)]
    if (!r.ok) lines.push(`${r.problems.length} problem(s) — nothing may be uploaded`)
    return { code: r.ok ? 0 : 1, out: lines.join('\n') }
  }
  return { code: 1, out: USAGE }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let r
  try { r = main(process.argv.slice(2)) } catch (e) {
    r = { code: 1, out: `scrub-upload: ${mask(e.message, secretsFromEnv())}` }
  }
  console.log(r.out)
  process.exit(r.code)
}
