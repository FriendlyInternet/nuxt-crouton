// node --test scripts/lib/review-login-address.test.mjs  (#5375)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main, reviewLoginAddress, reviewLoginKey, stagingReviewers } from './review-login-address.mjs'

// covers: T1
test('reviewLoginKey: pr<N> for a PR, the ref made safe otherwise', () => {
  assert.equal(reviewLoginKey({ pr: '5', ref: 'main' }), 'pr5')
  assert.equal(reviewLoginKey({ pr: '', ref: 'main' }), 'main')
  assert.equal(reviewLoginKey({ ref: 'feat/x.y' }), 'feat-x-y')
})

// covers: T1
test('reviewLoginAddress: the seeded address on main, empty with a reason otherwise', () => {
  const base = { app: 'velo', ref: 'main', deployConfig: {}, hasSeedSecret: true }
  assert.deepEqual(reviewLoginAddress(base), { key: 'main', email: 'review+velo-main@example.com', why: '' })
  assert.equal(reviewLoginAddress({ ...base, pr: '12' }).email, 'review+velo-pr12@example.com')

  const off = reviewLoginAddress({ ...base, deployConfig: { reviewLogin: false } })
  assert.equal(off.email, '')
  assert.match(off.why, /no sign-in/)
  assert.equal(off.key, 'main')

  const token = reviewLoginAddress({ ...base, deployConfig: { reviewLogin: { method: 'preview-token' } } })
  assert.equal(token.email, '')
  assert.match(token.why, /preview-token/)

  const noSecret = reviewLoginAddress({ ...base, hasSeedSecret: false })
  assert.equal(noSecret.email, '')
  assert.match(noSecret.why, /REVIEW_SEED_SECRET/)
})

// covers: T1
test('stagingReviewers: login first, then owner; empty only when both are', () => {
  assert.equal(stagingReviewers('login@x', 'owner@x'), 'login@x,owner@x')
  assert.equal(stagingReviewers('login@x', ''), 'login@x')
  assert.equal(stagingReviewers('', 'owner@x'), 'owner@x')
  assert.equal(stagingReviewers('', undefined), '')
})

// covers: T1 — the CLI the workflow calls, on a real deploy.config.json, never prints the secret
test('CLI prints key/email/why for GITHUB_OUTPUT and the reviewer list', () => {
  const ws = mkdtempSync(join(tmpdir(), 'rla-'))
  mkdirSync(join(ws, 'velo'))
  writeFileSync(join(ws, 'velo', 'deploy.config.json'), '{"reviewLogin":{"landing":"/x"}}')
  const out = main([], { APP: 'velo', WORKSPACE: ws, REF_NAME: 'main', REVIEW_SEED_SECRET: 's3cret' })
  assert.equal(out, 'key=main\nemail=review+velo-main@example.com\nwhy=\n')
  assert.doesNotMatch(out, /s3cret/)
  assert.match(main([], { APP: 'velo', WORKSPACE: ws, REVIEW_PR: '7', REVIEW_SEED_SECRET: 's' }), /email=review\+velo-pr7@example\.com/)
  assert.equal(main(['reviewers'], { REVIEW_LOGIN: 'a@x', OWNER_EMAIL: 'b@x' }), 'a@x,b@x\n')
})
