// node --test scripts/lib/package-checklist.test.mjs
// Guards packages/CHECKLIST.md (#4888): every example it links must exist,
// and every checklist item must carry at least one checked path.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { extractDocPaths, buildPathIndex } from './doc-paths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PREFIXES = ['packages/', 'scripts/', 'apps/', '.github/', '.claude/']

const text = readFileSync(resolve(repoRoot, 'packages/CHECKLIST.md'), 'utf8')
const paths = extractDocPaths(text, { prefixes: PREFIXES })
const index = buildPathIndex(
  execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').filter(Boolean),
)

// covers: T1
test('every example path in packages/CHECKLIST.md exists in git', () => {
  assert.ok(paths.length > 0, 'no paths extracted from packages/CHECKLIST.md')
  const missing = paths.filter(({ name }) => !index.has(name))
  assert.deepEqual(missing, [], `missing paths:\n${missing.map(m => `  line ${m.line}: ${m.name}`).join('\n')}`)
})

// covers: T1
test('every checklist item carries at least one checked path', () => {
  const items = text.split('\n')
    .map((raw, i) => ({ line: i + 1, raw }))
    .filter(({ raw }) => /^\s*- /.test(raw))
  assert.ok(items.length >= 10, `expected at least 10 checklist items, got ${items.length}`)
  const covered = new Set(paths.map(p => p.line))
  const bare = items.filter(({ line }) => !covered.has(line))
  assert.deepEqual(bare, [], `items without a checked path:\n${bare.map(b => `  line ${b.line}: ${b.raw}`).join('\n')}`)
})
