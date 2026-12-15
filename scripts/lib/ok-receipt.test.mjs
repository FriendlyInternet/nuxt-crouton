// #5109 — every owner `ok` gets a reply. node --test scripts/lib/ok-receipt.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { okReceiptLine, answeredAfter, shouldPost, ANSWER_BOTS } from './ok-receipt.mjs'
import { plainGoReason } from './owner-merge-go.mjs'
import { PIPELINE_BOTS } from './pipeline-author.mjs'

const runUrl = 'https://github.com/o/r/actions/runs/1'
const owner = 'pmcp'
const ok = { body: 'ok', userLogin: 'pmcp', userType: 'User', owner, runUrl }
const skipped = () => ({ result: 'skipped', outputs: {} })
const job = (result, outcome) => ({ result, outputs: outcome ? { outcome } : {} })
const allSkipped = { route: job('success'), resume: skipped(), 'test-card': skipped(), 'approve-epic': skipped(), 'approve-draft': skipped(), 'explain-skipped-approval': skipped() }

// covers: T1
test('T1 approve-draft skipped: outcome → that line', () => {
  const b = okReceiptLine({ ...ok, kind: 'approve-draft', needs: { ...allSkipped, 'approve-draft': job('success', 'skipped:this PR is not a draft any more, so there was nothing to release') } })
  assert.match(b, /Your `ok` did nothing here: this PR is not a draft any more, so there was nothing to release$/)
})

test('T1 approve-epic skipped:<plain go reason> → that line', () => {
  const why = plainGoReason('a commit landed after the approval — needs a fresh ok')
  const b = okReceiptLine({ ...ok, kind: 'approve-epic', needs: { ...allSkipped, 'approve-epic': job('success', `skipped:${why}`) } })
  assert.ok(b.endsWith(`Your \`ok\` did nothing here: ${why}`))
})

// #5129: the merge sweep's answer (automerge-go) — did:<clause>, note:<sentence>, skipped:<why>.
test('#5129 automerge-go did:x → "Your `ok` x."', () => {
  const b = okReceiptLine({ ...ok, kind: 'automerge-go', needs: { ...allSkipped, 'automerge-go': job('success', 'did:merged #7 into `epic/9-x`') } })
  assert.ok(b.startsWith('<!-- pipeline-note -->'))
  assert.ok(b.endsWith('Your `ok` merged #7 into `epic/9-x`.'))
})

test('#5129 automerge-go note:Y → Y as is', () => {
  const b = okReceiptLine({ ...ok, kind: 'automerge-go', needs: { ...allSkipped, 'automerge-go': job('success', 'note:The checks are still running. Your `ok` is kept.') } })
  assert.ok(b.endsWith('\n\nThe checks are still running. Your `ok` is kept.'))
})

test('#5129 automerge-go skipped:z → today\'s "did nothing here: z"', () => {
  const b = okReceiptLine({ ...ok, kind: 'automerge-go', needs: { ...allSkipped, 'automerge-go': job('success', 'skipped:this PR is closed') } })
  assert.ok(b.endsWith('Your `ok` did nothing here: this PR is closed'))
})

test('#5129 automerge-go failed with no outcome → the "went wrong" line', () => {
  const b = okReceiptLine({ ...ok, kind: 'automerge-go', needs: { ...allSkipped, 'automerge-go': job('failure') } })
  assert.match(b, /something went wrong while handling it/)
})

test('T1 kind none + "PR is not open" → this PR is closed', () => {
  const b = okReceiptLine({ ...ok, kind: 'none', routeReason: 'PR is not open', needs: allSkipped })
  assert.ok(b.endsWith('Your `ok` did nothing here: this PR is closed'))
})

test('T1 kind none + "PR facts missing" → I couldn\'t read this PR', () => {
  const b = okReceiptLine({ ...ok, kind: 'none', routeReason: 'PR facts missing', needs: allSkipped })
  assert.ok(b.endsWith("Your `ok` did nothing here: I couldn't read this PR"))
})

test('T1 kind none + another router reason → null', () => {
  assert.equal(okReceiptLine({ ...ok, kind: 'none', routeReason: 'status note', needs: allSkipped }), null)
})

test('T1 test-card failure, no outcome → "went wrong" line with the run URL', () => {
  const b = okReceiptLine({ ...ok, kind: 'test-card', needs: { ...allSkipped, 'test-card': job('failure') } })
  assert.ok(b.endsWith(`Your \`ok\` did nothing here: something went wrong while handling it; see the run log ${runUrl}`))
})

test('T1 handler success, no outcome → "didn\'t say what it did" line', () => {
  const b = okReceiptLine({ ...ok, kind: 'resume', needs: { ...allSkipped, resume: job('success') } })
  assert.ok(b.endsWith(`Your \`ok\` did nothing here: it was read, but the job didn't say what it did; see the run log ${runUrl}`))
})

test('T1 every handler skipped (nothing ran) → null', () => {
  assert.equal(okReceiptLine({ ...ok, kind: 'resume', needs: allSkipped }), null)
})

test('T1 non-owner ok → null', () => {
  assert.equal(okReceiptLine({ ...ok, userLogin: 'someone', kind: 'test-card', needs: { ...allSkipped, 'test-card': job('failure') } }), null)
  assert.equal(okReceiptLine({ ...ok, userType: 'Bot', kind: 'test-card', needs: { ...allSkipped, 'test-card': job('failure') } }), null)
})

test('T1 owner non-approval → null', () => {
  assert.equal(okReceiptLine({ ...ok, body: 'please rename X', kind: 'test-card', needs: { ...allSkipped, 'test-card': job('failure') } }), null)
})

test('T1 every non-null body starts with the pipeline-note marker and provenance', () => {
  const bodies = [
    okReceiptLine({ ...ok, kind: 'none', routeReason: 'PR is not open', needs: allSkipped }),
    okReceiptLine({ ...ok, kind: 'test-card', needs: { ...allSkipped, 'test-card': job('failure') } }),
    okReceiptLine({ ...ok, kind: 'approve-draft', needs: { ...allSkipped, 'approve-draft': job('success', 'skipped:x') } }),
  ]
  for (const b of bodies) assert.ok(b.startsWith('<!-- pipeline-note -->\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _ok receipt (#5109)_\n\n'), b)
})

// covers: T2
const okAt = '2026-12-15T10:00:00Z'
const cm = (login, created_at, updated_at = created_at) => ({ user: { login }, created_at, updated_at, body: 'x' })

test('T2 a nuxt-harness[bot] or github-actions[bot] comment after the ok → answered', () => {
  assert.equal(answeredAfter([cm('nuxt-harness[bot]', '2026-12-15T10:01:00Z')], okAt), true)
  assert.equal(answeredAfter([cm('github-actions[bot]', '2026-12-15T10:01:00Z')], okAt), true)
})

test('T2 a claude[bot] comment after the ok (the resume agent) → answered', () => {
  assert.equal(answeredAfter([cm('claude[bot]', '2026-12-15T10:05:00Z')], okAt), true)
})

test('T2 only human comments after the ok → not answered', () => {
  assert.equal(answeredAfter([cm('pmcp', '2026-12-15T10:01:00Z'), cm('someone', '2026-12-15T10:02:00Z')], okAt), false)
})

test('T2 a bot comment created before but edited after the ok → not answered', () => {
  assert.equal(answeredAfter([cm('nuxt-harness[bot]', '2026-12-15T09:00:00Z', '2026-12-15T10:30:00Z')], okAt), false)
})

test('T2 ANSWER_BOTS widens PIPELINE_BOTS without changing it', () => {
  assert.deepEqual(PIPELINE_BOTS, ['nuxt-harness[bot]', 'github-actions[bot]'])
  assert.ok(ANSWER_BOTS.includes('claude[bot]'))
})

test('T2 rule: resume succeeded with no outcome and claude[bot] answered after the ok → no post', () => {
  const line = okReceiptLine({ ...ok, kind: 'resume', needs: { ...allSkipped, resume: job('success') } })
  assert.notEqual(line, null)
  assert.equal(shouldPost({ line, comments: [cm('pmcp', okAt), cm('claude[bot]', '2026-12-15T10:04:00Z')], okAt }), false)
  assert.equal(shouldPost({ line, comments: [cm('pmcp', okAt)], okAt }), true)
  assert.equal(shouldPost({ line: null, comments: [], okAt }), false)
})
