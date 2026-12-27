// sync-epic-branch.sh (#2475, #5885): runs the REAL script against a throw-away bare `origin`.
// T1 — a clash with main: exit 0, the warning + clashing file logged, the epic branch untouched,
//      and no GitHub comment (a fake `gh` on PATH records every call).
// T2 — no clash: main is merged into the epic branch and pushed, as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'sync-epic-branch.sh')
const EPIC = 'epic/9-x'
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout.trim()
}

/** A bare origin + a clone on main; the epic branch changes f.txt; main then changes `mainFile`. */
function setup(mainFile) {
  const tmp = mkdtempSync(join(tmpdir(), 'epic-sync-'))
  const origin = join(tmp, 'origin.git')
  const clone = join(tmp, 'clone')
  git(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
  git(tmp, 'clone', '-q', origin, clone)
  git(clone, 'config', 'user.name', 'test')
  git(clone, 'config', 'user.email', 'test@example.test')
  git(clone, 'checkout', '-q', '-b', 'main')
  writeFileSync(join(clone, 'f.txt'), 'base\n')
  git(clone, 'add', '.')
  git(clone, 'commit', '-q', '-m', 'base')
  git(clone, 'push', '-q', 'origin', 'main')
  git(clone, 'checkout', '-q', '-b', EPIC)
  writeFileSync(join(clone, 'f.txt'), 'epic\n')
  git(clone, 'commit', '-q', '-am', 'epic')
  git(clone, 'push', '-q', 'origin', EPIC)
  git(clone, 'checkout', '-q', 'main')
  writeFileSync(join(clone, mainFile), 'main\n')
  git(clone, 'add', '.')
  git(clone, 'commit', '-q', '-m', 'main change')
  git(clone, 'push', '-q', 'origin', 'main')
  const bin = join(tmp, 'bin')
  mkdirSync(bin)
  const ghLog = join(tmp, 'gh.log')
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash\necho "$*" >> "${ghLog}"\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  return { tmp, clone, bin, ghLog }
}

function run({ tmp, clone, bin }) {
  return spawnSync('bash', [SCRIPT, EPIC, '9'], {
    cwd: clone,
    encoding: 'utf8',
    env: { ...GIT_ENV, PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r', RUNNER_TEMP: tmp }
  })
}

const remoteTip = (clone, ref) => git(clone, 'ls-remote', 'origin', `refs/heads/${ref}`).split('\t')[0]

// covers: T1
test('T1: a clash with main exits 0, logs the file, leaves the epic branch alone and posts nothing', (t) => {
  const s = setup('f.txt')
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }))
  const before = remoteTip(s.clone, EPIC)
  const r = run(s)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /::warning::epic-sync: merge conflict/)
  assert.match(r.stdout, /^f\.txt$/m)
  assert.equal(remoteTip(s.clone, EPIC), before)
  const calls = existsSync(s.ghLog) ? readFileSync(s.ghLog, 'utf8') : ''
  assert.ok(!calls.split('\n').some(l => l.includes('-X POST')), `gh was asked to post: ${calls}`)
  assert.equal(git(s.clone, 'symbolic-ref', '--short', 'HEAD'), 'main')
})

// covers: T2
test('T2: without a clash main is merged into the epic branch and pushed', (t) => {
  const s = setup('g.txt')
  t.after(() => rmSync(s.tmp, { recursive: true, force: true }))
  const r = run(s)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /now at/)
  const main = remoteTip(s.clone, 'main')
  const epic = remoteTip(s.clone, EPIC)
  git(s.clone, 'fetch', '-q', 'origin', EPIC)
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', main, epic], { cwd: s.clone, env: GIT_ENV })
  assert.equal(anc.status, 0, 'the epic tip does not contain main')
})
