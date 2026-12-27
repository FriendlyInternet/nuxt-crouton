// #5866 — the Model test set's model preflight passes only when pi lists the exact provider + model,
// retries a failed extension install, and fails after four tries even when the line is present.
// Runs the real list-model.mjs against a fake `pi` on the PATH that always exits 0 (as pi does even
// when an install fails) and prints the fixture output for call N — like setup-pi-check-bridge.test.mjs.
// Run: node --test scripts/eval-golden/list-model.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findModel } from './list-model.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'list-model.mjs')

const HEADER = 'provider       model                context  max-out  thinking  images'
const MISTRAL = `${HEADER}\nmistral        mistral-5-flash      1.0M     256K     yes       yes\nmistral        mistral-5-nano       128K     32K      no        no`
const NO_MISTRAL = `${HEADER}\nclaude-bridge  claude-opus-5-6      1.0M     128K     yes       yes`
const FAILED = 'Warning: Extension package "npm:pi-claude-bridge@0.13.0": failed to install (npm install failed with code 1)'

// outputs[i] is printed on call i+1; the last entry repeats for later calls.
function run (outputs, args) {
  const dir = mkdtempSync(join(tmpdir(), 'list-model-'))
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
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, EVAL_GOLDEN_LIST_WAITS: '0 0 0' }
  })
  const calls = existsSync(join(dir, 'count')) ? Number(readFileSync(join(dir, 'count'), 'utf8').trim()) : 0
  return { code: r.status, calls, out: r.stdout + r.stderr }
}

const FLASH = ['--provider', 'mistral', '--model', 'mistral-5-flash']

// covers: T4
test('the provider + model line present passes after one call', () => {
  const r = run([MISTRAL], FLASH)
  assert.equal(r.code, 0, r.out)
  assert.equal(r.calls, 1)
  assert.match(r.out, /preflight: pi lists mistral mistral-5-flash/)
})

// covers: T4
test('the line missing fails, naming the provider and the model', () => {
  const r = run([NO_MISTRAL], FLASH)
  assert.equal(r.code, 1, r.out)
  assert.equal(r.calls, 1)
  assert.match(r.out, /::error::pi does not list model mistral-5-flash for provider mistral/)
})

// covers: T4
test('a model name that is only a prefix of a listed one does not match', () => {
  const r = run([MISTRAL], ['--provider', 'mistral', '--model', 'mistral-5'])
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /does not list model mistral-5 for provider mistral/)
  assert.equal(findModel(MISTRAL, 'mistral', 'mistral-5'), false)
  assert.equal(findModel(MISTRAL, 'mistral', 'mistral-5-flash'), true)
  assert.equal(findModel(MISTRAL, 'claude-bridge', 'mistral-5-flash'), false)
})

// covers: T4
test('a failed install then a clean listing with the line passes on the second call', () => {
  const r = run([FAILED, MISTRAL], FLASH)
  assert.equal(r.code, 0, r.out)
  assert.equal(r.calls, 2)
  assert.match(r.out, /preflight: pi lists mistral mistral-5-flash/)
})

// covers: T4
test('failed to install on every call fails after four tries, even with the line present', () => {
  const r = run([`${FAILED}\n${MISTRAL}`], FLASH)
  assert.equal(r.code, 1, r.out)
  assert.equal(r.calls, 4)
  assert.match(r.out, /::error::pi extensions failed to install/)
})
