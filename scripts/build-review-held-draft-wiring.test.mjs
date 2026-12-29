// #4164 T2 — build-review.yml wires the held-draft "Ready for your ok" note and the reply-ok Next line.
// Reads the workflow as text (same approach as plan-hold.test.mjs). node --test scripts/build-review-held-draft-wiring.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const wf = readFileSync(new URL('../.github/workflows/build-review.yml', import.meta.url), 'utf8')

const skipBranch = () => {
  const from = wf.indexOf('not a ready pipeline PR — skip')
  assert.ok(from > 0, 'skip branch present')
  const to = wf.indexOf('skip=true', from)
  assert.ok(to > from, 'skip branch ends with skip=true')
  return wf.slice(from, to)
}

test('T2: the skip branch checks a work-<N> draft with no INPUT_PR guard (CI Gate is read by the script, #5944)', () => {
  const s = skipBranch()
  assert.match(s, /\[ "\$\{REF#work-\}" != "\$REF" \] && \[ "\$\(echo "\$J" \| jq -r \.isDraft\)" = true \]/)
  assert.doesNotMatch(s, /INPUT_PR/)
})

test('T2: the skip branch runs held-draft-ready.mjs post with a warning fallback', () => {
  const s = skipBranch()
  assert.match(s, /node scripts\/lib\/held-draft-ready\.mjs post "\$PR" \|\| echo "::warning::/, 'the call cannot trip set -e')
})

// covers: T6
test('T6: the old inline shell (check-runs, slurp, gh pr comment) is gone from the skip branch', () => {
  const s = skipBranch()
  assert.match(s, /node scripts\/lib\/held-draft-ready\.mjs post "\$PR" \|\| echo "::warning::/)
  assert.doesNotMatch(s, /gh api --paginate --slurp/)
  assert.doesNotMatch(s, /gh pr comment "\$PR" --body "\$NOTE"/)
})

test('T2: the verdict step computes needsOwnerOk from the trusted copy and passes --needs-ok', () => {
  const from = wf.indexOf('- name: Post the verdict')
  const step = wf.slice(from, wf.indexOf('release-traffic:', from))
  assert.match(step, /needsOwnerOk/)
  assert.match(step, /RUNNER_TEMP\/trusted\/scripts\/lib/)
  assert.match(step, /build-verdict\.mjs" render [^\n]*--needs-ok/)
})
