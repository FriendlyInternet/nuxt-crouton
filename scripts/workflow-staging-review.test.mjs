// Staging review tools (#5295): velo's NON-PR staging deploy carries the review tools,
// reviewers only; any run with `review-pr` set (a PR preview, a manual review_pr dispatch)
// keeps today's behaviour. Reads the real workflow files and velo's wrangler.jsonc —
// plain text slicing like workflow-preview-migrate.test.mjs, no YAML dependency.
//   node --test scripts/workflow-staging-review.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = p => readFileSync(join(root, p), 'utf8')
const app = read('.github/workflows/deploy-app.yml')
const apps = read('.github/workflows/deploy-apps.yml')
const pocs = read('.github/workflows/deploy-pocs.yml')
const lines = app.split('\n')

// The "staging-only review" condition, as written in every gated expression.
const SOR = /inputs\['staging-review-tools'\] && inputs\['review-pr'\] == ''/

/** The text of one step, from its `- name:` line to the next step at the same indent. */
function step(name) {
  const start = lines.findIndex(l => l.trim() === `- name: ${name}`)
  assert.ok(start >= 0, `step "${name}" exists`)
  const indent = lines[start].match(/^\s*/)[0]
  const end = lines.findIndex((l, i) => i > start && (l.startsWith(`${indent}- `) || (l.trim() && !l.startsWith(indent))))
  return lines.slice(start, end < 0 ? undefined : end).join('\n')
}

// Same comment stripping as scripts/lib/inject-wrangler-env.mjs parseJsonc.
function parseJsonc(text) {
  const noComments = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, str) => str ?? '')
  return JSON.parse(noComments.replace(/,(\s*[}\]])/g, '$1'))
}

// covers: T2
test('deploy-app.yml declares staging-review-tools as an optional boolean defaulting to false', () => {
  const at = lines.findIndex(l => /^ {6}staging-review-tools:\s*$/.test(l))
  assert.ok(at >= 0, 'input declared')
  const block = lines.slice(at, at + 12).join('\n')
  assert.match(block, /type: boolean/)
  assert.match(block, /default: false/)
  assert.match(block, /required: false/)
})

// covers: T2
test('every line that reads the staging-review-tools input also requires review-pr to be empty', () => {
  const readers = lines.filter(l => /inputs(\.staging-review-tools|\['staging-review-tools'\])/.test(l))
  assert.ok(readers.length >= 5, `expected several readers, got ${readers.length}`)
  for (const l of readers) assert.match(l, SOR, `not gated on review-pr == '': ${l.trim()}`)
  assert.doesNotMatch(app, /inputs\.staging-review-tools/, 'use the bracket form, one spelling to check')
})

// covers: T2
test('the build-time guard flag is SOR-gated; the overlay flag still turns on for review-pr', () => {
  const guard = lines.filter(l => /^\s+CROUTON_FEEDBACK_STAGING_REVIEW:/.test(l))
  assert.equal(guard.length, 1)
  assert.match(guard[0], new RegExp(`inputs.environment == 'staging' && ${SOR.source}\\) && 'true' \\|\\| ''`))
  const overlay = lines.filter(l => /^\s+NUXT_PUBLIC_CROUTON_REVIEW:/.test(l))
  assert.equal(overlay.length, 1)
  assert.match(overlay[0], /inputs\['review-pr'\] != '' \|\|/)
  assert.match(overlay[0], SOR)
})

// covers: T4 (#5350, widened by #5415) — the app name is baked on staging review builds AND
// PR previews: the same gate as NUXT_PUBLIC_CROUTON_REVIEW / CROUTON_FEEDBACK_BUILD_SHA.
test('CROUTON_FEEDBACK_APP_NAME comes from inputs.app, gated like CROUTON_FEEDBACK_BUILD_SHA, on the build step', () => {
  const name = lines.filter(l => /^\s+CROUTON_FEEDBACK_APP_NAME:/.test(l))
  assert.equal(name.length, 1)
  const overlay = lines.find(l => /^\s+NUXT_PUBLIC_CROUTON_REVIEW:/.test(l))
  const gate = overlay.match(/\$\{\{ (\(.*\)) && 'true' \|\| '' \}\}/)[1]
  assert.ok(name[0].includes(`\${{ ${gate} && inputs.app || '' }}`), name[0].trim())
  const sha = lines.find(l => /^\s+CROUTON_FEEDBACK_BUILD_SHA:/.test(l))
  assert.ok(sha.includes(`\${{ ${gate} && `), sha.trim())
  const build = step("Deploy (build → migrate/deploy in the app's order; PR previews deploy then migrate)")
  assert.match(build, /^\s+CROUTON_FEEDBACK_STAGING_REVIEW:/m)
  assert.match(build, /^\s+CROUTON_FEEDBACK_APP_NAME:/m)
})

// covers: T4 (#5415) — the per-PR preview flag needs review-pr AND a real PR event: a dispatch
// with review-pr deploys to shared staging, so it is not a preview.
test('CROUTON_FEEDBACK_REVIEW_PR is set once, on the build step, only for a real PR preview', () => {
  const flag = lines.filter(l => /^\s+CROUTON_FEEDBACK_REVIEW_PR:/.test(l))
  assert.equal(flag.length, 1)
  assert.ok(flag[0].includes("inputs['review-pr'] != ''"), flag[0].trim())
  assert.ok(flag[0].includes('github.event.pull_request.number'), flag[0].trim())
  assert.ok(flag[0].includes("inputs.environment == 'staging'"), flag[0].trim())
  const build = step("Deploy (build → migrate/deploy in the app's order; PR previews deploy then migrate)")
  assert.match(build, /^\s+CROUTON_FEEDBACK_REVIEW_PR:/m)
})

// covers: T5 (#5359) — the note's Build line names the PR head, under the overlay flag's gate.
test('CROUTON_FEEDBACK_BUILD_SHA is the PR head sha, gated like NUXT_PUBLIC_CROUTON_REVIEW, on the build step', () => {
  const sha = lines.filter(l => /^\s+CROUTON_FEEDBACK_BUILD_SHA:/.test(l))
  assert.equal(sha.length, 1)
  const overlay = lines.find(l => /^\s+NUXT_PUBLIC_CROUTON_REVIEW:/.test(l))
  const gate = overlay.match(/\$\{\{ (\(.*\)) && 'true' \|\| '' \}\}/)[1]
  assert.ok(sha[0].includes(`\${{ ${gate} && (github.event.pull_request.head.sha || github.sha) || '' }}`), sha[0].trim())
  const build = step("Deploy (build → migrate/deploy in the app's order; PR previews deploy then migrate)")
  assert.match(build, /^\s+CROUTON_FEEDBACK_BUILD_SHA:/m)
})

// covers: T3
test('the PR-tied bridge steps are unchanged', () => {
  const mint = step('Mint Harness App installation id (for review bridge)')
  assert.match(mint, /if: \$\{\{ inputs\.environment == 'staging' && inputs\.review-pr != '' \}\}/)
  const wire = step('Wire preview-review bridge config (staging, PR-tied)')
  assert.match(wire, /if: \$\{\{ inputs\.environment == 'staging' && inputs\.review-pr != '' && steps\.review-app-token\.outputs\.installation-id != '' \}\}/)
  // #5375: the reviewer is the address the "Review login address" step worked out.
  assert.match(wire, /REVIEW_LOGIN: \$\{\{ steps\.review_login\.outputs\.email \}\}/)
  assert.match(wire, /REVIEWERS="\$REVIEW_LOGIN"/)
  assert.doesNotMatch(mint + wire, /staging-review-tools/)
})

// covers: T3
test('the staging wire step never writes a PR number and clears a leftover one', () => {
  const mint = step('Mint Harness App installation id (staging review tools)')
  assert.match(mint, /id: staging-review-app-token/)
  // the mint step is soft-fail AND says why on the line before (# why comment)
  assert.match(mint, /# why: [^\n]+\n\s+continue-on-error:\s*true/)
  assert.match(mint, SOR)
  const wire = step('Wire staging review tools config (staging, no PR)')
  assert.match(wire, SOR)
  assert.match(wire, /steps\.staging-review-app-token\.outputs\.installation-id != ''/)
  assert.doesNotMatch(wire, /NUXT_CROUTON_REVIEW_PR:/, 'no PR number in the pushed secrets')
  assert.doesNotMatch(wire, /inputs\.review-pr \}\}|inputs\['review-pr'\] \}\}/, 'never reads the PR input as a value')
  assert.match(wire, /NUXT_CROUTON_FEEDBACK_REVIEWER_EMAILS: \$reviewers/)
  assert.match(wire, /--arg reviewers "\$REVIEWERS"/)
  assert.match(wire, /npx wrangler secret delete NUXT_CROUTON_REVIEW_PR --env staging/)
  assert.match(wire, /npx wrangler secret bulk "\$RUNNER_TEMP\/staging-review-secrets\.json" --env staging/)
})

// covers: T2 (#5375) — one Review login address, read by both wiring steps and the seed step.
test('staging reviewers = the deploy\'s Review login + owner; every step reads the review_login output', () => {
  const addr = step('Review login address (staging)')
  assert.match(addr, /id: review_login/)
  assert.match(addr, /if: \$\{\{ inputs\.environment == 'staging' \}\}/)
  assert.match(addr, /node scripts\/lib\/review-login-address\.mjs >> "\$GITHUB_OUTPUT"/)
  // it must run before both wiring steps (the seed step is much later)
  const at = name => lines.findIndex(l => l.trim() === `- name: ${name}`)
  assert.ok(at('Review login address (staging)') < at('Wire preview-review bridge config (staging, PR-tied)'))
  assert.ok(at('Review login address (staging)') < at('Wire staging review tools config (staging, no PR)'))

  const wire = step('Wire staging review tools config (staging, no PR)')
  assert.match(wire, /REVIEW_LOGIN: \$\{\{ steps\.review_login\.outputs\.email \}\}/)
  assert.match(wire, /OWNER_EMAIL: \$\{\{ vars\.REVIEW_LOGIN_EMAIL \|\| vars\.DIGEST_REPORT_EMAIL \}\}/)
  assert.match(wire, /REVIEWERS="\$\(node "\$GITHUB_WORKSPACE\/scripts\/lib\/review-login-address\.mjs" reviewers\)"/)
  assert.match(wire, /if \[ -z "\$REVIEWERS" \]; then/)
  assert.doesNotMatch(wire, /--arg reviewers "\$OWNER_EMAIL"/)

  const seed = step('Seed review login (staging only)')
  assert.match(seed, /KEY: \$\{\{ steps\.review_login\.outputs\.key \}\}/)
  assert.match(seed, /EMAIL: \$\{\{ steps\.review_login\.outputs\.email \}\}/)

  // the inline address survives only in the production gate (its own `main` derivation)
  const inline = lines.filter(l => /review\+\$\{APP\}-/.test(l))
  assert.deepEqual(inline.map(l => l.trim()), ['EMAIL="review+${APP}-main@example.com"'])
})

// covers: T3
test('deploy-apps.yml passes the matrix flag; deploy-pocs.yml never does', () => {
  assert.match(apps, /staging-review-tools: \$\{\{ matrix\.stagingReviewTools \|\| false \}\}/)
  assert.doesNotMatch(pocs, /staging-review-tools|stagingReviewTools/)
})

// covers: T2 — the verify step also runs for a staging review build.
test('the overlay verify step runs on a PR-tied run or a SOR run', () => {
  const verify = step('Verify the review overlay is live')
  assert.match(verify, /inputs\['review-pr'\] != '' \|\| \(/)
  assert.match(verify, SOR)
})

// covers: T4
test('velo wrangler.jsonc enables Workers Logs on staging only', () => {
  const cfg = parseJsonc(read('apps/velo/wrangler.jsonc'))
  assert.equal(cfg.env?.staging?.observability?.enabled, true)
  assert.equal(cfg.observability, undefined, 'production keeps its committed log settings')
})
