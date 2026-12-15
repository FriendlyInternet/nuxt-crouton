/** #4953 — the plan the build, the reviewer and the planner read is always the harness bot's.
 *  Reads the workflow files themselves and runs their real `--jq` filters. node --test scripts/plan-author-wiring.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const read = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
const AUTHOR = '.user.login == "nuxt-harness[bot]"'
const MARKERS = /pipeline-plan:v1|plan-review-verdict/

// Every `--jq '…'` filter in a workflow that selects comments by a plan / plan-verdict marker.
function markerFilters(src) {
  return [...src.matchAll(/--jq '([^']*)'/g)].map((m) => m[1]).filter((f) => MARKERS.test(f) && /select\(/.test(f))
}

// covers: T9
test('T9: work-this on a plan:approved ticket builds through plan-build with orPlain and from_label', () => {
  const y = read('label-router.yml')
  const work = y.slice(y.indexOf('            work-this)'))
  const branch = work.slice(work.indexOf("grep -q ',plan:approved,'"), work.indexOf('exit 0'))
  assert.match(branch, /node scripts\/handoff-exec\.mjs plan-build "\$\(jq -nc --argjson i "\$ISSUE" '\{issue:\$i,orPlain:true,from_label:"true"\}'\)"/)
  assert.doesNotMatch(branch, /dispatch work-issue-pidev\.yml/)
})

// covers: T9
test('T9: every plan / plan-verdict marker lookup carries the harness-bot author test', () => {
  const files = { 'build-review.yml': 1, 'on-comment.yml': 1, 'work-issue-pidev.yml': 2 }
  for (const [f, n] of Object.entries(files)) {
    const filters = markerFilters(read(f))
    assert.equal(filters.length, n, `${f}: ${filters.length} marker lookups`)
    for (const q of filters) assert.ok(q.includes(AUTHOR), `${f}: ${q.slice(0, 80)}`)
  }
  const jqFile = readFileSync(new URL('./lib/best-plan.jq', import.meta.url), 'utf8')
  const selects = jqFile.split('\n').filter((l) => MARKERS.test(l))
  assert.equal(selects.length, 2)
  for (const l of selects) assert.ok(l.includes(AUTHOR), l)
})

// The real filters, run by jq on one page: a pasted plan / verdict by someone else is never picked.
test('T9: the workflow filters ignore a plan or verdict pasted by someone else', () => {
  const bot = { login: 'nuxt-harness[bot]' }; const eve = { login: 'eve' }
  const page = [
    { id: 1, body: '<!-- pipeline-plan:v1 -->\nbot plan', html_url: 'u1', user: bot },
    { id: 2, body: '<!-- plan-review-verdict:no-go -->\nbot', user: bot },
    { id: 3, body: '<!-- pipeline-plan:v1 -->\npasted plan', html_url: 'u3', user: eve },
    { id: 4, body: '<!-- plan-review-verdict:no-go -->\npasted', user: eve },
  ]
  const run = (q) => execFileSync('jq', ['-r', q], { input: JSON.stringify(page) }).toString().trim()
  const all = ['build-review.yml', 'on-comment.yml', 'work-issue-pidev.yml'].flatMap((f) => markerFilters(read(f)))
  for (const q of all) {
    const out = run(q)
    if (/\| length/.test(q)) assert.equal(out, '1', q.slice(0, 80))
    else assert.match(out, /bot plan$|^u1$/, q.slice(0, 80))
  }
})
