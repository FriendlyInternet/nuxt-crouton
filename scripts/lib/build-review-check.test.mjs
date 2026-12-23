// covers: T4 (#5631) — the "Build review" check: names, when it counts as running, how it closes
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkName, CHECK_NAMES, isReviewRunning, closeConclusion, APP_SLUG, EXPIRE_MS } from './build-review-check.mjs'

const now = Date.parse('2026-12-23T12:00:00Z')
const ago = (min) => new Date(now - min * 60 * 1000).toISOString()
const run = (o = {}) => ({ name: 'Build review', status: 'in_progress', conclusion: null, started_at: ago(5), app: { slug: 'nuxt-harness' }, ...o })

test('checkName gives the three names', () => {
  assert.equal(checkName(''), 'Build review')
  assert.equal(checkName(undefined), 'Build review')
  assert.equal(checkName('body'), 'Build review (body)')
  assert.equal(checkName('outside'), 'Build review (outside)')
  assert.deepEqual(CHECK_NAMES, ['Build review', 'Build review (body)', 'Build review (outside)'])
  assert.equal(APP_SLUG, 'nuxt-harness')
  assert.equal(EXPIRE_MS, 35 * 60 * 1000)
})

test('isReviewRunning: true at 34 min, false at 36 min', () => {
  assert.equal(isReviewRunning([run({ started_at: ago(34) })], now), true)
  assert.equal(isReviewRunning([run({ started_at: ago(36) })], now), false)
})

test('isReviewRunning: false for a completed check, another app, or no check', () => {
  assert.equal(isReviewRunning([run({ status: 'completed', conclusion: 'success' })], now), false)
  assert.equal(isReviewRunning([run({ app: { slug: 'someone-else' } })], now), false)
  assert.equal(isReviewRunning([run({ app: undefined })], now), false)
  assert.equal(isReviewRunning([], now), false)
  assert.equal(isReviewRunning(undefined, now), false)
  assert.equal(isReviewRunning([run({ name: 'CI Gate' })], now), false)
})

test('isReviewRunning: a body/outside review counts; one running next to a finished one → true', () => {
  assert.equal(isReviewRunning([run({ name: 'Build review (outside)' })], now), true)
  const done = run({ name: 'Build review (body)', status: 'completed', conclusion: 'success' })
  assert.equal(isReviewRunning([done, run()], now), true)
  assert.equal(isReviewRunning([done], now), false)
})

test('closeConclusion never says failure and leaves a completed check alone', () => {
  assert.equal(closeConclusion({ status: 'completed', posted: true }), null)
  assert.equal(closeConclusion({ status: 'completed', posted: false }), null)
  assert.equal(closeConclusion({ status: 'in_progress', posted: true }), 'success')
  assert.equal(closeConclusion({ status: 'in_progress', posted: false }), 'neutral')
  for (const status of ['queued', 'in_progress', 'completed']) {
    for (const posted of [true, false]) assert.notEqual(closeConclusion({ status, posted }), 'failure')
  }
})

test('CLI running: exit 0 for a fresh running check, 1 otherwise, never 0 on bad input', () => {
  const cli = fileURLToPath(new URL('./build-review-check.mjs', import.meta.url))
  const call = (input) => spawnSync(process.execPath, [cli, 'running'], { input, encoding: 'utf8' }).status
  const fresh = { name: 'Build review', status: 'in_progress', started_at: new Date().toISOString(), app: { slug: 'nuxt-harness' } }
  assert.equal(call(JSON.stringify({ check_runs: [fresh] })), 0)
  assert.equal(call(JSON.stringify({ check_runs: [{ ...fresh, status: 'completed' }] })), 1)
  assert.equal(call(JSON.stringify({ check_runs: [] })), 1)
  assert.notEqual(call('not json'), 0)
})
