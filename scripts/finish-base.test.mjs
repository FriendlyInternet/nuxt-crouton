// New-build finish base (#4962): commit the worker's files on the commit it started from, then
// merge the newest base in — so a change that reached the base during the run is never reverted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideStart, workStart, mergeBase } from './finish-base.mjs'

const SIX = 'l1\nl2\nl3\nl4\nl5\nl6\n'

/**
 * `main` starts with F (6 lines), D and pnpm-lock.yaml; the worker's start commit is that tip.
 * `baseMoves(put)` adds commits to main after the start; HEAD is then left on the start commit,
 * detached, exactly like the worker's checkout at finish time.
 */
function repo(baseMoves = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'finbase-'))
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@t'); git('config', 'user.name', 't')
  const write = (f, t) => writeFileSync(join(dir, f), t)
  const put = (f, t) => { write(f, t); git('add', '-A'); git('commit', '-qm', `edit ${f}`) }
  write('F.txt', SIX); write('D.txt', 'd\n'); write('G.txt', 'g\n'); write('pnpm-lock.yaml', 'lockfileVersion: 9\nfoo: 1\n')
  git('add', '-A'); git('commit', '-qm', 'start')
  const start = git('rev-parse', 'HEAD')
  baseMoves(put)
  git('checkout', '-q', '--detach', start)
  const read = (f) => readFileSync(join(dir, f), 'utf8')
  /** The worker's commit on the start commit (what the finish step's stage_bucket + commit do). */
  const commit = (edits) => {
    for (const [f, t] of Object.entries(edits)) {
      if (t === null) git('rm', '-q', f)
      else { write(f, t); git('add', '--', f) }
    }
    git('commit', '-qm', 'worker')
    return git('rev-parse', 'HEAD')
  }
  return { dir, git, start, read, commit, exists: (f) => existsSync(join(dir, f)) }
}

test('T1 base changed F line 1 during the run, worker changed F line 6 -> both kept, 2-parent merge', () => {
  const r = repo((put) => put('F.txt', SIX.replace('l1', 'l1 BASE-ADDED')))
  const ws = workStart({ cwd: r.dir, baseRef: 'main' })
  assert.equal(ws.sha, r.start); assert.equal(ws.warning, '')
  const workerCommit = r.commit({ 'F.txt': SIX.replace('l6', 'l6 WORKER') })
  const tip = r.git('rev-parse', 'main')
  const m = mergeBase({ cwd: r.dir, baseRef: 'main', workStart: ws.sha })
  assert.equal(m.action, 'merged')
  assert.equal(m.baseSha, tip)
  assert.equal(r.read('F.txt'), 'l1 BASE-ADDED\nl2\nl3\nl4\nl5\nl6 WORKER\n')
  assert.deepEqual(r.git('rev-list', '--parents', '-n1', 'HEAD').split(' ').slice(1), [workerCommit, tip])
  // The PR diff against BASE_SHA shows only the worker's change.
  assert.equal(r.git('diff', '--name-only', `${m.baseSha}..HEAD`), 'F.txt')
  assert.match(r.git('diff', `${m.baseSha}..HEAD`), /^-l6\n\+l6 WORKER$/m)
  assert.doesNotMatch(r.git('diff', `${m.baseSha}..HEAD`), /BASE-ADDED/)
})

test('T2 base and worker change the same line -> conflict, merge aborted, HEAD = worker commit, baseSha = workStart', () => {
  const r = repo((put) => put('F.txt', SIX.replace('l3', 'l3 BASE')))
  const ws = workStart({ cwd: r.dir, baseRef: 'main' })
  const workerCommit = r.commit({ 'F.txt': SIX.replace('l3', 'l3 WORKER') })
  const m = mergeBase({ cwd: r.dir, baseRef: 'main', workStart: ws.sha })
  assert.equal(m.action, 'conflict')
  assert.equal(m.baseSha, r.start)
  assert.deepEqual(m.conflicts, ['F.txt'])
  assert.equal(r.git('rev-parse', 'HEAD'), workerCommit)
  assert.equal(r.git('rev-parse', 'HEAD~1'), r.start)
  assert.ok(!r.exists('.git/MERGE_HEAD'), 'merge aborted')
  assert.equal(r.git('status', '--porcelain'), '', 'clean tree')
})

test('T3 base did not move -> no merge commit; nothing committed -> no merge either', () => {
  const r = repo()
  const ws = workStart({ cwd: r.dir, baseRef: 'main' })
  const workerCommit = r.commit({ 'F.txt': SIX.replace('l6', 'l6 WORKER') })
  const m = mergeBase({ cwd: r.dir, baseRef: 'main', workStart: ws.sha })
  assert.equal(m.action, 'none')
  assert.equal(r.git('rev-parse', 'HEAD'), workerCommit)

  const moved = repo((put) => put('G.txt', 'g2\n'))
  const ws2 = workStart({ cwd: moved.dir, baseRef: 'main' })
  const m2 = mergeBase({ cwd: moved.dir, baseRef: 'main', workStart: ws2.sha })
  assert.equal(m2.action, 'none')
  assert.equal(moved.git('rev-parse', 'HEAD'), moved.start)
})

test('T4 HEAD not an ancestor of the base -> base tip with a warning (today\'s path)', () => {
  assert.deepEqual(decideStart({ headIsAncestor: true }), { useHead: true })
  const d = decideStart({ headIsAncestor: false })
  assert.equal(d.useHead, false)
  assert.match(d.warning, /not an ancestor .*#4962/)

  // Worker sits on main; the base is an epic branch that diverged from an older commit.
  const r = repo()
  r.git('checkout', '-q', '-b', 'epic', r.start)
  r.git('reset', '-q', '--hard', r.start)
  writeFileSync(join(r.dir, 'E.txt'), 'e\n'); r.git('add', '-A'); r.git('commit', '-qm', 'epic')
  r.git('checkout', '-q', '-b', 'mainmoved', r.start)
  writeFileSync(join(r.dir, 'M.txt'), 'm\n'); r.git('add', '-A'); r.git('commit', '-qm', 'main moved')
  const ws = workStart({ cwd: r.dir, baseRef: 'epic' })
  assert.equal(ws.sha, r.git('rev-parse', 'epic'))
  assert.match(ws.warning, /not an ancestor of epic/)
})

test('T5 worker deleted D, base changed G -> D still deleted, G change kept', () => {
  const r = repo((put) => put('G.txt', 'g BASE\n'))
  const ws = workStart({ cwd: r.dir, baseRef: 'main' })
  r.commit({ 'D.txt': null })
  const m = mergeBase({ cwd: r.dir, baseRef: 'main', workStart: ws.sha })
  assert.equal(m.action, 'merged')
  assert.ok(!r.exists('D.txt'), 'D stays deleted')
  assert.equal(r.read('G.txt'), 'g BASE\n')
  assert.equal(r.git('diff', '--name-status', `${m.baseSha}..HEAD`), 'D\tD.txt')
})

test('T6 base and worker change pnpm-lock.yaml on the same line -> conflict, aborted, worker lockfile intact, base untouched', () => {
  const r = repo((put) => put('pnpm-lock.yaml', 'lockfileVersion: 9\nfoo: 2\n'))
  const baseTip = r.git('rev-parse', 'main')
  const ws = workStart({ cwd: r.dir, baseRef: 'main' })
  r.commit({ 'pnpm-lock.yaml': 'lockfileVersion: 9\nfoo: 3\n' })
  const m = mergeBase({ cwd: r.dir, baseRef: 'main', workStart: ws.sha })
  assert.equal(m.action, 'conflict')
  assert.deepEqual(m.conflicts, ['pnpm-lock.yaml'])
  assert.ok(!r.exists('.git/MERGE_HEAD'))
  assert.equal(r.git('show', 'HEAD:pnpm-lock.yaml'), 'lockfileVersion: 9\nfoo: 3')
  assert.equal(r.git('rev-parse', 'main'), baseTip)
  rmSync(r.dir, { recursive: true, force: true })
})
