// Guard against top-level `declare` lines in package server code (#4845).
//
// Nitro runs unimport over the raw TypeScript of every server file. unimport 7
// treats a top-level `declare const foo` as a local binding named `foo`, so it
// never injects the auto-import for `foo` — the name stays undefined at runtime.
// That silently broke `declare const db` (#4797) and `declare const queryRegistry`
// (#4845) in apps built outside this repo. The root `unimport: 4.1.1` override
// hides it in-repo, so only a source scan catches it before it ships.
//
// Node built-ins only: the CI job that runs scripts tests installs nothing.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

// Column 0 only: an indented declare (e.g. inside `declare global { … }`) is not top-level
const DECLARE_RE = /^declare\s+(const|let|var|function)\s+([A-Za-z_$][\w$]*)/gm

const SKIP_DIRS = new Set(['node_modules', 'dist', '.nuxt', '.output', 'test', '__tests__'])
const SKIP_FILE_RE = /\.(d|test|spec)\.ts$/

/** Names that are declared on purpose and are never auto-imported. Key: `<repo path>:<name>`. */
export const ALLOWLIST = {
  'packages/crouton-auth/server/lib/auth.ts:window': 'browser global, typed for client-side WebAuthn helpers; never auto-imported',
  'packages/crouton-auth/server/lib/auth.ts:PublicKeyCredential': 'browser global, typed for client-side WebAuthn helpers; never auto-imported',
  'packages/crouton-auth/server/lib/auth.ts:navigator': 'browser global, typed for client-side WebAuthn helpers; never auto-imported'
}

/**
 * @param {string} source
 * @returns {{ line: number, kind: string, name: string }[]}
 */
export function findTopLevelDeclares(source) {
  const hits = []
  for (const m of source.matchAll(DECLARE_RE)) {
    const line = source.slice(0, m.index).split('\n').length
    hits.push({ line, kind: m[1], name: m[2] })
  }
  return hits
}

function walk(dir, out) {
  let entries
  try {
    entries = readdirSync(dir)
  }
  catch {
    return
  }
  for (const name of entries) {
    const full = join(dir, name)
    let st
    try {
      st = statSync(full)
    }
    catch {
      continue
    }
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full, out)
    }
    else if (name.endsWith('.ts') && !SKIP_FILE_RE.test(name)) {
      out.push(full)
    }
  }
}

/**
 * Every server `.ts` under `packages/<pkg>/server/**`, as repo-relative paths.
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function repoServerFiles(repoRoot) {
  const pkgsDir = join(repoRoot, 'packages')
  if (!existsSync(pkgsDir)) return []
  const files = []
  for (const pkg of readdirSync(pkgsDir)) {
    const serverDir = join(pkgsDir, pkg, 'server')
    if (existsSync(serverDir)) walk(serverDir, files)
  }
  return files.map(f => relative(repoRoot, f).split('\\').join('/')).sort()
}

/**
 * Scan the repo: every top-level declare in package server code, tagged with whether it is allowlisted.
 * @param {string} repoRoot
 * @returns {{ file: string, line: number, kind: string, name: string, allowed: boolean }[]}
 */
export function scanRepo(repoRoot) {
  const out = []
  for (const file of repoServerFiles(repoRoot)) {
    const source = readFileSync(join(repoRoot, file), 'utf8')
    for (const hit of findTopLevelDeclares(source)) {
      out.push({ file, ...hit, allowed: `${file}:${hit.name}` in ALLOWLIST })
    }
  }
  return out
}
