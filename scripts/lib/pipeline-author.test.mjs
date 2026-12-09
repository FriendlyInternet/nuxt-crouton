// #4987 — one check for who wrote a pipeline note or PR. node --test scripts/lib/pipeline-author.test.mjs
// The script call sites are tested next to their own code (handoff, build-review-sweep, claim-facts,
// pr-merge-gate-io). Here: the helper, and the workflow jq filters run with real jq on real-shaped comments.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { PIPELINE_BOTS, byPipelineBot, sameRepoPr } from './pipeline-author.mjs'

test('byPipelineBot: our two bots count, anyone else does not', () => {
  for (const login of PIPELINE_BOTS) assert.equal(byPipelineBot({ user: { login } }), true)
  assert.equal(byPipelineBot({ user: { login: 'Nuxt-Harness[bot]' } }), true)
  for (const c of [{ user: { login: 'pmcp' } }, { user: { login: 'claude[bot]' } }, { user: null }, {}, null]) assert.equal(byPipelineBot(c), false)
})

test('sameRepoPr: a branch in this repo counts; a fork or a deleted fork does not', () => {
  assert.equal(sameRepoPr({ head: { repo: { full_name: 'O/R' } } }, 'o/r'), true)
  assert.equal(sameRepoPr({ head: { repo: { full_name: 'x/r' } } }, 'o/r'), false)
  assert.equal(sameRepoPr({ head: { repo: null } }, 'o/r'), false)
  assert.equal(sameRepoPr(null, 'o/r'), false)
})

const wf = (name) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')
// The jq program on the first line containing `anchor`.
function jqOn(name, anchor) {
  const line = wf(name).split('\n').find((l) => l.includes(anchor))
  assert.ok(line, `${anchor} not found in ${name}`)
  return line.match(/--jq '([^']*)'/)[1] // single quotes: the shell passes it to jq verbatim
}
const jq = (prog, input) => execFileSync('jq', ['-r', prog], { input: JSON.stringify(input) }).toString().trim()
const note = (login, body) => ({ user: { login }, body })

const SITES = [
  ['build-review.yml', 'grep -qF "$DEDUP"', '<!-- build-review-sha:abc -->'],
  ['work-issue-pidev.yml', 'LAST_V="$(gh api', '<!-- build-review-verdict:no-go -->'],
]
// build-review.yml PRIOR and work-issue-pidev.yml ROUND_N no longer filter in jq: both call
// build-review-rounds.mjs, which uses byPipelineBot (tested in build-review-rounds.test.mjs, #5001).

for (const [file, anchor, body] of SITES) {
  test(`${file} (${anchor}): the filter names exactly our bots`, () => {
    const prog = jqOn(file, anchor)
    const named = [...prog.matchAll(/\.user\.login == "([^"]+)"/g)].map((m) => m[1]).sort()
    assert.deepEqual(named, [...PIPELINE_BOTS].sort())
  })
  test(`${file} (${anchor}): our bot's note is read, another author's is ignored`, () => {
    const prog = jqOn(file, anchor)
    for (const bot of PIPELINE_BOTS) assert.notEqual(jq(prog, [note(bot, body)]).replace(/^0$/, ''), '')
    assert.equal(jq(prog, [note('pmcp', body)]).replace(/^0$/, ''), '')
  })
}
