#!/usr/bin/env node
/**
 * no-test-needed.mjs — which changed package files hold nothing a test could check? (#5508)
 *
 * The pi finish step drafts a PR as "tests missing" when a `.ts/.mjs/.js` file under `packages/`
 * lands with no test (#1885, pi-finish.mjs). That was a file-NAME match, so a type declaration
 * (#4977), a plain-data manifest (#4955) or an import that only gained a `.ts` ending (#5488) was
 * parked for a test nobody could write. This script lists the files that are exempt:
 *
 *   (a) a `.d.ts` file under `packages/` — a type declaration runs no code;
 *   (b) a `crouton.manifest.ts` (new or changed) that is plain data BEFORE and AFTER — no
 *       `generatorContribution`, no `=>`, no `function`, no method shape like `enhanceForm(ctx) {`;
 *   (c) a CHANGED file (not new, not renamed) whose only changes are one-line relative
 *       `import`/`export … from './x'` lines where just the `.ts`/`.mjs`/`.js` ending differs.
 *
 * The rule is "in doubt it counts as logic": anything not clearly one of the three is NOT listed,
 * and any failure prints nothing (the caller then treats every file as logic — today's behaviour).
 *
 *   node scripts/no-test-needed.mjs <base>..<head>     # prints exempt paths, one per line
 *   node --test scripts/no-test-needed.test.mjs
 *
 * Dependency-free (Node core only), like the other scripts the CI jobs run without install.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const MANIFEST = /(^|\/)crouton\.manifest\.ts$/
const CODE_MARKERS = ['generatorContribution', '=>', 'function']
const METHOD_RE = /^\s*[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{/m
export const IMPORT_RE = /^\s*(import|export)\s[^'"]*\sfrom\s+(['"])(\.\.?\/[^'"]+)\2\s*;?\s*$/

const isPlainData = (text) => !CODE_MARKERS.some((m) => text.includes(m)) && !METHOD_RE.test(text)
const normalize = (line) => line.replace(/\.(ts|mjs|js)(?=['"])/, '')

/** True only when the file clearly holds nothing to test. In doubt → false (it is logic). */
export function isNoLogic({ path: p, status, oldText = '', newText = '', removed = [], added = [] }) {
  const st = String(status || '').charAt(0)
  if (!p || !/^packages\//.test(p) || st === 'D') return false
  if (/\.d\.ts$/.test(p)) return true
  if (MANIFEST.test(p) && (st === 'M' || st === 'A')) {
    return isPlainData(st === 'A' ? '' : oldText) && isPlainData(newText)
  }
  if (st !== 'M') return false
  if (removed.length === 0 || removed.length !== added.length) return false
  if (![...removed, ...added].every((l) => IMPORT_RE.test(l))) return false
  return removed.every((l, i) => normalize(l) === normalize(added[i]))
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })

/** The `-`/`+` content lines of a `git diff -U0` (file headers skipped). */
export function diffLines(diff) {
  const removed = []
  const added = []
  for (const l of String(diff).split('\n')) {
    if (l.startsWith('---') || l.startsWith('+++')) continue
    if (l.startsWith('-')) removed.push(l.slice(1))
    else if (l.startsWith('+')) added.push(l.slice(1))
  }
  return { removed, added }
}

/** Exempt files in `<base>..<head>`, sorted. Any git failure throws. */
export function listNoLogic(range, { cwd = process.cwd() } = {}) {
  const m = /^([^.\s][^\s]*?)\.\.([^.\s][^\s]*)$/.exec(String(range || ''))
  if (!m) throw new Error(`bad range: ${range || '<none>'} (want <base>..<head>)`)
  const [, base, head] = m
  const status = git(['diff', '--no-renames', '--name-status', range, '--', 'packages/'], cwd)
  const show = (ref, f) => git(['show', `${ref}:${f}`], cwd)
  const out = []
  for (const line of status.split('\n').filter(Boolean)) {
    const [st, f] = line.split('\t')
    if (!f || !/\.(ts|mjs|js)$/.test(f) || st === 'D') continue
    const { removed, added } = diffLines(git(['diff', '--no-renames', '-U0', range, '--', f], cwd))
    const oldText = st === 'A' ? '' : show(base, f)
    const newText = show(head, f)
    if (isNoLogic({ path: f, status: st, oldText, newText, removed, added })) out.push(f)
  }
  return out.sort()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const list = listNoLogic(process.argv[2])
    if (list.length) process.stdout.write(`${list.join('\n')}\n`)
  } catch (e) {
    console.error(`no-test-needed: ${e.message}`)
    process.exit(1)
  }
}
