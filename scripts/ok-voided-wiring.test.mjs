/** #4815 — text checks that the voided-`ok` note stays wired before the v1 branch. node --test scripts/ok-voided-wiring.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const y = readFileSync(new URL('../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')

// covers: T4
test('okVoidedNote runs after ownerMergeGo and before the first `if (v1) {`, inside a try/catch that warns', () => {
  const goAt = y.indexOf('ownerMergeGo({')
  const noteAt = y.indexOf('okVoidedNote(')
  const v1At = y.indexOf('if (v1) {')
  assert.ok(goAt > 0 && noteAt > 0 && v1At > 0)
  assert.ok(goAt < noteAt && noteAt < v1At, 'okVoidedNote must sit between ownerMergeGo and if (v1)')
  const line = y.slice(y.lastIndexOf('\n', noteAt), y.indexOf('\n', noteAt))
  assert.match(line, /try \{/)
  assert.match(line, /catch \(e\) \{ core\.warning\(/)
  assert.match(line, /needsOwnerOk\(/)
  assert.match(line, /createComment\(/)
})

test('okVoidedNote and needsOwnerOk come from the default-branch helpers', () => {
  assert.match(y, /\{[^}]*okVoidedNote[^}]*\} = await import\(`\$\{process\.env\.GITHUB_WORKSPACE\}\/scripts\/lib\/ok-reply\.mjs`\)/)
  assert.match(y, /\{[^}]*needsOwnerOk[^}]*\} = await import\(`\$\{process\.env\.GITHUB_WORKSPACE\}\/scripts\/lib\/pr-merge-gate\.mjs`\)/)
})
