import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedPaths, deletedPaths } from './porcelain-paths.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, 'porcelain-paths.mjs')
const WORKFLOW = join(HERE, '..', '..', '.github', 'workflows', 'work-issue-pidev.yml')

const MIXED = [
  'R  a/x -> b/x',
  'RM a/p -> b/p',
  'D  a/y',
  ' D a/w',
  ' M a/z',
  'A  a/n',
  '?? a/u',
  'D  a/y',
].join('\n') + '\n'

test('T1 deletedPaths: renamed-from + both D shapes, nothing for M/A/??', () => {
  assert.equal(deletedPaths('R  a/x -> b/x\n'), 'a/x\n')
  assert.equal(deletedPaths('RM a/x -> b/x\n'), 'a/x\n')
  assert.equal(deletedPaths('D  a/y\n'), 'a/y\n')
  assert.equal(deletedPaths(' D a/y\n'), 'a/y\n')
  assert.equal(deletedPaths(' M a/z\nA  a/n\n?? a/u\n'), '')
  assert.equal(deletedPaths(MIXED), 'a/p\na/w\na/x\na/y\n')
})

test('T2 changedPaths: both sides of renames, deduped, empty string for empty input', () => {
  assert.equal(changedPaths(MIXED), 'a/n\na/p\na/u\na/w\na/x\na/y\na/z\nb/p\nb/x\n')
  assert.equal(changedPaths(''), '')
  assert.equal(deletedPaths(''), '')
  assert.equal(changedPaths('C  a/s -> b/s\n'), 'a/s\nb/s\n')
  assert.equal(deletedPaths('C  a/s -> b/s\n'), '')
})

test('T3 every deleted path is also a changed path (else the replay never reaches it)', () => {
  const changed = new Set(changedPaths(MIXED).split('\n').filter(Boolean))
  for (const p of deletedPaths(MIXED).split('\n').filter(Boolean)) {
    assert.ok(changed.has(p), `${p} deleted but not changed`)
  }
})

test('T4 real git mv through the CLI: old path deleted, both sides changed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'porcelain-'))
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
    git('init', '-q')
    git('config', 'user.email', 't@t')
    git('config', 'user.name', 't')
    mkdirSync(join(dir, 'a'))
    writeFileSync(join(dir, 'a', 'x'), 'hello\n')
    git('add', '.')
    git('commit', '-qm', 'init')
    mkdirSync(join(dir, 'b'))
    git('mv', 'a/x', 'b/x')
    const porcelain = git('status', '--porcelain', '-uall')
    assert.equal(deletedPaths(porcelain), 'a/x\n')
    assert.equal(changedPaths(porcelain), 'a/x\nb/x\n')
    const run = (mode) => execFileSync('node', [SCRIPT, mode], { input: porcelain, encoding: 'utf8' })
    assert.equal(run('deleted'), 'a/x\n')
    assert.equal(run('changed'), 'a/x\nb/x\n')
    assert.throws(() => execFileSync('node', [SCRIPT, 'bogus'], { input: '', stdio: 'pipe' }), (e) => e.status === 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T5 the worker finish step builds changed.txt and deleted.txt through porcelain-paths.mjs', () => {
  const wf = readFileSync(WORKFLOW, 'utf8')
  assert.match(wf, /porcelain-paths\.mjs" changed > "\$RUNNER_TEMP\/changed\.txt"/)
  assert.match(wf, /porcelain-paths\.mjs" deleted > "\$RUNNER_TEMP\/deleted\.txt"/)
  assert.doesNotMatch(wf, /grep -E '\^\( D\|D \)'/)
  assert.doesNotMatch(wf, /s\/\^\.\* -> \/\//)
})
