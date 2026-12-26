// Scheduled jobs whose real work failed must end red after delivering what they could (#5756).
//
// The job watch only sees red. A refused Resend mail (`curl -sS` exits 0 on HTTP 4xx/5xx), a
// missing digest, a failed drift report or a failed changelog sync behind continue-on-error all
// used to leave the run green. Dependency-free text parse, in the style of weekly-workflow.test.mjs.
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
const stepNamed = (text, name) => {
  const lines = text.split('\n')
  const start = lines.findIndex(l => l.includes(`- name: ${name}`))
  assert.ok(start >= 0, `step "${name}" not found`)
  const rel = lines.slice(start + 1).findIndex(l => /^ {6}- /.test(l) || /^ {0,4}\S/.test(l))
  return lines.slice(start, rel < 0 ? lines.length : start + 1 + rel).join('\n')
}

for (const f of ['epic-digest.yml', 'skills-digest.yml', 'housekeeping.yml']) {
  test(`${f}: every Resend curl fails on an HTTP error`, () => {
    const curls = read(f).split('\n').filter(l => /curl\b.*api\.resend\.com\/emails/.test(l))
    assert.ok(curls.length > 0, 'no Resend curl found')
    for (const l of curls) assert.match(l, /--fail-with-body/, l.trim())
  })
}

for (const f of ['epic-digest.yml', 'skills-digest.yml']) {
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

test('sync-changelogs.yml: the sync step keeps going, the last step ends red on its fault', () => {
  const text = read('sync-changelogs.yml')
  const sync = stepNamed(text, 'Run changelog sync')
  assert.match(sync, /^\s*id: sync\s*$/m)
  assert.match(sync, /^\s*continue-on-error: true\s*$/m) // # why: the sync must keep going so the data PR ships (#5756)
  const step = lastStep(text)
  assert.match(step, /steps\.sync\.outcome == 'failure'/)
  assert.match(step, /exit 1/)
})
