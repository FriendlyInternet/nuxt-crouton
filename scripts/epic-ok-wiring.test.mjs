/** #3105 — text checks that the epic → main `ok` wiring stays in place. node --test scripts/epic-ok-wiring.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = f => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
const job = (src, name, next) => src.slice(src.indexOf(`\n  ${name}:`), src.indexOf(`\n  ${next}:`))

test('approve-epic says `ok`, never `lgtm`, and never enables GitHub auto-merge', () => {
  const j = job(read('on-comment.yml'), 'approve-epic', 'close-epic')
  assert.ok(j.length > 200)
  assert.doesNotMatch(j, /lgtm/)
  assert.doesNotMatch(j, /enablePullRequestAutoMerge/)
  assert.match(j, /createWorkflowDispatch/)
  assert.match(j, /ownerMergeGo/)
})

test('fix-ci-on-failure can be started by hand and hands back with the branch', () => {
  const y = read('fix-ci-on-failure.yml')
  assert.match(y, /workflow_dispatch:/)
  // the hand-back lives in the guard script the workflow runs (#3452), through the saved-hand-off wrapper (#3306)
  assert.match(y, /git show "origin\/\$DEFAULT_BRANCH:scripts\/fix-bot-guard\.sh"/)
  const guard = readFileSync(new URL('./fix-bot-guard.sh', import.meta.url), 'utf8')
  assert.match(guard, /handoff-exec\.mjs dispatch[^\n]*branch:\$b/)
  assert.doesNotMatch(y, /github\.event\.workflow_run\.(id|name|html_url)/)
})

// covers: T14
test('the sweep decides epic → main with decideEpicMerge', () => {
  assert.match(read('automerge-epic-subpr.yml'), /decideEpicMerge\(\{ pr, checkRuns, go, mainRuns, statuses \}\)/)
})

// covers: T14
test('approve-epic drops superseded runs, reads main + statuses, and prints the #4946 report', () => {
  const j = job(read('on-comment.yml'), 'approve-epic', 'close-epic')
  // readEpicChecks does liveCheckRuns + getCombinedStatusForRef + mainCheckRuns (behaviour tested in
  // epic-merge-decision.test.mjs); reportLine prints "Red on main too (not counted)" (#5008).
  assert.match(j, /readEpicChecks\(\{ github, owner, repo, sha: pr\.head\.sha/)
  assert.match(j, /✅ \*\*Merged\*\*[^\n]*every check green[^\n]*\$\{reportLine\(d\)\}/)
  assert.match(read('automerge-epic-subpr.yml'), /readMainRuns\(\{ github, owner, repo, checkRuns, wfRuns/)
  assert.match(j, /decideEpicMerge\(\{ comment: context\.payload\.comment, pr, checkRuns, go, mainRuns, statuses \}\)/)
})

// covers: T26
test('approve-epic replies to red with epicRedReply and starts the fix bot only when it says so (#5008)', () => {
  const j = job(read('on-comment.yml'), 'approve-epic', 'close-epic')
  assert.match(j, /epicRedReply \} = await import\(/)
  const red = j.slice(j.indexOf("if (d.action === 'red')"), j.indexOf("if (d.action === 'wait')"))
  assert.match(red, /const r = epicRedReply\(d\.failing\)/)
  // the not-startFix return comes BEFORE the dispatch
  const skip = red.indexOf('if (!r.startFix) { await say(r.note); return }')
  assert.ok(skip > 0 && skip < red.indexOf('createWorkflowDispatch'))
  assert.match(red, /await say\(r\.note\)/)
  assert.match(red, /await say\(r\.failedNote\(e\.message\)\)/)
  assert.doesNotMatch(j, /both gates green/)
})
