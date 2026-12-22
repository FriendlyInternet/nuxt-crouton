// #5529 — setup-pi's provider preflight retries a failed pi extension install (short npm outage)
// and still fails at once on a real version mismatch. Runs the real check-bridge.sh against a fake
// `pi` on the PATH that always exits 0 (as pi does even when an install fails) and prints the
// fixture output for call N.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(ROOT, '.github/actions/setup-pi/check-bridge.sh')
const ACTION = join(ROOT, '.github/actions/setup-pi/action.yml')

const FAILED = 'Warning: Extension package "npm:pi-claude-bridge@0.9.3": failed to install (npm install failed with code 1)\nprovider  model\nanthropic  sonnet'
const OK = 'provider  model\nclaude-bridge  opus\nclaude-bridge  sonnet'
const MISSING = 'provider  model\nanthropic  sonnet'
const ERROR_TEXT = '::error::pi does not list a claude-bridge provider'

// outputs[i] is printed on call i+1; the last entry repeats for later calls.
function run (outputs) {
  const dir = mkdtempSync(join(tmpdir(), 'check-bridge-'))
  outputs.forEach((o, i) => writeFileSync(join(dir, `out${i + 1}`), o + '\n'))
  const pi = join(dir, 'pi')
  writeFileSync(pi, `#!/usr/bin/env bash
D="${dir}"
N=$(( $(cat "$D/count" 2>/dev/null || echo 0) + 1 ))
echo "$N" > "$D/count"
F="$D/out$N"; [ -f "$F" ] || F="$D/out${outputs.length}"
cat "$F"
exit 0
`)
  chmodSync(pi, 0o755)
  const r = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SETUP_PI_RETRY_WAITS: '0 0 0' }
  })
  const calls = existsSync(join(dir, 'count')) ? Number(readFileSync(join(dir, 'count'), 'utf8').trim()) : 0
  return { code: r.status, calls, out: r.stdout + r.stderr }
}

test('T1 — a failed install then success on the second call passes with a notice', () => {
  const r = run([FAILED, OK])
  assert.equal(r.code, 0, r.out)
  assert.equal(r.calls, 2)
  assert.match(r.out, /::notice::pi extensions installed on attempt 2/)
  assert.match(r.out, /preflight: claude-bridge provider registered \(2 models\)/)
})

test('T2 — every call failing to install gives up after four tries with the error', () => {
  const r = run([FAILED])
  assert.equal(r.code, 1, r.out)
  assert.equal(r.calls, 4)
  assert.ok(r.out.includes(ERROR_TEXT), r.out)
})

test('T3 — claude-bridge missing with no failed install fails after one call (no retry)', () => {
  const r = run([MISSING, OK])
  assert.equal(r.code, 1, r.out)
  assert.equal(r.calls, 1)
  assert.ok(r.out.includes(ERROR_TEXT), r.out)
})

test('T4 — working at once passes after one call with no notice', () => {
  const r = run([OK])
  assert.equal(r.code, 0, r.out)
  assert.equal(r.calls, 1)
  assert.doesNotMatch(r.out, /::notice::/)
})

test('T5 — another extension failing to install still passes when claude-bridge is listed', () => {
  const r = run(['Warning: Extension package "npm:other-ext@1.0.0": failed to install\n' + OK])
  assert.equal(r.code, 0, r.out)
  assert.equal(r.calls, 1)
})

test('T6 — action.yml provider preflight step calls check-bridge.sh, not an inline pi call', () => {
  const yml = readFileSync(ACTION, 'utf8')
  const start = yml.indexOf('- name: Preflight — pi registers the claude-bridge provider')
  assert.ok(start >= 0, 'provider preflight step not found')
  const rest = yml.slice(start + 1)
  const next = rest.indexOf('\n    - name:')
  const step = next >= 0 ? rest.slice(0, next) : rest
  assert.match(step, /run: bash "\$GITHUB_ACTION_PATH\/check-bridge\.sh"/)
  assert.doesNotMatch(step, /pi --approve --list-models/)
})
