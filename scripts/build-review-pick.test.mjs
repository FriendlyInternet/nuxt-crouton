/**
 * #2985 contract — which PRs the build reviewer picks up.
 *
 *   node --test scripts/build-review-pick.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isPipelinePr } from './build-review-pick.mjs'
import { FULL_WATCH } from './lib/held-draft-ready.mjs'

const pr = (over = {}) => ({
  headRefName: 'work-2892',
  baseRefName: 'epic/2889-thing',
  state: 'OPEN',
  isDraft: false,
  author: { login: 'app/nuxt-harness' },
  ...over,
})

test('app/nuxt-harness (what gh reports for #2977) is picked', () => {
  assert.equal(isPipelinePr(pr()), true)
})

test('every spelling of the pipeline authors is picked', () => {
  for (const login of ['nuxt-harness[bot]', 'nuxt-harness', 'claude', 'app/claude', 'claude[bot]']) {
    assert.equal(isPipelinePr(pr({ author: { login } })), true, login)
  }
})

test('humans and other apps are skipped', () => {
  for (const login of ['pmcp', 'app/dependabot', 'not-nuxt-harness', 'app/nuxt-harness-evil']) {
    assert.equal(isPipelinePr(pr({ author: { login } })), false, login)
  }
})

test('head not work-N is skipped', () => {
  assert.equal(isPipelinePr(pr({ headRefName: 'feature/x' })), false)
  assert.equal(isPipelinePr(pr({ headRefName: 'work-12-extra' })), false)
})

test('base main is picked (#3218), other bases are skipped', () => {
  assert.equal(isPipelinePr(pr({ baseRefName: 'main' })), true)
  assert.equal(isPipelinePr(pr({ baseRefName: 'feature/x' })), false)
})

test('draft, closed and merged PRs are skipped', () => {
  assert.equal(isPipelinePr(pr({ isDraft: true })), false)
  assert.equal(isPipelinePr(pr({ state: 'CLOSED' })), false)
  assert.equal(isPipelinePr(pr({ state: 'MERGED' })), false)
})

// covers: T1 (#6003)
test('T1: a draft held for the owner\'s look (full-watch marker in the body) is picked', () => {
  assert.equal(isPipelinePr(pr({ isDraft: true, body: `Held for your sign-off\n${FULL_WATCH}` })), true)
  // the real stdin entry point, as build-review.yml calls it
  const cli = fileURLToPath(new URL('./build-review-pick.mjs', import.meta.url))
  const r = spawnSync(process.execPath, [cli], { input: JSON.stringify(pr({ isDraft: true, body: FULL_WATCH })) })
  assert.equal(r.status, 0)
})

// covers: T2 (#6003)
test('T2: a draft without the marker, or with no body field, is still skipped', () => {
  assert.equal(isPipelinePr(pr({ isDraft: true, body: 'Held for your sign-off' })), false)
  assert.equal(isPipelinePr(pr({ isDraft: true })), false)
  assert.equal(isPipelinePr(pr({ isDraft: true, body: null })), false)
  assert.equal(isPipelinePr(pr({ isDraft: true, body: FULL_WATCH, state: 'CLOSED' })), false)
  const cli = fileURLToPath(new URL('./build-review-pick.mjs', import.meta.url))
  const r = spawnSync(process.execPath, [cli], { input: JSON.stringify(pr({ isDraft: true })) })
  assert.equal(r.status, 1)
})

test('missing author is skipped, not a crash', () => {
  assert.equal(isPipelinePr(pr({ author: null })), false)
})
