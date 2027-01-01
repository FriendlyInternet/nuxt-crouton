#!/usr/bin/env node
// block-changes.mjs — what the model changed in the `block-new` task (#6134, epic #5732).
//
// Runs in eval-golden-work.yml from the stash ($RUNNER_TEMP/eg/), so node built-ins only.
//
//   node block-changes.mjs baseline --out "$RUNNER_TEMP/block-base"
//     commits the working tree as `baseline` (--allow-empty: nothing may have changed) and writes its sha.
//   node block-changes.mjs collect --base-file "$RUNNER_TEMP/block-base" --out block-out
//     writes block-out/changed.txt (the paths changed since the baseline, one per line) and copies in
//     the block's two files from fixtures/with-page-tools when each is a plain file.
//
// No base file (the baseline step did not run) → no changed.txt, so the row reads "the changed-file
// list was not written" (our fault), never a model fault. `.git` or the sha gone → the one line
// `(git history removed)`. Paths under IGNORED_PREFIXES are left out: `.ralph/` is the loop-state
// folder of the pi-ralph-wiggum extension the model's pi loads (.pi/settings.json), not the model's edit.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const IGNORED_PREFIXES = ['.ralph/']
export const SITE_DIR = 'fixtures/with-page-tools'
// relative to SITE_DIR, and kept that way in the upload folder
export const BLOCK_FILES = ['app/app.config.ts', 'app/components/LocationsDirectory.global.vue']
export const GIT_HISTORY_REMOVED = '(git history removed)'

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

const isPlainFile = (p) => {
  try { return lstatSync(p).isFile() } catch { return false }
}

/** Commit the working tree as `baseline` and return its sha. Throws when git fails. */
export function baseline(cwd) {
  git(cwd, ['add', '-A'])
  git(cwd, ['-c', 'user.name=eval', '-c', 'user.email=eval@invalid', 'commit', '-q', '--allow-empty', '-m', 'baseline'])
  return git(cwd, ['rev-parse', 'HEAD']).trim()
}

/** The changed paths since `sha` (committed, uncommitted and untracked), or null when the history is gone. */
export function changedPaths(cwd, sha) {
  if (!sha || !existsSync(join(cwd, '.git'))) return null
  try {
    const diff = git(cwd, ['diff', '--name-only', '-z', sha])
    const extra = git(cwd, ['ls-files', '-o', '--exclude-standard', '-z'])
    const all = [...diff.split('\0'), ...extra.split('\0')].filter(Boolean)
    return [...new Set(all)].filter((p) => !IGNORED_PREFIXES.some((pre) => p.startsWith(pre)))
  } catch {
    return null
  }
}

/**
 * Assemble the upload folder: `changed.txt` plus the block's two files when each is a plain file.
 * Returns `{ written: false }` without touching `outDir` when the base file is missing.
 */
export function collect({ cwd = process.cwd(), baseFile, outDir }) {
  if (!baseFile || !existsSync(baseFile)) return { written: false, copied: [] }
  const sha = readFileSync(baseFile, 'utf8').trim()
  const paths = changedPaths(cwd, sha)
  // the list is computed before outDir exists, so the upload folder itself is never listed
  const text = paths === null ? `${GIT_HISTORY_REMOVED}\n` : paths.map((p) => `${p}\n`).join('')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'changed.txt'), text)
  const copied = []
  for (const rel of BLOCK_FILES) {
    const src = join(cwd, SITE_DIR, rel)
    if (!isPlainFile(src)) continue
    mkdirSync(dirname(join(outDir, rel)), { recursive: true })
    copyFileSync(src, join(outDir, rel))
    copied.push(rel)
  }
  return { written: true, copied, history: paths !== null, count: paths === null ? 0 : paths.length }
}

/** One line saying what `collect` did. */
function collectLine(r) {
  if (!r.written) return 'no baseline file: changed.txt not written'
  const paths = r.history ? `${r.count} changed path(s)` : 'git history removed'
  return `${paths}; copied ${r.copied.length ? r.copied.join(', ') : 'no block file'}`
}

const COMMANDS = {
  baseline(opts, cwd) {
    if (!opts.out) return { code: 1, error: 'usage: block-changes.mjs baseline --out <file>' }
    const sha = baseline(cwd)
    writeFileSync(opts.out, `${sha}\n`)
    return { code: 0, line: `baseline ${sha}` }
  },
  collect(opts, cwd) {
    if (!opts['base-file'] || !opts.out) return { code: 1, error: 'usage: block-changes.mjs collect --base-file <file> --out <dir>' }
    return { code: 0, line: collectLine(collect({ cwd, baseFile: opts['base-file'], outDir: opts.out })) }
  },
}

export function main(argv, cwd = process.cwd()) {
  const [cmd, ...rest] = argv
  const run = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : null
  if (!run) { console.error('usage: block-changes.mjs <baseline|collect> [options]'); return 1 }
  const { values } = parseArgs({ args: rest, options: { out: { type: 'string' }, 'base-file': { type: 'string' } }, strict: false })
  // a flag given with no value parses as `true`: treat it as missing
  const opts = Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v === 'string'))
  const r = run(opts, cwd)
  if (r.error) console.error(r.error)
  else console.log(r.line)
  return r.code
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (e) {
    console.error(`block-changes.mjs: ${e.message}`)
    process.exit(1)
  }
}
