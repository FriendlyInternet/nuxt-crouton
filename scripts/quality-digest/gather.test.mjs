import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyArea,
  classifyKind,
  countComments,
  countFinalReviews,
  finalReviewOf,
  isRevertSubject,
  parseArgs,
  scanWorkflows,
  touchesClaudeMd,
  touchesTests
} from './gather.mjs'

test('area: majority of changed lines decides', () => {
  assert.equal(classifyArea([{ filename: '.github/workflows/a.yml', additions: 10, deletions: 0 }, { filename: 'packages/x/a.ts', additions: 3, deletions: 0 }]), 'pipeline')
  assert.equal(classifyArea([{ filename: 'scripts/a.mjs', additions: 1, deletions: 0 }, { filename: 'apps/x/a.vue', additions: 5, deletions: 5 }]), 'product')
  assert.equal(classifyArea([{ filename: 'writeups/a.md', additions: 9, deletions: 0 }]), 'other')
  assert.equal(classifyArea([]), 'other')
})

test('kind from head ref', () => {
  assert.equal(classifyKind('work-12'), 'leaf')
  assert.equal(classifyKind('fix/thing'), 'leaf')
  assert.equal(classifyKind('epic/3-x'), 'epic')
  assert.equal(classifyKind('feature/x'), null)
})

test('comment counters', () => {
  const c = countComments(['**Worker:** r1', '**Worker:** r2', 'Auto-fix not pushed: x', 'tests: MISSING', 'visual evidence: MISSING', null])
  assert.deepEqual(c, { reviseRounds: 2, fixBotRefusals: 1, testsMissingDraft: true, visualEvidenceMissing: true })
  assert.deepEqual(countComments([]), { reviseRounds: 0, fixBotRefusals: 0, testsMissingDraft: false, visualEvidenceMissing: false })
})

test('path and subject matchers', () => {
  assert.ok(touchesClaudeMd(['packages/a/CLAUDE.md']))
  assert.ok(touchesClaudeMd(['CLAUDE.md']))
  assert.ok(!touchesClaudeMd(['packages/a/NOTCLAUDE.md']))
  assert.ok(touchesTests(['a/b.test.ts']) && touchesTests(['x/tests/y.ts']) && !touchesTests(['a/b.ts']))
  assert.ok(isRevertSubject('Revert "x"') && isRevertSubject('restore y') && !isRevertSubject('feat: add'))
})

test('window defaults to 7 days before until', () => {
  assert.deepEqual(parseArgs([], new Date('2026-10-29T10:00:00Z')), { since: '2026-10-22', until: '2026-10-29' })
  assert.deepEqual(parseArgs(['--since', '2026-01-01', '--until', '2026-01-08']), { since: '2026-01-01', until: '2026-01-08' })
})

const wf = (body) => ({ name: 'w.yml', text: `name: w\non: push\njobs:\n${body}` })

test('scan: artifact upload with db-ish path', () => {
  const bad = wf(`  a:
    steps:
      - uses: actions/upload-artifact@v1
        with:
          name: x
          path: teardown-backups/
`)
  const ok = wf(`  a:
    steps:
      - uses: actions/upload-artifact@v1
        with:
          path: dist/
`)
  assert.equal(scanWorkflows([bad]).artifactUploadsWithDbPaths.length, 1)
  assert.equal(scanWorkflows([ok]).artifactUploadsWithDbPaths.length, 0)
})

test('scan: model job with persisted credentials', () => {
  const bad = wf(`  a:
    steps:
      - uses: actions/checkout@v4
      - name: go
        run: pi -p "do it"
`)
  const ok = wf(`  a:
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - run: pi -p "do it"
`)
  const noModel = wf(`  a:
    steps:
      - uses: actions/checkout@v4
      - run: pnpm test
`)
  assert.deepEqual(scanWorkflows([bad]).modelJobsWithCredentials, [{ workflow: 'w.yml', job: 'a' }])
  assert.equal(scanWorkflows([ok]).modelJobsWithCredentials.length, 0)
  assert.equal(scanWorkflows([noModel]).modelJobsWithCredentials.length, 0)
})

test('scan: comment body interpolated in run', () => {
  const bad = wf(`  a:
    steps:
      - name: x
        run: |
          echo "\${{ github.event.comment.body }}"
`)
  const ok = wf(`  a:
    steps:
      - name: x
        env:
          BODY: \${{ github.event.comment.body }}
        run: echo "$BODY"
`)
  assert.equal(scanWorkflows([bad]).commentBodyInRun.length, 1)
  assert.equal(scanWorkflows([ok]).commentBodyInRun.length, 0)
})

test('scan: fail-open gate', () => {
  const bad = wf(`  a:
    steps:
      - name: Review verdict
        continue-on-error: true
        run: echo
      - name: Lint
        continue-on-error: true
        run: echo
`)
  const r = scanWorkflows([bad]).failOpenGates
  assert.equal(r.length, 1)
  assert.equal(r[0].step, 'Review verdict')
})

// #5305 — the build review's state on the merged head, counted by code.
const bot = { type: 'Bot', login: 'nuxt-harness[bot]' }
const go = (sha, at = '2026-12-10T00:00:00Z') => ({ user: bot, created_at: at, body: `<!-- build-review-sha:${sha} -->\n✅ go` })
const work = (sha) => ({ head: { ref: 'work-42', sha } })

test('R1 finalReviewOf: a go on the head sha is other', () => {
  assert.equal(finalReviewOf(work('abc'), [go('abc')]), 'other')
})

test('R2 finalReviewOf: a review of an older sha only is pending', () => {
  assert.equal(finalReviewOf(work('abc'), [go('def')]), 'pending')
})

test('R3 finalReviewOf: a human comment with the marker does not count', () => {
  const human = { ...go('abc'), user: { type: 'User', login: 'someone' } }
  assert.equal(finalReviewOf(work('abc'), [human]), 'pending')
})

test('R4 finalReviewOf: no-go with the final marker is final', () => {
  const c = { user: bot, created_at: '2026-12-10T00:00:00Z', body: '<!-- build-review-sha:abc -->\n<!-- build-review-verdict:no-go -->\n<!-- build-review-final -->\n🔴 rejected' }
  assert.equal(finalReviewOf(work('abc'), [c]), 'final')
})

test('R5 finalReviewOf: a non work-N head is null', () => {
  assert.equal(finalReviewOf({ head: { ref: 'epic/12-x', sha: 'abc' } }, [go('abc')]), null)
  assert.equal(finalReviewOf({ head: { ref: 'fix/thing', sha: 'abc' } }, []), null)
})

test('R6 countFinalReviews: all six kinds, null rows skipped', () => {
  const rows = [
    { finalReview: finalReviewOf(work('abc'), [go('abc')]) },
    { finalReview: finalReviewOf(work('abc'), [go('def')]) },
    { finalReview: finalReviewOf(work('abc'), [{ ...go('abc'), user: { type: 'User', login: 'someone' } }]) },
    { finalReview: finalReviewOf(work('abc'), [{ user: bot, created_at: '2026-12-10T00:00:00Z', body: '<!-- build-review-sha:abc -->\n<!-- build-review-verdict:no-go -->\n<!-- build-review-final -->' }]) },
    { finalReview: finalReviewOf({ head: { ref: 'epic/12-x', sha: 'abc' } }, [go('abc')]) }
  ]
  assert.deepEqual(countFinalReviews(rows), { other: 1, round1: 0, final: 1, failed: 0, 'needs-owner': 0, pending: 2 })
  assert.deepEqual(countFinalReviews([]), { other: 0, round1: 0, final: 0, failed: 0, 'needs-owner': 0, pending: 0 })
})
