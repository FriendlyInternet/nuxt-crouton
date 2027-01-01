// Scheduled jobs whose real work failed must end red after delivering what they could (#5756).
//
// The job watch only sees red. A refused Resend mail (`curl -sS` exits 0 on HTTP 4xx/5xx), a
// missing digest, a failed drift report behind continue-on-error all used to leave the run green.
// Dependency-free text parse, in the style of weekly-workflow.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = f => readFileSync(`.github/workflows/${f}`, 'utf8')
// The last real step: a gh-wait job must end with `Save GitHub call count` (C12, #4776), so a
// trailing save step is skipped and the step before it is the one judged.
const lastStep = text => {
  let lines = text.split('\n')
  const save = lines.findLastIndex(l => /^ {6}- name: Save GitHub call count\s*$/.test(l))
  if (save >= 0 && lines.slice(save + 1).every(l => !/^ {6}- /.test(l))) lines = lines.slice(0, save)
  const i = lines.findLastIndex(l => /^ {6}- /.test(l))
  return lines.slice(i).join('\n')
}

for (const f of ['skills-digest.yml', 'housekeeping.yml']) {
  test(`${f}: every Resend curl fails on an HTTP error`, () => {
    const curls = read(f).split('\n').filter(l => /curl\b.*api\.resend\.com\/emails/.test(l))
    assert.ok(curls.length > 0, 'no Resend curl found')
    for (const l of curls) assert.match(l, /--fail-with-body/, l.trim())
  })
}

for (const f of ['skills-digest.yml']) {
  test(`${f}: no rendered digest ends red`, () => {
    const lines = read(f).split('\n')
    const i = lines.findIndex(l => l.includes('No rendered digest HTML/text found'))
    assert.ok(i >= 0, 'no-digest branch not found')
    assert.match(lines[i], /::error::/)
    assert.match(lines[i + 1], /^\s*exit 1\s*$/)
  })
}

test('housekeeping.yml: the last step ends red when the drift report failed', () => {
  const step = lastStep(read('housekeeping.yml'))
  assert.match(step, /steps\.drift\.outcome == 'failure'/)
  assert.match(step, /exit 1/)
})

// #6102 T7: the app start check is report-only (a broken app stays green), bounded in time,
// and a check step that could not run ends the run red after the digest is delivered.
test('housekeeping.yml: the app start step is report-only, time-boxed, and its failure ends red', () => {
  const text = read('housekeeping.yml')
  const lines = text.split('\n')
  const i = lines.findIndex(l => /^\s+id: appstart\s*$/.test(l))
  assert.ok(i >= 0, 'no step with id: appstart')
  let end = lines.findIndex((l, j) => j > i && /^ {6}- /.test(l))
  if (end < 0) end = lines.length
  let start = i
  while (start > 0 && !/^ {6}- /.test(lines[start])) start--
  const step = lines.slice(start, end).join('\n')
  // The step is report-only, so a broken app never turns the run red.
  assert.match(step, /continue-on-error:\s+true/)
  assert.match(step, /timeout-minutes: 25/)
  assert.match(step, /node scripts\/app-start-report\.mjs --json --out app-start-report\.json/)
  assert.match(text, /^ {4}timeout-minutes: 45\s*$/m, 'job limit is 45 minutes')
  assert.match(text, /APP_START_REPORT_FILE: app-start-report\.json/)
  const last = lastStep(text)
  assert.match(last, /steps\.appstart\.outcome == 'failure'/)
  assert.match(last, /steps\.drift\.outcome == 'failure'/)
  assert.match(last, /exit 1/)
})
