/** #5683 T5 — Loop Station reads epic-blocks.json; the weekly run-tokens steps are gone. node --test scripts/loop-station-wiring.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const wf = (f) => readFileSync(join(ROOT, '.github/workflows', f), 'utf8')
const UNPACK = 'mkdir -p "$RUNNER_TEMP/run-records" && git archive origin/pipeline-data records | tar -x -C "$RUNNER_TEMP/run-records"'

// covers: T5
test('weekly.yml has no run-tokens step and the epic-blocks step unpacks the run records first', () => {
  const y = wf('weekly.yml')
  assert.doesNotMatch(y, /run-tokens/)
  const job = y.slice(y.indexOf('\n  findings:'), y.indexOf('\n  advisor:'))
  const step = job.slice(job.indexOf('name: Record numbers per 10 finished epics'), job.indexOf('name: Open epic-blocks data PR'))
  const unpack = step.indexOf(UNPACK)
  const run = step.indexOf('node scripts/epic-blocks.mjs')
  assert.ok(unpack >= 0, 'unpack line missing from the epic-blocks step')
  assert.ok(run > unpack, 'node scripts/epic-blocks.mjs must come after the unpack line')
  // the unpack happens exactly once in the job
  assert.equal(job.split(UNPACK).length, 2)
})

test('loop-station-refresh.yml watches epic-blocks.json and neither old file', () => {
  const y = wf('loop-station-refresh.yml')
  assert.match(y, /paths:[\s\S]*- writeups\/loop-station\/epic-blocks\.json/)
  assert.doesNotMatch(y, /first-reviews\.json/)
  assert.doesNotMatch(y, /run-tokens\.json/)
})

test('no tracked file under scripts/, .github/ or pocs/loop-station/ names run-tokens.json except this test', () => {
  const self = relative(ROOT, fileURLToPath(import.meta.url))
  const files = execFileSync('git', ['ls-files', '--', 'scripts', '.github', 'pocs/loop-station'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .filter((f) => f !== self)
  const hits = files.filter((f) => {
    try { return readFileSync(join(ROOT, f), 'utf8').includes('run-tokens.json') } catch { return false }
  })
  assert.deepEqual(hits, [])
})
