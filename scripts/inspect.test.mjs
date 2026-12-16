/**
 * #5330 contract — `node scripts/inspect.mjs <n>` prints a ticket's or PR's live state.
 *
 * The three fixtures are the facts `readFacts` would have returned at the moment a chat (or the
 * pipeline) misread the state this week, cut from the real GitHub data:
 *   pr-5187-0244  the owner's ok was given, then the build review sent the same head back
 *   pr-5182-0133  CI had started 25 s earlier; the pipeline said "CI Gate never reported"
 *   issue-4638    closed itself on 10 Dec; a chat kept saying it waited for the owner
 *
 *   node --test scripts/inspect.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, fmtUtc, gateState, readFacts } from './inspect.mjs'
import { readBlockers } from './can-start.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures/inspect', `${name}.json`), 'utf8'))
const lineOf = (lines, prefix) => lines.find((l) => l.startsWith(prefix))

// covers: T1
test('T1 PR #5187 at 02:44: owner ok yes 02:35, build review sent back, CI Gate success', () => {
  const lines = describe(fixture('pr-5187-0244'))
  assert.equal(lineOf(lines, 'Owner ok:'), 'Owner ok: yes 15 Dec 02:35 UTC')
  assert.equal(lineOf(lines, 'Build review:'), 'Build review: sent back')
  assert.equal(lineOf(lines, 'CI Gate:'), 'CI Gate: success')
  assert.equal(lineOf(lines, 'E2E Gate:'), 'E2E Gate: success')
  assert.equal(lineOf(lines, 'PR #'), 'PR #5187 · open · head 953e8b2')
  assert.match(lines[0], /^#5175 Kassa settings .* · open$/)
})

// covers: T2
test('T2 PR #5182 at 01:33: both gates are running, gate not reported yet — never missing', () => {
  const lines = describe(fixture('pr-5182-0133'))
  assert.equal(lineOf(lines, 'CI Gate:'), 'CI Gate: running, gate not reported yet (started 15 Dec 01:33 UTC)')
  assert.equal(lineOf(lines, 'E2E Gate:'), 'E2E Gate: running, gate not reported yet (started 15 Dec 01:33 UTC)')
  assert.ok(!lines.some((l) => /missing/.test(l)), lines.join('\n'))
})

// covers: T3
test('T3 #4638: the first line says closed (completed) 10 Dec 05:16', () => {
  const lines = describe(fixture('issue-4638'))
  assert.match(lines[0], /^#4638 .* · closed \(completed\) 10 Dec 05:16 UTC$/)
  assert.equal(lineOf(lines, 'PR:'), 'PR: none (no work-4638 branch)')
  assert.equal(fmtUtc('2026-12-10T05:16:30Z'), '10 Dec 05:16 UTC')
})

// covers: T4
test('T4 gateState is missing only when no gate run AND its workflow run is finished or absent', () => {
  const wf = (status) => [{ id: 1, name: 'CI', workflow_id: 9, event: 'pull_request', status, created_at: '2026-12-15T01:33:05Z', run_started_at: '2026-12-15T01:33:05Z', check_suite_id: 11 }]
  assert.equal(gateState('CI Gate', [], wf('in_progress')), 'running, gate not reported yet (started 15 Dec 01:33 UTC)')
  assert.equal(gateState('CI Gate', [], wf('queued')), 'running, gate not reported yet (started 15 Dec 01:33 UTC)')
  assert.equal(gateState('CI Gate', [], wf('completed')), 'missing')
  assert.equal(gateState('CI Gate', [], []), 'missing')
  // the E2E workflow running says nothing about CI Gate
  assert.equal(gateState('CI Gate', [], [{ ...wf('in_progress')[0], name: 'E2E' }]), 'missing')
  // a gate run that is still going is `running`
  assert.equal(gateState('CI Gate', [{ name: 'CI Gate', status: 'in_progress', conclusion: null, started_at: '2026-12-15T01:57:53Z', check_suite: { id: 11 } }], wf('in_progress')), 'running')
})

// covers: T5
test('T5 a finished red gate prints its conclusion, never pending or success', () => {
  const run = (conclusion, started_at = '2026-12-15T02:00:00Z') =>
    ({ name: 'CI Gate', status: 'completed', conclusion, started_at, completed_at: started_at, check_suite: { id: 1 } })
  assert.equal(gateState('CI Gate', [run('failure')], []), 'failure')
  assert.equal(gateState('CI Gate', [run('cancelled')], []), 'cancelled')
  // the newest run wins: a re-run that passed after a red one
  assert.equal(gateState('CI Gate', [run('failure'), run('success', '2026-12-15T03:00:00Z')], []), 'success')
  // GitHub sometimes leaves status in_progress on a finished run (isDone, #3429)
  assert.equal(gateState('CI Gate', [{ ...run('failure'), status: 'in_progress' }], []), 'failure')
})

// covers: T6
test('T6 describe never calls gh; readFacts with a gh that throws still describes, with "could not read:" lines', async () => {
  // describe takes no gh at all: every fixture renders offline.
  for (const name of ['pr-5187-0244', 'pr-5182-0133', 'issue-4638']) assert.ok(describe(fixture(name)).length >= 6)
  const calls = []
  const broken = (args) => { calls.push(args); const e = new Error('gh: HTTP 502 Bad Gateway\nmore'); e.stderr = 'HTTP 502 Bad Gateway\nmore'; throw e }
  const facts = await readFacts(broken, 'FriendlyInternet/nuxt-crouton', 5187)
  assert.ok(calls.length > 0)
  const lines = describe(facts)
  assert.ok(lines.some((l) => l.includes('could not read: HTTP 502 Bad Gateway')), lines.join('\n'))
  assert.ok(lines.find((l) => l.startsWith('Claim:')).includes('could not read:'))
  assert.ok(lines.find((l) => l.startsWith('PR:')).includes('could not read:'))
})

// covers: T6
test('T6 readFacts through the real read path: a PR maps to its ticket, every call is a gh api read', async () => {
  const sha = '953e8b2cae6eafab1638387c75a10fb59744ffca'
  const f = fixture('pr-5187-0244')
  const routes = [
    [/issues\/5187$/, { number: 5187, title: f.pr.title, state: 'open', labels: [], pull_request: {} }],
    [/pulls\/5187$/, { number: 5187, title: f.pr.title, state: 'open', draft: false, merged_at: null, body: 'Closes #5175\n', head: { ref: 'work-5175', sha } }],
    [/issues\/5175$/, { number: 5175, title: f.issue.title, state: 'open', labels: f.issue.labels.map((name) => ({ name })), body: 'Blocked-by: #4638\n' }],
    [/issues\/4638$/, { state: 'closed', stateReason: 'completed' }],
    [/issues\/5175\/comments/, [[]]],
    [/issues\/5187\/comments/, [f.comments]],
    [/pulls\/5187\/commits/, [f.commits]],
    [/check-runs/, { check_runs: f.checkRuns }],
    [/actions\/runs\?head_sha=/, { workflow_runs: f.workflowRuns }],
  ]
  const calls = []
  const gh = (args) => {
    calls.push(args)
    const path = args.find((a) => a.startsWith('repos/'))
    if (/\/parent$/.test(path)) { const e = new Error('HTTP 404'); e.stderr = 'HTTP 404: Not Found'; throw e }
    const hit = routes.find(([re]) => re.test(path))
    if (!hit) throw new Error(`unexpected read ${path}`)
    return JSON.stringify(hit[1])
  }
  const facts = await readFacts(gh, 'FriendlyInternet/nuxt-crouton', 5187)
  assert.deepEqual(facts.errors, {})
  assert.equal(facts.ticket, 5175)
  for (const args of calls) {
    assert.equal(args[0], 'api')
    assert.ok(!args.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)$/.test(a)), args.join(' '))
  }
  const lines = describe(facts)
  assert.equal(lineOf(lines, 'Blockers:'), 'Blockers: #4638 closed (completed)')
  assert.equal(lineOf(lines, 'Start:'), 'Start: start (ready)')
  assert.equal(lineOf(lines, 'Owner ok:'), 'Owner ok: yes 15 Dec 02:35 UTC')
  assert.equal(lineOf(lines, 'Build review:'), 'Build review: sent back')
})

// covers: T7
test('T7 inspect.mjs is read-only: no write verbs and no GraphQL in its source', () => {
  const src = readFileSync(join(here, 'inspect.mjs'), 'utf8')
  for (const word of ['-X POST', 'POST', 'PATCH', 'DELETE', 'graphql']) {
    assert.ok(!src.includes(word), `inspect.mjs contains "${word}"`)
  }
})

// covers: T8
test('T8 readBlockers is exported from can-start.mjs and reads each Blocked-by issue', () => {
  const gh = (args) => {
    if (args[1].endsWith('/1')) return JSON.stringify({ state: 'open', stateReason: null })
    const e = new Error('HTTP 404'); e.stderr = 'HTTP 404: Not Found'; throw e
  }
  assert.deepEqual(readBlockers(gh, 'o/r', 'Blocked-by: #1, #2'), [
    { number: 1, state: 'open', stateReason: null },
    { number: 2, state: 'missing' },
  ])
})
