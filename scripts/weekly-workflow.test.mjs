// The weekly advisor's claude-code-action step must set `allowed_bots` (#5145).
//
// The status app's clock starts weekly.yml as nuxt-harness[bot]. The action refuses a run
// started by an unlisted bot, and the step is continue-on-error, so the run stayed green while
// the advisor never ran. Dependency-free text parse, in the style of review-workflow.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const lines = readFileSync('.github/workflows/weekly.yml', 'utf8').split('\n')
const starts = lines.flatMap((l, i) => (/uses:\s*anthropics\/claude-code-action@/.test(l) ? [i] : []))

test('weekly.yml has exactly one claude-code-action step', () => {
  assert.equal(starts.length, 1)
})

test('every claude-code-action step allows the harness bot', () => {
  for (const [n, start] of starts.entries()) {
    const end = starts[n + 1] ?? lines.length
    const block = lines.slice(start, end).join('\n')
    const m = block.match(/^\s*allowed_bots:\s*"([^"]*)"/m)
    assert.ok(m, `step at line ${start + 1} has no allowed_bots`)
    assert.ok(m[1].includes('nuxt-harness[bot]'), `step at line ${start + 1} omits nuxt-harness[bot]`)
  }
})

// #5756: the AI step is continue-on-error, so the job only ends red if a final step reads its outcome.
test('the last step of job advisor ends red when the AI step failed', () => {
  const start = lines.findIndex(l => /^ {2}advisor:/.test(l))
  assert.ok(start >= 0, 'job advisor not found')
  const rel = lines.slice(start + 1).findIndex(l => /^ {2}\S/.test(l))
  const job = lines.slice(start, rel < 0 ? lines.length : start + 1 + rel)
  const lastStep = job.findLastIndex(l => /^ {6}- /.test(l))
  const step = job.slice(lastStep).join('\n')
  assert.match(step, /steps\.llm\.outcome == 'failure'/)
  assert.match(step, /exit 1/)
})
