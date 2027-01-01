// #6098: the preview-screenshot job works out the line-level ui-touched answer for a PR.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prUiTouched } from './pr-ui-touched.mjs'

const SCRIPT = fileURLToPath(new URL('./pr-ui-touched.mjs', import.meta.url))
const BASE = 'b'.repeat(40)
const MB = 'm'.repeat(40)
const HEAD = 'h'.repeat(40)

// A fake `run`: answers by command, records calls; `fail` names the step that throws.
function fakeRun({ fail, ui = '0\n' } = {}) {
  const calls = []
  const run = (cmd, args) => {
    calls.push([cmd, ...args])
    const joined = args.join(' ')
    if (cmd === 'gh' && joined.includes('/pulls/')) { if (fail === 'pull') throw new Error('HTTP 404'); return `${BASE}\n` }
    if (cmd === 'gh' && joined.includes('/compare/')) { if (fail === 'compare') throw new Error('HTTP 500'); return `${MB}\n` }
    if (cmd === 'git') { if (fail === 'fetch') throw new Error('fatal: not our ref'); return '' }
    return ui
  }
  return { run, calls }
}

// covers: T5
test('prUiTouched: a good run gives 0 and runs the four steps in order', () => {
  const f = fakeRun()
  assert.deepEqual(prUiTouched({ repo: 'o/r', pr: '6077', head: HEAD, run: f.run }), { value: '0' })
  assert.deepEqual(f.calls[0], ['gh', 'api', 'repos/o/r/pulls/6077', '--jq', '.base.sha'])
  assert.deepEqual(f.calls[1], ['gh', 'api', `repos/o/r/compare/${BASE}...${HEAD}`, '--jq', '.merge_base_commit.sha'])
  assert.deepEqual(f.calls[2], ['git', 'fetch', '--depth=1', 'origin', MB, HEAD])
  assert.match(f.calls[3][1], /ui-touched\.mjs$/)
  assert.equal(f.calls[3][2], `${MB}..${HEAD}`)
})

// covers: T5
test('prUiTouched: ui-touched printing 1 (or anything else) gives 1', () => {
  assert.equal(prUiTouched({ repo: 'o/r', pr: '1', head: HEAD, run: fakeRun({ ui: '1\n' }).run }).value, '1')
  const odd = prUiTouched({ repo: 'o/r', pr: '1', head: HEAD, run: fakeRun({ ui: 'huh' }).run })
  assert.equal(odd.value, '1')
  assert.match(odd.warning, /ui-touched/)
})

// covers: T5
test('prUiTouched: a failed pull lookup, compare or fetch gives 1 with a warning naming the step', () => {
  for (const [fail, name] of [['pull', /pull lookup/], ['compare', /compare/], ['fetch', /fetch/]]) {
    const r = prUiTouched({ repo: 'o/r', pr: '1', head: HEAD, run: fakeRun({ fail }).run })
    assert.equal(r.value, '1', fail)
    assert.match(r.warning, name, fail)
  }
  const missing = prUiTouched({ repo: 'o/r', pr: '', head: HEAD, run: fakeRun().run })
  assert.equal(missing.value, '1')
  assert.match(missing.warning, /missing/)
})

// CLI with fake gh/git first on PATH. ui-touched.mjs then runs `git diff` on the stub (empty → 0).
function runCli({ ghExit }) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-ui-touched-'))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n[ ${ghExit} = 0 ] || exit ${ghExit}\ncase "$*" in *compare*) echo ${MB};; *) echo ${BASE};; esac\n`)
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$1" in merge-base) echo ${MB};; esac\nexit 0\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  chmodSync(join(bin, 'git'), 0o755)
  const envFile = join(dir, 'github_env')
  writeFileSync(envFile, '')
  let status = 0
  let out = ''
  try {
    out = execFileSync(process.execPath, [SCRIPT, '--pr', '6077', '--head', HEAD], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_ENV: envFile }
    })
  } catch (e) { status = e.status; out = String(e.stdout) }
  return { status, out, env: readFileSync(envFile, 'utf8') }
}

// covers: T5
test('CLI: writes UI_TOUCHED=0 on a good run and UI_TOUCHED=1 when gh fails, exiting 0 both times', () => {
  const good = runCli({ ghExit: 0 })
  assert.equal(good.status, 0)
  assert.equal(good.env, 'UI_TOUCHED=0\n')
  const bad = runCli({ ghExit: 1 })
  assert.equal(bad.status, 0)
  assert.equal(bad.env, 'UI_TOUCHED=1\n')
  assert.match(bad.out, /::warning::pr-ui-touched: pull lookup failed/)
})
