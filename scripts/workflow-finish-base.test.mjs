// New-build finish base (#4962): run the REAL finish-step bash from work-issue-pidev.yml as a NEW
// build (REV_START empty) on a depth-1 clone, with the base moving after the clone — the shape that
// made #4959 revert #4947's lines. Same harness as workflow-finish-merge-guard.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const YML = readFileSync(new URL('../.github/workflows/work-issue-pidev.yml', import.meta.url), 'utf8').split('\n')

/** The block scalar (`run: |`) that follows the first line matching `anchor`. */
function block(anchor, key) {
  let i = YML.findIndex((l) => l.includes(anchor))
  assert.ok(i >= 0, anchor)
  while (!new RegExp(`^\\s+${key}: \\|`).test(YML[i])) i++
  const indent = YML[i + 1].match(/^ */)[0].length
  const out = []
  for (i++; i < YML.length && (YML[i] === '' || YML[i].match(/^ */)[0].length >= indent); i++) out.push(YML[i].slice(indent))
  return out
}
const FINISH = block('- id: finish', 'run')
const BASELINE = block('- id: baseline', 'run')
const from = FINISH.findIndex((l) => l.startsWith('CONTENT="$RUNNER_TEMP/commit-content"'))
// Through the push (5), up to the base check (5a).
const to = FINISH.findIndex((l) => l.startsWith('# 5a)'))
assert.ok(from >= 0 && to > from, 'finish-step slice found')
const SLICE = FINISH.slice(from, to).join('\n')

const SCRIPTS = new URL('.', import.meta.url).pathname
const SIX = 'l1\nl2\nl3\nl4\nl5\nl6\n'

/** Bare origin with main; the worker's clone is depth 1. `baseMoves(put)` lands on main AFTER the clone. */
function fixture(baseMoves) {
  const root = mkdtempSync(join(tmpdir(), 'ffb-'))
  const seed = join(root, 'seed'); const origin = join(root, 'origin.git'); const dir = join(root, 'work')
  const sh = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' })
  mkdirSync(seed); mkdirSync(join(seed, 'app/pages'), { recursive: true })
  sh(seed, 'init', '-q', '-b', 'main'); sh(seed, 'config', 'user.email', 't@t'); sh(seed, 'config', 'user.name', 't')
  writeFileSync(join(seed, 'F.txt'), SIX); writeFileSync(join(seed, 'a.txt'), 'a\n')
  writeFileSync(join(seed, 'app/pages/x.vue'), '<template>\n  <div>x</div>\n</template>\n')
  sh(seed, 'add', '-A'); sh(seed, 'commit', '-qm', 'b0')
  writeFileSync(join(seed, 'a.txt'), 'a0\n'); sh(seed, 'add', '-A'); sh(seed, 'commit', '-qm', 'b1')
  sh(root, 'clone', '-q', '--bare', seed, origin)
  sh(root, 'clone', '-q', '--depth', '1', `file://${origin}`, dir)
  const git = (...a) => sh(dir, ...a)
  git('config', 'user.email', 't@t'); git('config', 'user.name', 't')
  // The base moves while the worker is busy.
  const put = (f, t) => { writeFileSync(join(seed, f), t); sh(seed, 'add', '-A'); sh(seed, 'commit', '-qm', `base edits ${f}`) }
  baseMoves(put)
  sh(seed, 'push', '-q', origin, 'main')
  return { root, dir, git, origin, put: (f, t) => writeFileSync(join(dir, f), t), originGit: (...a) => sh(origin, ...a) }
}

function runStep(fx) {
  const { root, dir } = fx
  const bin = join(root, 'bin'); const tmp = join(root, 'tmp')
  mkdirSync(bin, { recursive: true }); mkdirSync(tmp, { recursive: true })
  const out = join(root, 'out.txt'); writeFileSync(out, '')
  for (const f of ['finish-base.mjs', 'revise-base.mjs', 'revise-merge-guard.mjs', 'git-push-retry.mjs']) copyFileSync(join(SCRIPTS, f), join(tmp, f))
  writeFileSync(join(bin, 'gh'), '#!/bin/bash\ncase "$1 $2" in\n  "issue view") echo t ;;\nesac\n')
  chmodSync(join(bin, 'gh'), 0o755)
  const prelude = [
    'set -uo pipefail',
    `git status --porcelain -uall | sed 's/^...//; s/^.* -> //' | sort -u > "$RUNNER_TEMP/generated.txt"`,
    ': > "$RUNNER_TEMP/inputs.txt"',
    'NIN=0',
    'NGEN="$(grep -c . "$RUNNER_TEMP/generated.txt" || true)"; NGEN=${NGEN:-0}',
  ].join('\n')
  const script = join(root, 'step.sh')
  writeFileSync(script, `${prelude}\n${SLICE}\necho "BASE_SHA=$BASE_SHA"\n`)
  const r = spawnSync('bash', ['-e', script], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: tmp, GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x',
      ISSUE: '1', BASE: 'main', REV_START: '', REV_BRANCH: '', REV_CONFLICT: '', REV_BASE: '' },
  })
  const all = r.stdout + r.stderr
  return { r, out: all, baseSha: (all.match(/^BASE_SHA=(\w+)$/m) || [])[1], outputs: readFileSync(out, 'utf8') }
}

test('T9 depth-1 clone, base changes F line 1 after the clone, worker changes line 6 -> pushed work-1 keeps both', () => {
  const fx = fixture((put) => put('F.txt', SIX.replace('l1', 'l1 BASE-ADDED')))
  fx.put('F.txt', SIX.replace('l6', 'l6 WORKER'))
  const x = runStep(fx)
  assert.equal(x.r.status, 0, x.out)
  const tip = fx.originGit('rev-parse', 'main').stdout.trim()
  assert.equal(x.baseSha, tip, x.out)
  assert.equal(fx.originGit('show', 'work-1:F.txt').stdout, 'l1 BASE-ADDED\nl2\nl3\nl4\nl5\nl6 WORKER\n')
  const diff = fx.originGit('diff', 'main', 'work-1').stdout
  assert.match(diff, /^\+l6 WORKER$/m)
  assert.doesNotMatch(diff, /^[-+]l1/m, 'the base change on line 1 is not reverted')
})

test('T7 base changes app/pages/x.vue during the run, worker edits only a.txt -> BASE_SHA is the tip, ui-touched says 0', () => {
  const fx = fixture((put) => put('app/pages/x.vue', '<template>\n  <div>x changed</div>\n</template>\n'))
  fx.put('a.txt', 'worker\n')
  const x = runStep(fx)
  assert.equal(x.r.status, 0, x.out)
  assert.equal(x.baseSha, fx.git('rev-parse', 'origin/main').stdout.trim(), x.out)
  assert.equal(fx.git('diff', '--name-only', `${x.baseSha}..HEAD`).stdout.trim(), 'a.txt')
  const ui = spawnSync('node', [join(SCRIPTS, 'ui-touched.mjs'), `${x.baseSha}..HEAD`], { cwd: fx.dir, encoding: 'utf8' })
  assert.equal(ui.stdout.trim(), '0', ui.stdout + ui.stderr)
})

test('conflict: base and worker change the same line -> pushed on the start commit, finish_base_conflict=1', () => {
  const fx = fixture((put) => put('F.txt', SIX.replace('l3', 'l3 BASE')))
  const start = fx.git('rev-parse', 'HEAD').stdout.trim()
  fx.put('F.txt', SIX.replace('l3', 'l3 WORKER'))
  const x = runStep(fx)
  assert.equal(x.r.status, 0, x.out)
  assert.equal(x.baseSha, start)
  assert.match(x.out, /::warning::new build conflicts with main in F\.txt/)
  assert.match(x.outputs, /^finish_base_conflict=1$/m)
  assert.equal(fx.originGit('rev-parse', 'work-1~1').stdout.trim(), start)
  assert.equal(fx.originGit('show', 'work-1:F.txt').stdout, SIX.replace('l3', 'l3 WORKER'))
})

test('T10 wiring: start before the new-build checkout, merge after commit 2, baseline copies the script', () => {
  const idx = (re) => FINISH.findIndex((l) => re.test(l))
  const start = idx(/WORK_START="\$\(node "\$RUNNER_TEMP\/finish-base\.mjs" start "origin\/\$\{BASE\}"\)"/)
  const checkout = idx(/git checkout -f -B "\$BR" "\$WORK_START"/)
  const commit2 = idx(/echo "commit 2:/)
  const merge = idx(/\[ -z "\$\{REV_START:-\}" \] && BASE_SHA="\$\(node "\$RUNNER_TEMP\/finish-base\.mjs" merge "origin\/\$\{BASE\}" "\$WORK_START"\)"/)
  const n = idx(/^N=\$\(\(NIN \+ NGEN\)\)/)
  assert.ok(start >= 0 && checkout > start, 'start runs before the checkout')
  assert.ok(commit2 >= 0 && merge > commit2 && merge < n, 'merge runs after commit 2, before the commit count')
  assert.equal(FINISH.filter((l) => /checkout -f -B "\$BR" "origin\/\$\{BASE\}"/.test(l)).length, 0, 'the newest-base rebuild is gone')
  assert.ok(BASELINE.some((l) => /cp scripts\/finish-base\.mjs "\$RUNNER_TEMP\/finish-base\.mjs"/.test(l)), 'baseline stashes finish-base.mjs')
})
