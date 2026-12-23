// covers: T8 (#5631) — wiring of one-review-at-a-time, read from the workflow files (same approach as
// plan-hold.test.mjs): the concurrency group puts a CI-started run and a sweep dispatch for the same
// branch in one group; the sweep passes `branch`; the "Build review" check completes before the
// build:approved label and is always closed from a trusted copy, never as failure.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8')
const wf = read('build-review.yml')
const sweep = read('automerge-epic-subpr.yml')

const groupExpr = () => {
  const m = /^\s*group:\s*build-review-\$\{\{\s*(.+?)\s*\}\}\s*$/m.exec(wf)
  assert.ok(m, 'concurrency group not found')
  return m[1]
}

// A small stand-in for GitHub's expression language: &&, ||, format(), property paths, string literals.
function evaluate(expr, ctx) {
  const toks = expr.match(/'[^']*'|&&|\|\||\(|\)|,|[A-Za-z_][\w.-]*/g)
  let i = 0
  const peek = () => toks[i]
  const path = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx)
  const primary = () => {
    const t = toks[i++]
    if (t === '(') { const v = or(); i++; return v }
    if (t.startsWith("'")) return t.slice(1, -1)
    if (t === 'format') {
      i++ // (
      const args = [or()]
      while (peek() === ',') { i++; args.push(or()) }
      i++ // )
      return args[0].replace(/\{(\d+)\}/g, (_, n) => String(args[Number(n) + 1] ?? ''))
    }
    return path(t)
  }
  const and = () => { let v = primary(); while (peek() === '&&') { i++; const r = primary(); v = v ? r : v } return v }
  const or = () => { let v = and(); while (peek() === '||') { i++; const r = and(); v = v || r } return v }
  return or()
}

const group = (inputs, head_branch) =>
  `build-review-${evaluate(groupExpr(), { inputs, github: { event: { workflow_run: { head_branch } } } }) ?? ''}`

test('a CI start and a sweep dispatch for the same branch share one group; body/outside get their own', () => {
  const ci = group({}, 'work-7')
  assert.equal(ci, 'build-review-work-7')
  assert.equal(group({ pr: '9', branch: 'work-7' }), ci)
  const body = group({ pr: '9', reason: 'body' })
  const outside = group({ pr: '9', reason: 'outside' })
  assert.equal(body, 'build-review-9-body')
  assert.equal(outside, 'build-review-9-outside')
  assert.notEqual(body, ci)
  assert.notEqual(outside, ci)
  assert.equal(group({ pr: '9' }), 'build-review-9')
})

test('branch is a declared workflow_dispatch input', () => {
  const inputs = wf.slice(wf.indexOf('workflow_dispatch:'), wf.indexOf('concurrency:'))
  assert.match(inputs, /^\s{6}branch:\n\s+description:[^\n]+\n\s+required: false/m)
})

test('the sweep passes branch: p.head.ref to both the hand-off guard and the dispatch', () => {
  assert.match(sweep, /handoffGuard\(\{ kind: 'dispatch', issue: p\.number, workflow: 'build-review\.yml', inputs: \{ pr: String\(p\.number\), branch: p\.head\.ref \} \}/)
  assert.match(sweep, /createWorkflowDispatch\(\{ owner, repo, workflow_id: 'build-review\.yml', ref: 'main', inputs: \{ pr: String\(p\.number\), branch: p\.head\.ref \} \}\)/)
  assert.doesNotMatch(sweep, /'build-review\.yml'[^\n]*inputs: \{ pr: String\(p\.number\) \}/)
})

test('the post step completes the check before it adds build:approved', () => {
  const from = wf.indexOf('- name: Post the verdict')
  const step = wf.slice(from, wf.indexOf('- name: Close the Build review check', from))
  assert.match(step, /CHECK_ID: \$\{\{ steps\.check\.outputs\.id \}\}/)
  const complete = step.indexOf('build-review-check.mjs" complete --id "$CHECK_ID" --conclusion success')
  const label = step.indexOf('label:"build:approved"')
  assert.ok(complete > 0, 'complete call present in the post step')
  assert.ok(label > complete, 'complete comes before the build:approved label')
  assert.ok(step.indexOf('echo "posted=1"') > 0)
})

test('the mark step creates the check; the close step always runs from a trusted copy; never failure', () => {
  const mark = wf.slice(wf.indexOf('- name: Mark the review as running'), wf.indexOf('- uses: actions/setup-node'))
  assert.match(mark, /id: check/)
  assert.match(mark, /continue-on-error: true # why: /)
  assert.match(mark, /build-review-check\.mjs create --sha "\$SHA" --reason/)
  const from = wf.indexOf('- name: Close the Build review check')
  assert.ok(from > 0, 'close step present')
  const close = wf.slice(from, wf.indexOf('- name: Save GitHub call count', from))
  assert.match(close, /if: always\(\) && steps\.check\.outputs\.id != ''/)
  assert.match(close, /continue-on-error: true # why: /)
  assert.match(close, /T="\$\(mktemp -d\)"; git archive "origin\/\$\{\{ github\.event\.repository\.default_branch \}\}" scripts \| tar -x -C "\$T"/)
  assert.match(close, /node "\$T\/scripts\/lib\/build-review-check\.mjs" close --id "\$CHECK_ID" --posted/)
  assert.doesNotMatch(wf, /build-review-check\.mjs[^\n]*--conclusion failure/)
})

// covers: T11 (#5634) — the merge step passes a running "Build review" into decideLeafMerge
test('5634 T11: the merge step imports isReviewRunning and passes reviewRunning to decideLeafMerge', () => {
  assert.match(sweep, /const \{ decideLeafMerge,[^\n]*isReviewRunning[^\n]*\} = await import\(`\$\{process\.env\.GITHUB_WORKSPACE\}\/scripts\/lib\/pr-merge-gate\.mjs`\)/)
  // guarded: the job runs main's scripts, which may not export isReviewRunning yet (an unguarded call crashed the merge job)
  assert.match(sweep, /decideLeafMerge\(\{[^\n]*reviewRunning: typeof isReviewRunning === 'function' \? isReviewRunning\(checkRuns\) : false \}\)/)
})
