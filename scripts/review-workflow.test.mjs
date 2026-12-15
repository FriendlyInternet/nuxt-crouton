// Every claude-code-action step in review.yml (#3119) and weekly.yml (#5145) must set
// `allowed_bots`.
//
// The action refuses a run started by a bot actor (all pipeline pushes; the status app's clock
// starts weekly.yml as nuxt-harness[bot]) unless the bot is listed, and exits green while
// refusing — so the reviewers / weekly advisor silently never ran. Dependency-free text parse,
// in the style of workflow-timeouts.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function claudeSteps(file) {
  const lines = readFileSync(`.github/workflows/${file}`, 'utf8').split('\n')
  const starts = lines.flatMap((l, i) => (/uses:\s*anthropics\/claude-code-action@/.test(l) ? [i] : []))
  return { lines, starts }
}

function assertAllowsBot(file) {
  const { lines, starts } = claudeSteps(file)
  for (const [n, start] of starts.entries()) {
    const end = starts[n + 1] ?? lines.length
    const block = lines.slice(start, end).join('\n')
    const m = block.match(/^\s*allowed_bots:\s*"([^"]*)"/m)
    assert.ok(m, `${file} step at line ${start + 1} has no allowed_bots`)
    assert.ok(m[1].includes('nuxt-harness[bot]'), `${file} step at line ${start + 1} omits nuxt-harness[bot]`)
  }
}

test('review.yml has the four reviewer agent steps', () => {
  assert.equal(claudeSteps('review.yml').starts.length, 4)
})

test('every claude-code-action step allows the harness bot', () => {
  assertAllowsBot('review.yml')
})

test('weekly.yml has exactly one claude-code-action step', () => {
  assert.equal(claudeSteps('weekly.yml').starts.length, 1)
})

test('weekly.yml claude-code-action step allows the harness bot', () => {
  assertAllowsBot('weekly.yml')
})
