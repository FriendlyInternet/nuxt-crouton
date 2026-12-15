// #3554 — per-app Resend webhook secret: helper rules (T1), CLI contract + workflow wiring (T2).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { pickWebhookSecret } from './webhook-secret.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const script = join(here, 'webhook-secret.mjs')
const bundle = JSON.stringify({ kassa: 'whsec_kassa123', velo: 'whsec_velo456' })

function collect() {
  const msgs = []
  return { msgs, warn: m => msgs.push(m) }
}

test('T1: deploying kassa gets kassa\'s secret, never velo\'s (and velo gets velo\'s)', () => {
  assert.equal(pickWebhookSecret(bundle, 'kassa', () => {}), 'whsec_kassa123')
  assert.equal(pickWebhookSecret(bundle, 'velo', () => {}), 'whsec_velo456')
})

test('T1: an app with no entry gets null, no warning', () => {
  const { msgs, warn } = collect()
  assert.equal(pickWebhookSecret(bundle, 'fanfare', warn), null)
  assert.deepEqual(msgs, [])
})

test('T1: empty, whitespace or undefined bundle → null without warning', () => {
  const { msgs, warn } = collect()
  assert.equal(pickWebhookSecret('', 'kassa', warn), null)
  assert.equal(pickWebhookSecret('   ', 'kassa', warn), null)
  assert.equal(pickWebhookSecret(undefined, 'kassa', warn), null)
  assert.deepEqual(msgs, [])
})

test('T1: invalid JSON → null with one warning that does not leak the input', () => {
  const { msgs, warn } = collect()
  const bad = '{"kassa": "whsec_leakme"'
  assert.equal(pickWebhookSecret(bad, 'kassa', warn), null)
  assert.equal(msgs.length, 1)
  assert.ok(!msgs[0].includes('whsec_leakme'))
  assert.ok(!msgs[0].includes(bad))
})

test('T1: non-object JSON (array, string, null) → null with a warning', () => {
  for (const input of ['["whsec_a"]', '"x"', 'null', '42']) {
    const { msgs, warn } = collect()
    assert.equal(pickWebhookSecret(input, 'kassa', warn), null, input)
    assert.equal(msgs.length, 1, input)
  }
})

test('T1: __proto__ / constructor as app never pick up inherited values', () => {
  assert.equal(pickWebhookSecret(bundle, '__proto__', () => {}), null)
  assert.equal(pickWebhookSecret(bundle, 'constructor', () => {}), null)
  assert.equal(pickWebhookSecret(bundle, 'toString', () => {}), null)
})

test('T1: an empty-string or non-string entry → null', () => {
  assert.equal(pickWebhookSecret(JSON.stringify({ kassa: '' }), 'kassa', () => {}), null)
  assert.equal(pickWebhookSecret(JSON.stringify({ kassa: 5 }), 'kassa', () => {}), null)
})

function run(args, json) {
  const env = { ...process.env }
  delete env.RESEND_WEBHOOK_SECRETS_JSON
  if (json !== undefined) env.RESEND_WEBHOOK_SECRETS_JSON = json
  return spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' })
}

test('T2: CLI prints exactly the app\'s value (no newline) and exits 0', () => {
  const r = run(['kassa'], bundle)
  assert.equal(r.status, 0)
  assert.equal(r.stdout, 'whsec_kassa123')
})

test('T2: CLI with invalid JSON exits 0, empty stdout, ::warning:: on stderr', () => {
  const r = run(['kassa'], '{nope')
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /::warning::/)
})

test('T2: CLI with no bundle exits 0 with empty stdout', () => {
  const r = run(['kassa'])
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})

test('T2: CLI with no app argument exits 2', () => {
  const r = run([], bundle)
  assert.equal(r.status, 2)
  assert.equal(r.stdout, '')
})

test('T2: deploy-app.yml declares the secret and pushes it masked, staging only', () => {
  const wf = readFileSync(join(root, '.github/workflows/deploy-app.yml'), 'utf8')
  const secretsBlock = wf.slice(wf.indexOf('    secrets:'), wf.indexOf('\njobs:'))
  assert.match(secretsBlock, /\n\s+RESEND_WEBHOOK_SECRETS_JSON:/)
  const start = wf.indexOf('- name: Push this app\'s Resend webhook secret (staging)')
  assert.ok(start > 0, 'step present')
  const step = wf.slice(start, wf.indexOf('\n      - name:', start + 10))
  assert.match(step, /scripts\/lib\/webhook-secret\.mjs/)
  assert.match(step, /::add-mask::/)
  assert.match(step, /wrangler secret put NUXT_EMAIL_RESEND_WEBHOOK_SECRET --env staging/)
  assert.match(step, /inputs\.environment == 'staging' && !github\.event\.pull_request\.number/)
  // runs after the shared bundle sync, so the per-app value is the last word
  assert.ok(start > wf.indexOf('- name: Sync explicit Worker secrets (optional override)'))
})
