// #5185 T10 — build-review.yml prints an unreadable verdict to the log and puts the parser's reasons in the 🔴 note.
// Reads the workflow as text (same approach as build-review-held-draft-wiring.test.mjs). node --test scripts/build-review-malformed-log.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const wf = readFileSync(new URL('../.github/workflows/build-review.yml', import.meta.url), 'utf8')

// covers: T10
test('T10: the parser call writes its errors, and its failure branch logs the verdict before failing with the details', () => {
  const call = wf.split('\n').find((l) => l.includes('DECISION="$(node') && l.includes('build-verdict.mjs'))
  assert.ok(call, 'parser call present')
  const flag = call.indexOf('--errors-file "$D/verdict-errors.txt"')
  const malformed = call.indexOf('build-verdict.mjs" malformed "$D/verdict.md" "$D/verdict-errors.txt" "$D/verdict-details.md"')
  const failCall = call.indexOf('fail "verdict was malformed" "$(cat "$D/verdict-details.md"')
  assert.ok(flag > 0, 'parser gets --errors-file')
  assert.ok(malformed > flag, 'failure branch runs the malformed subcommand')
  assert.ok(failCall > malformed, 'then fails with the details')
})

// covers: T10
test('T10: fail() passes its optional second argument to printf as data, not in the format', () => {
  const line = wf.split('\n').find((l) => l.includes('build-review-failed-sha:%s') && l.includes('Build review %s'))
  assert.ok(line, 'fail() printf present')
  assert.match(line, /re-run \[the review\]\(%s\)\.%s' "\$SHA" "\$1" "\$RUN_URL" "\$\{2:-\}"\)/)
})
