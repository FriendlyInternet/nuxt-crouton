/**
 * #3441 contract — the production email-key check runs as tested code, not workflow bash.
 *
 *   node --test scripts/email-key-check.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { emailKeyDecision } from './email-key-check.mjs'

const BUNDLE_KEY = '{"NUXT_EMAIL_RESEND_API_KEY":"re_secret_value_123"}'
const WORKER_KEY = '[{"name":"NUXT_EMAIL_RESEND_API_KEY","type":"secret_text"}]'
const d = o => emailKeyDecision({ app: 'velo', isEmail: true, bundleJson: '', workerListJson: '[]', ...o })

test('T1 before: key only in WORKER_SECRETS_JSON → pass', () => {
  const r = d({ phase: 'before', bundleJson: BUNDLE_KEY, workerListJson: '[]' })
  assert.equal(r.result, 'pass')
  assert.match(r.message, /WORKER_SECRETS_JSON/)
})

test('T2 before: key only on the Worker → pass', () => {
  const r = d({ phase: 'before', bundleJson: '{"OTHER":"x"}', workerListJson: WORKER_KEY })
  assert.equal(r.result, 'pass')
  assert.match(r.message, /production Worker/)
})

test('T3 before: key nowhere → stop, names the app, no secret value', () => {
  const r = d({ phase: 'before', bundleJson: '{"OTHER":"s3cr3t-other"}', workerListJson: '[{"name":"BETTER_AUTH_SECRET"}]' })
  assert.equal(r.result, 'stop')
  assert.ok(r.message.includes('velo'))
  assert.ok(r.message.includes('Deploy stopped.'))
  assert.ok(!r.message.includes('s3cr3t-other'))
  assert.equal(d({ phase: 'before', bundleJson: '', workerListJson: '' }).result, 'stop')
})

test('T4 after: ignores the bundle — Worker missing → stop, Worker present → pass', () => {
  const miss = d({ phase: 'after', bundleJson: BUNDLE_KEY, workerListJson: '[]' })
  assert.equal(miss.result, 'stop')
  assert.ok(miss.message.includes('velo') && !miss.message.includes('re_secret_value_123'))
  assert.equal(d({ phase: 'after', bundleJson: '', workerListJson: WORKER_KEY }).result, 'pass')
})

test('T5 non-email app → skip in both phases, even with no key anywhere', () => {
  for (const phase of ['before', 'after']) {
    assert.equal(d({ phase, isEmail: false, bundleJson: '', workerListJson: '' }).result, 'skip')
  }
  assert.throws(() => d({ phase: 'sideways' }), /unknown phase/)
})

const CLI = new URL('./email-key-check.mjs', import.meta.url).pathname
function run(args, { stdin = '[]', secrets = '', email = true, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'email-key-check-'))
  const cfg = join(dir, 'deploy.config.json')
  writeFileSync(cfg, JSON.stringify({ layerPackages: email ? '@fyit/crouton-core @fyit/crouton-email' : '@fyit/crouton-core' }))
  return spawnSync(process.execPath, [CLI, ...args.map(a => (a === '<cfg>' ? cfg : a))], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, RESEND_PROD_KEY_SET: '', SECRETS_JSON: secrets, APP: 'velo', ...env },
  })
}

test('T6 CLI: exit 0 on pass/skip, 1 with ::error:: on stop, 2 on bad phase', () => {
  const pass = run(['before', '<cfg>'], { secrets: BUNDLE_KEY })
  assert.equal(pass.status, 0)
  assert.match(pass.stdout, /^✓ /)
  assert.equal(run(['after', '<cfg>'], { stdin: WORKER_KEY }).status, 0)
  assert.equal(run(['before', '<cfg>'], { email: false, stdin: '' }).status, 0)
  const stop = run(['before', '<cfg>'], { stdin: '[]', secrets: '{}' })
  assert.equal(stop.status, 1)
  assert.match(stop.stdout, /::error::email key missing for PRODUCTION — velo/)
  const after = run(['after', '<cfg>'], { stdin: '[]', secrets: BUNDLE_KEY })
  assert.equal(after.status, 1)
  assert.match(after.stdout, /::error::/)
  assert.equal(run(['sideways', '<cfg>']).status, 2)
  assert.equal(run(['before']).status, 2)
})

const wf = readFileSync(new URL('../.github/workflows/deploy-app.yml', import.meta.url), 'utf8')
function stepBlock(name) {
  const start = wf.indexOf(`- name: ${name}`)
  assert.notEqual(start, -1, `step not found: ${name}`)
  const next = wf.indexOf('\n      - name:', start + 1)
  return wf.slice(start, next === -1 ? undefined : next)
}

test('T7 wiring: both production steps call the script, APP in env, no ${{ in run', () => {
  for (const [name, phase] of [['Require email key for production (before deploy)', 'before'], ['Confirm email key on the production Worker', 'after']]) {
    const blk = stepBlock(name)
    assert.ok(blk.includes("inputs.environment == 'production'"), `${name}: production only`)
    assert.ok(blk.includes(`email-key-check.mjs" ${phase} deploy.config.json`), `${name}: calls the check`)
    assert.match(blk, /\n {10}APP: \$\{\{ inputs\.app \}\}/, `${name}: APP in env`)
    const run = blk.slice(blk.indexOf('run: |'))
    assert.ok(!run.includes('${{'), `${name}: no expression inside run`)
    assert.ok(run.includes('| node "$GITHUB_WORKSPACE/scripts/email-key-check.mjs"'), `${name}: Worker list piped on stdin`)
  }
  assert.ok(stepBlock('Require email key for production (before deploy)').includes('SECRETS_JSON: ${{ secrets.WORKER_SECRETS_JSON }}'))
  assert.ok(!wf.includes('bundle-has-key'), 'orphaned bundle-has-key CLI no longer called')
})

// covers: #5302 — before phase passes when RESEND_API_KEY_PRODUCTION will be pushed; after phase unchanged
test('T8 before: neither key + prodKeySet → pass; without it → stop naming both remedies; after unchanged', () => {
  const pushed = d({ phase: 'before', bundleJson: '{}', workerListJson: '[]', prodKeySet: true })
  assert.equal(pushed.result, 'pass')
  assert.match(pushed.message, /RESEND_API_KEY_PRODUCTION/)
  const stop = d({ phase: 'before', bundleJson: '{}', workerListJson: '[]', prodKeySet: false })
  assert.equal(stop.result, 'stop')
  assert.match(stop.message, /RESEND_API_KEY_PRODUCTION/)
  assert.match(stop.message, /WORKER_SECRETS_JSON/)
  assert.ok(stop.message.includes('Deploy stopped.'))
  assert.equal(d({ phase: 'before', bundleJson: BUNDLE_KEY, workerListJson: '[]', prodKeySet: false }).result, 'pass')
  assert.equal(d({ phase: 'before', bundleJson: '', workerListJson: WORKER_KEY, prodKeySet: false }).result, 'pass')
  assert.equal(d({ phase: 'before', isEmail: false, prodKeySet: true }).result, 'skip')
  assert.equal(d({ phase: 'after', workerListJson: WORKER_KEY, prodKeySet: true }).result, 'pass')
  const afterMiss = d({ phase: 'after', workerListJson: '[]', prodKeySet: true })
  assert.equal(afterMiss.result, 'stop')
  assert.match(afterMiss.message, /RESEND_API_KEY_PRODUCTION/)
})

// covers: #5302 — the CLI reads only the RESEND_PROD_KEY_SET flag, never staging's RESEND_API_KEY
test('T9 CLI: RESEND_PROD_KEY_SET=1 → exit 0; staging RESEND_API_KEY alone → exit 1', () => {
  const ok = run(['before', '<cfg>'], { stdin: '[]', secrets: '{}', env: { RESEND_PROD_KEY_SET: '1' } })
  assert.equal(ok.status, 0)
  assert.match(ok.stdout, /RESEND_API_KEY_PRODUCTION/)
  const stagingOnly = run(['before', '<cfg>'], { stdin: '[]', secrets: '{}', env: { RESEND_PROD_KEY_SET: '', RESEND_API_KEY: 're_x' } })
  assert.equal(stagingOnly.status, 1)
  assert.ok(!stagingOnly.stdout.includes('re_x'))
})

const PER_APP_LOOKUP = "secrets[format('RESEND_API_KEY_PRODUCTION_{0}', inputs.app)]"
const LITERAL_PER_APP = /RESEND_API_KEY_PRODUCTION_(KASSA|KDM|VELO)\b/
const SHARED_SECRET_READ = /secrets\.RESEND_API_KEY_PRODUCTION\b/

// covers: T5 — #5351: the before step gets the flag from the site's own secret, looked up per app
test('T10 wiring: before step sets RESEND_PROD_KEY_SET from RESEND_API_KEY_PRODUCTION_<APP>', () => {
  const blk = stepBlock('Require email key for production (before deploy)')
  assert.ok(blk.includes(`RESEND_PROD_KEY_SET: \${{ ${PER_APP_LOOKUP} != '' && '1' || '' }}`))
  assert.ok(!LITERAL_PER_APP.test(blk), 'no hard-coded per-app secret name')
  assert.ok(!SHARED_SECRET_READ.test(blk), 'never reads the shared secret')
})

// covers: T5 — #5351: the push step: production only, before Confirm, per-app secret only, value never echoed
test('T11 wiring: push step pushes RESEND_API_KEY_PRODUCTION_<APP> before the Confirm step', () => {
  const name = 'Push production email key (from RESEND_API_KEY_PRODUCTION_<APP>)'
  const blk = stepBlock(name)
  assert.ok(wf.indexOf(`- name: ${name}`) < wf.indexOf('- name: Confirm email key on the production Worker'), 'sits before Confirm')
  assert.ok(blk.includes("if: ${{ inputs.environment == 'production' }}"), 'production only')
  assert.ok(blk.includes('email-probe.mjs" detect deploy.config.json'), 'detects the email app inline')
  assert.ok(blk.includes(`PROD_EMAIL_KEY: \${{ ${PER_APP_LOOKUP} }}`), 'reads the per-app production secret')
  assert.match(blk, /\n {10}APP: \$\{\{ inputs\.app \}\}/, 'APP in env')
  assert.ok(!LITERAL_PER_APP.test(blk), 'no hard-coded per-app secret name')
  assert.ok(!SHARED_SECRET_READ.test(blk), 'never reads the shared secret')
  assert.ok(!/secrets\.RESEND_API_KEY\b(?!_)/.test(blk), 'never reads staging RESEND_API_KEY')
  const run = blk.slice(blk.indexOf('run: |'))
  assert.ok(!run.includes('${{'), 'no expression inside run')
  assert.ok(!run.includes('--env'), 'top-level (production) Worker')
  assert.ok(!/echo [^\n]*\$PROD_EMAIL_KEY/.test(run), 'never echoes the key')
  assert.ok(run.includes(`printf '%s' "$PROD_EMAIL_KEY" | npx wrangler secret put NUXT_EMAIL_RESEND_API_KEY`))
})

// covers: T6 — #5351: no workflow reads or declares the shared RESEND_API_KEY_PRODUCTION secret
test('T12 wiring: no workflow reads or declares the shared RESEND_API_KEY_PRODUCTION', () => {
  const dir = new URL('../.github/workflows/', import.meta.url)
  const files = readdirSync(dir).filter(f => /\.ya?ml$/.test(f))
  assert.ok(files.includes('deploy-app.yml'), 'scanned the workflows folder')
  for (const f of files) {
    const text = readFileSync(new URL(f, dir), 'utf8')
    assert.ok(!/secrets\.RESEND_API_KEY_PRODUCTION(?!_)/.test(text), `${f}: reads the shared secret`)
    assert.ok(!/^\s*RESEND_API_KEY_PRODUCTION:/m.test(text), `${f}: declares the shared secret`)
  }
})

// covers: T1 — #5351: before phase, prodKeySet for kdm → pass naming kdm's own secret
test('T13 before: kdm + prodKeySet → pass naming RESEND_API_KEY_PRODUCTION_KDM', () => {
  const r = d({ app: 'kdm', phase: 'before', bundleJson: '{}', workerListJson: '[]', prodKeySet: true })
  assert.equal(r.result, 'pass')
  assert.ok(r.message.includes('RESEND_API_KEY_PRODUCTION_KDM'))
})

// covers: T2 — #5351: before phase, no key for kdm → stop naming kdm's secret and the bundle remedy
test('T14 before: kdm, no key anywhere → stop naming RESEND_API_KEY_PRODUCTION_KDM and WORKER_SECRETS_JSON', () => {
  const r = d({ app: 'kdm', phase: 'before', bundleJson: '{}', workerListJson: '[]' })
  assert.equal(r.result, 'stop')
  assert.ok(r.message.includes('RESEND_API_KEY_PRODUCTION_KDM'))
  assert.ok(r.message.includes('WORKER_SECRETS_JSON'))
})

// covers: T3 — #5351: after phase, no key on kdm's Worker → stop naming kdm's secret
test('T15 after: kdm, no key on the Worker → stop naming RESEND_API_KEY_PRODUCTION_KDM', () => {
  const r = d({ app: 'kdm', phase: 'after', workerListJson: '[]' })
  assert.equal(r.result, 'stop')
  assert.ok(r.message.includes('RESEND_API_KEY_PRODUCTION_KDM'))
})

// covers: T4 — #5351: no message names the bare shared secret; the CLI names the per-app one
test('T16 messages never name the shared secret; CLI with APP=kdm names RESEND_API_KEY_PRODUCTION_KDM', () => {
  const shared = /RESEND_API_KEY_PRODUCTION(?!_)/
  for (const app of ['kdm', 'velo']) {
    for (const phase of ['before', 'after']) {
      for (const prodKeySet of [true, false]) {
        const r = d({ app, phase, bundleJson: '{}', workerListJson: '[]', prodKeySet })
        assert.ok(!shared.test(r.message), `${app}/${phase}/${prodKeySet}: ${r.message}`)
      }
    }
  }
  const ok = run(['before', '<cfg>'], { stdin: '[]', secrets: '{}', env: { APP: 'kdm', RESEND_PROD_KEY_SET: '1' } })
  assert.equal(ok.status, 0)
  assert.ok(ok.stdout.includes('RESEND_API_KEY_PRODUCTION_KDM'))
})
