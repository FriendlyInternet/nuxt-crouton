// node --test scripts/ok-receipt-wiring.test.mjs — the ok receipt's wiring in on-comment.yml (#5109).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../.github/workflows/on-comment.yml', import.meta.url), 'utf8')
/** The text of one top-level job, up to the next job. */
function job(name) {
  const start = src.indexOf(`\n  ${name}:\n`)
  assert.ok(start >= 0, `job ${name} exists`)
  const rest = src.slice(start + 1)
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}
// The receipt is advisory (#5109): its token and post steps must never fail the run. Built from
// parts, like finish-check.mjs, so this pattern is not itself read as a workflow setting.
const ADVISORY = new RegExp('continue-on-error' + ': true')
/** The steps of a job, split on `      - `. */
const steps = (j) => j.split(/\n      - /).slice(1)

/**
 * Lines of a `script: |` block: from the line after `script: |` to the last non-blank line before
 * the indentation drops back.
 */
function scriptLines(text) {
  const lines = text.split('\n')
  const at = lines.findIndex((l) => /^\s+script: \|\s*$/.test(l))
  assert.ok(at >= 0, 'has a script: | block')
  const indent = lines[at].match(/^\s*/)[0].length
  const body = []
  for (const l of lines.slice(at + 1)) {
    if (l.trim() && l.match(/^\s*/)[0].length <= indent) break
    body.push(l)
  }
  while (body.length && !body[body.length - 1].trim()) body.pop()
  return body.length
}

// covers: T6
test('T6 ok-receipt needs route + the 5 handler jobs', () => {
  const j = job('ok-receipt')
  const needs = j.match(/\n    needs: \[([^\]]+)\]/)
  assert.ok(needs, 'needs is a list')
  const list = needs[1].split(',').map((s) => s.trim())
  for (const n of ['route', 'resume', 'test-card', 'approve-epic', 'approve-draft', 'explain-skipped-approval']) {
    assert.ok(list.includes(n), `needs ${n}`)
  }
})

// covers: T6
test('T6 ok-receipt if: always(), the owner login, the handled kinds, never automerge-go', () => {
  const j = job('ok-receipt')
  const cond = j.slice(j.indexOf('\n    if:'), j.indexOf('\n    concurrency:'))
  assert.match(cond, /always\(\)/)
  assert.match(cond, /needs\.route\.result == 'success'/)
  assert.ok(cond.includes("(vars.PIPELINE_OWNER || 'pmcp')"))
  assert.ok(cond.includes('["resume","test-card","approve-epic","approve-draft","none"]'))
  assert.doesNotMatch(cond, /automerge-go/)
})

// covers: T6
test('T6 ok-receipt: one per comment, App token, runs the script with every value through env', () => {
  const j = job('ok-receipt')
  assert.match(j, /\n    concurrency:\n      group: ok-receipt-\$\{\{ github\.event\.comment\.id \}\}\n/)
  assert.match(j, /\n    timeout-minutes: 3\n/)
  assert.match(j, /\n    permissions:\n      contents: read\n    steps:/)
  const s = steps(j)
  const token = s.find((x) => x.includes('actions/create-github-app-token'))
  assert.ok(token, 'mints the Harness App token')
  assert.match(token, ADVISORY)
  const run = s.find((x) => x.includes('run: node scripts/ok-receipt.mjs'))
  assert.ok(run, 'runs node scripts/ok-receipt.mjs')
  assert.match(run, ADVISORY)
  assert.match(run, /NEEDS_JSON: \$\{\{ toJSON\(needs\) \}\}/)
  assert.match(run, /COMMENT_AT: \$\{\{ github\.event\.comment\.created_at \}\}/)
  assert.match(run, /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  const runLine = run.split('\n').find((l) => l.includes('run:'))
  assert.doesNotMatch(runLine, /\$\{\{/, 'no expression inline in run:')
})

// covers: T6
test('T6 the 4 handler jobs expose outputs.outcome from their step', () => {
  const ids = { 'approve-epic': 'epic', 'approve-draft': 'draft', 'explain-skipped-approval': 'explain', 'test-card': 'reply' }
  for (const [name, id] of Object.entries(ids)) {
    const j = job(name)
    assert.match(j, new RegExp(`\\n    outputs:\\n      outcome: \\$\\{\\{ steps\\.${id}\\.outputs\\.outcome \\}\\}`), name)
    assert.match(j, new RegExp(`id: ${id}\\n`), `${name} step id`)
  }
})

// covers: T6
test('T6 the quiet paths set the outcome on the same lines', () => {
  const e = job('approve-epic')
  assert.match(e, /if \(d\.action === 'ignore'\) return core\.setOutput\('outcome', 'skipped:' \+ plainGoReason\(d\.reason\)\)/)
  assert.match(e, /core\.setOutput\('outcome', 'skipped:' \+ plainGoReason\(go\.reason\)\)/)
  assert.ok(e.indexOf('replyIfConflicting') < e.indexOf('Approved — merges when the checks finish'))
  assert.match(job('approve-draft'), /core\.setOutput\('outcome', 'skipped:this PR is not a draft any more/)
})

// covers: T6 — size guard: the handlers' inline scripts did not grow (#3452)
test('T6 size guard: approve-epic ≤ 48, approve-draft ≤ 50, the resume revise step ≤ 40 lines', () => {
  assert.ok(scriptLines(job('approve-epic')) <= 48, `approve-epic ${scriptLines(job('approve-epic'))}`)
  assert.ok(scriptLines(job('approve-draft')) <= 50, `approve-draft ${scriptLines(job('approve-draft'))}`)
  const resume = job('resume')
  const revise = steps(resume).find((s) => /\n\s+id: revise\n/.test(s))
  assert.ok(revise, 'the revise step inside job resume')
  assert.ok(scriptLines(revise) <= 40, `revise step ${scriptLines(revise)}`)
})
