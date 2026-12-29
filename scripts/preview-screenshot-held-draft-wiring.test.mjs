// #5944 T5 — preview-screenshot.yml runs the held-draft "Ready for your ok" check after it publishes,
// so a picture that lands after CI Gate still gets its note. Reads the workflow as text
// (same approach as plan-hold.test.mjs). node --test scripts/preview-screenshot-held-draft-wiring.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const wf = readFileSync(new URL('../.github/workflows/preview-screenshot.yml', import.meta.url), 'utf8')

/** The text of the step whose run line calls the script (up to the next step). */
function readyStep() {
  const publish = wf.indexOf('- name: Publish result')
  assert.ok(publish > 0, 'Publish result step present')
  const call = wf.indexOf('node scripts/lib/held-draft-ready.mjs post', publish)
  assert.ok(call > publish, 'the check runs after Publish result')
  const start = wf.lastIndexOf('- name:', call)
  assert.ok(start > publish, 'in its own step after Publish result')
  const next = wf.indexOf('- name:', call)
  return wf.slice(start, next > 0 ? next : undefined)
}

// covers: T5
test('T5: a step after Publish result runs held-draft-ready.mjs post with the App token, skipped while waiting', () => {
  const s = readyStep()
  assert.match(s, /GH_TOKEN: \$\{\{ steps\.token\.outputs\.token \}\}/)
  assert.match(s, /if: [^\n]*steps\.target\.outputs\.wait != 'true'/)
  assert.match(s, /if: [^\n]*steps\.publish\.outcome == 'success'/)
  assert.match(s, /PR: \$\{\{ steps\.target\.outputs\.pr \}\}/)
  assert.match(s, /node scripts\/lib\/held-draft-ready\.mjs post "\$PR" \|\| echo "::warning::/, 'never fails the job')
})
