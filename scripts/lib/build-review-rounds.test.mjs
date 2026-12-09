// #5001 — the build review's no-go count starts again after a go. node --test scripts/lib/build-review-rounds.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { noGoRoundsSinceGo } from './build-review-rounds.mjs'
import { MAX_ROUNDS } from './build-verdict.mjs'

const BOT = 'nuxt-harness[bot]'
// Real comment shape from build-verdict.mjs render: sha line, review marker, verdict marker, header.
const verdict = (v, login = BOT) => ({ user: { login, type: 'Bot' }, body: `<!-- build-review-sha:abc1234 -->\n<!-- build-review:v1 -->\n<!-- build-review-verdict:${v} -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _build review_\n\nverdict ${v}\n` })
const failed = () => ({ user: { login: BOT, type: 'Bot' }, body: '<!-- pipeline-note -->\n<!-- build-review-failed -->\n<!-- build-review-failed-sha:abc1234 -->\n> 🤖 pipeline\n\n🔴 **Build review produced no verdict**' })
const quoted = () => ({ user: { login: BOT, type: 'Bot' }, body: '<!-- pipeline-note -->\n> 🤖 pipeline\n\nThe review said:\n<!-- build-review-verdict:no-go -->\n' })
const NO = verdict('no-go'), GO = verdict('go')

test('no, no → round 2', () => assert.equal(noGoRoundsSinceGo([NO, NO]), 2))
test('no, go, no → round 1', () => assert.equal(noGoRoundsSinceGo([NO, GO, NO]), 1))
test('no, go, no, no → round 2', () => assert.equal(noGoRoundsSinceGo([NO, GO, NO, NO]), 2))
test('go on its own → 0', () => assert.equal(noGoRoundsSinceGo([GO]), 0))
test('no comments → 0', () => assert.equal(noGoRoundsSinceGo([]), 0))
test('a no-go from another author is ignored', () => {
  assert.equal(noGoRoundsSinceGo([NO, verdict('no-go', 'pmcp')]), 1)
  assert.equal(noGoRoundsSinceGo([NO, verdict('go', 'pmcp'), NO]), 2) // nor does another author's go reset
})
test('the workflow token counts like the Harness App', () => assert.equal(noGoRoundsSinceGo([verdict('no-go', 'github-actions[bot]'), NO]), 2))
test('a needs-owner between two no-gos does not reset (round 2)', () => assert.equal(noGoRoundsSinceGo([NO, verdict('needs-owner'), NO]), 2))
test('a failed review between two no-gos does not reset (round 2)', () => assert.equal(noGoRoundsSinceGo([NO, failed(), NO]), 2))
test('a quoted no-go marker does not count', () => assert.equal(noGoRoundsSinceGo([NO, quoted()]), 1))
test('two no-gos in a row still reach the hold limit', () => assert.ok(noGoRoundsSinceGo([GO, NO, NO]) >= MAX_ROUNDS))

// The CLI is what the workflows run.
const CLI = fileURLToPath(new URL('./build-review-rounds.mjs', import.meta.url))
test('CLI: reads `gh api --paginate --slurp` pages from a file', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'rounds-')), 'c.json')
  writeFileSync(f, JSON.stringify([[NO, GO], [NO, NO]]))
  assert.equal(execFileSync('node', [CLI, f]).toString().trim(), '2')
})
test('CLI: reads a plain comment array from stdin', () => {
  assert.equal(execFileSync('node', [CLI], { input: JSON.stringify([NO, GO, NO]) }).toString().trim(), '1')
})

// The production entry points: both workflows count with this helper (no inline grep / jq count).
const wf = (name) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')
test('build-review.yml: PRIOR comes from the helper', () => {
  const line = wf('build-review.yml').split('\n').find((l) => /^\s*PRIOR="\$\(/.test(l))
  assert.ok(line, 'PRIOR assignment not found')
  assert.match(line, /node scripts\/lib\/build-review-rounds\.mjs /)
})
test('work-issue-pidev.yml: ROUND_N comes from the helper, run from the RUNNER_TEMP copy', () => {
  const src = wf('work-issue-pidev.yml')
  const line = src.split('\n').find((l) => /^\s*ROUND_N="\$\(/.test(l))
  assert.ok(line, 'ROUND_N assignment not found')
  assert.match(line, /node "\$RUNNER_TEMP\/pi-run\/scripts\/lib\/build-review-rounds\.mjs"/)
  assert.doesNotMatch(line, /grep -c/)
  assert.match(src, /cp -r scripts "\$RUNNER_TEMP\/pi-run\/scripts"/) // the copy that line relies on
})
