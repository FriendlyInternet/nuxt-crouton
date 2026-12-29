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

// #6003 replaces the #4164/#5944 skip-branch cases: a held draft is now reviewed, so the note waits for the go.
// covers: T8 (#6003)
test('T8 (#6003): the skip branch no longer posts the ready note (nor the old inline shell)', () => {
  const s = skipBranch()
  assert.doesNotMatch(s, /held-draft-ready/)
  assert.doesNotMatch(s, /gh api --paginate --slurp/)
  assert.doesNotMatch(s, /gh pr comment "\$PR" --body "\$NOTE"/)
})

// covers: T8 (#6003)
test('T8 (#6003): the pick step reads the body, so build-review-pick.mjs can see the full-watch marker', () => {
  const from = wf.indexOf('- name: Pick the PR to review')
  const step = wf.slice(from, wf.indexOf('- name:', from + 10))
  assert.match(step, /J="\$\(gh pr view "\$PR" --json [^\n)]*\bbody\b/)
  assert.match(step, /echo "\$J" \| node scripts\/build-review-pick\.mjs/)
})

// covers: T8 (#6003)
test('T8 (#6003): the "already reviewed" branch checks the note for a draft, with a warning fallback', () => {
  const line = wf.split('\n').find((l) => l.includes('already reviewed ($DEDUP) — skip'))
  assert.ok(line, 'already-reviewed line present')
  assert.match(line, /\[ "\$\(echo "\$J" \| jq -r \.isDraft\)" = true \] && \{ node scripts\/lib\/held-draft-ready\.mjs post "\$PR" \|\| echo "::warning::/)
  assert.match(line, /skip=true/)
})

// covers: T8 (#6003)
test('T8 (#6003): a step after "Post the verdict" posts the note from the trusted copy once a verdict posted', () => {
  const post = wf.indexOf('- name: Post the verdict')
  const from = wf.indexOf('- name: Ready-for-your-ok note', post)
  assert.ok(from > post, 'note step comes after Post the verdict')
  const step = wf.slice(from, wf.indexOf('- name:', from + 10))
  assert.match(step, /if: \$\{\{ !cancelled\(\) && steps\.post\.outputs\.posted == '1' \}\}/)
  assert.match(step, /continue-on-error: true # why:/)
  assert.match(step, /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  assert.match(step, /node "\$RUNNER_TEMP\/trusted\/scripts\/lib\/held-draft-ready\.mjs" post "\$PR" \|\| echo "::warning::/)
})

// covers: T9 (#6003)
test('T9 (#6003): the go reads isDraft and render gets --pr-json', () => {
  assert.match(wf, /gh pr view "\$PR" --json labels,baseRefName,headRefName,isDraft > "\$D\/nok-pr\.json"/)
  assert.match(wf, /build-verdict\.mjs" render [^\n]*--pr-json "\$D\/nok-pr\.json"/)
})

test('T2: the verdict step computes needsOwnerOk from the trusted copy and passes --needs-ok', () => {
  const from = wf.indexOf('- name: Post the verdict')
  const step = wf.slice(from, wf.indexOf('release-traffic:', from))
  assert.match(step, /needsOwnerOk/)
  assert.match(step, /RUNNER_TEMP\/trusted\/scripts\/lib/)
  assert.match(step, /build-verdict\.mjs" render [^\n]*--needs-ok/)
})
