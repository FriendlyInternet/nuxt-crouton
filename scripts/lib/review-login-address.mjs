#!/usr/bin/env node
// The deploy's own Review login address, worked out once (#5375).
//
// The seed step creates `review+<app>-<key>@example.com`; the review-bridge wiring steps
// must put that SAME address on the reviewer list, or the guard refuses the very login
// everyone signs in with (401 "not a reviewer" on velo staging, #5375). One helper, one
// derivation — the workflow steps only call it.
//
//   node scripts/lib/review-login-address.mjs            → key=… / email=… / why=… (for $GITHUB_OUTPUT)
//     env: APP, WORKSPACE, PR_NUMBER, REVIEW_PR, REF_NAME, REVIEW_SEED_SECRET (only checked for presence)
//   node scripts/lib/review-login-address.mjs reviewers  → the staging reviewer list
//     env: REVIEW_LOGIN, OWNER_EMAIL
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Stable per-deploy key: `pr<N>` for a PR (or a review_pr dispatch), else the ref made safe. */
export function reviewLoginKey({ pr, ref } = {}) {
  const n = String(pr ?? '').trim()
  if (n) return `pr${n}`
  return String(ref ?? '').replace(/[^A-Za-z0-9]/g, '-')
}

/**
 * The Review login for this deploy. `email` is '' when there is no password login to seed;
 * `why` then says why (same reasons the workflow logs). `key` is always filled.
 */
export function reviewLoginAddress({ app, pr, ref, deployConfig, hasSeedSecret } = {}) {
  const key = reviewLoginKey({ pr, ref })
  const rl = deployConfig?.reviewLogin
  if (rl === false) return { key, email: '', why: `${app} has no sign-in (reviewLogin false)` }
  if (rl && typeof rl === 'object' && rl.method === 'preview-token') {
    return { key, email: '', why: `${app} is link-only (reviewLogin.method preview-token), so no review login is seeded` }
  }
  if (!hasSeedSecret) return { key, email: '', why: 'REVIEW_SEED_SECRET is not set, so no review login is seeded' }
  return { key, email: `review+${app}-${key}@example.com`, why: '' }
}

/** Staging reviewers: the Review login first, then the owner; '' only when both are empty. */
export function stagingReviewers(reviewLogin, owner) {
  return [reviewLogin, owner].map(v => String(v ?? '').trim()).filter(Boolean).join(',')
}

function readDeployConfig(workspace, app) {
  try {
    return JSON.parse(readFileSync(join(workspace || '.', app || '', 'deploy.config.json'), 'utf8'))
  } catch {
    return {}
  }
}

export function main(argv = process.argv.slice(2), env = process.env) {
  if (argv[0] === 'reviewers') {
    return `${stagingReviewers(env.REVIEW_LOGIN, env.OWNER_EMAIL)}\n`
  }
  const { key, email, why } = reviewLoginAddress({
    app: env.APP,
    pr: env.PR_NUMBER || env.REVIEW_PR,
    ref: env.REF_NAME,
    deployConfig: readDeployConfig(env.WORKSPACE, env.APP),
    hasSeedSecret: Boolean(env.REVIEW_SEED_SECRET),
  })
  return `key=${key}\nemail=${email}\nwhy=${why}\n`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.stdout.write(main())
}
