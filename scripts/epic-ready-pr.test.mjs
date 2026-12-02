import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runEpicReadyPr, nextStepComment } from './epic-ready-pr.mjs'

const BLOCK = (epic, branch) => `<!-- pipeline: epic=${epic} epic_branch=${branch} -->`

// Fake github-script world. `o.subIssues`, `o.merged`, `o.files[n]` (value or Error), etc.
function world(o = {}) {
  const calls = { create: [], review: [], comment: [] }
  const log = [], warns = [], failed = []
  const o2 = { subIssues: [{ number: 1, state: 'closed', title: 'a' }, { number: 2, state: 'closed', title: 'b' }], merged: [], files: {}, comments: {}, existing: [], changed: 3, refs: [], ...o }
  const fn = name => { const f = () => {}; f.n = name; return f }
  const rest = {
    pulls: { list: fn('list'), listFiles: fn('listFiles'), listReviews: fn('listReviews'),
      create: async a => { if (o2.createThrows) throw new Error('boom'); calls.create.push(a); return { data: { number: 99 } } },
      requestReviewers: async a => { if (o2.reviewThrows) throw new Error('nope'); calls.review.push(a) } },
    issues: { listComments: fn('listComments'),
      createComment: async a => { if (o2.commentThrows) throw new Error('no comment'); calls.comment.push(a); return { data: {} } },
      get: async () => ({ data: { title: 'Epic: T', body: '' } }) },
    repos: { compareCommitsWithBasehead: async () => { if (o2.compareThrows) throw new Error('cmp'); return { data: { ahead_by: 3, files: Array.from({ length: o2.changed }, (_, i) => ({ filename: `f${i}` })) } } } },
  }
  const github = {
    rest,
    paginate: async (f, a) => {
      if (typeof f === 'string') return f.includes('matching-refs') ? o2.refs : o2.subIssues
      if (f === rest.pulls.list) return a.state === 'open' ? o2.existing : o2.merged
      if (f === rest.pulls.listFiles) { const v = o2.files[a.pull_number]; if (v instanceof Error) throw v; return (v || []).map(filename => ({ filename })) }
      if (f === rest.issues.listComments) return o2.comments[a.issue_number] || []
      return []
    },
  }
  const core = { info: m => log.push(m), warning: m => warns.push(m), setFailed: m => failed.push(m) }
  const context = { repo: { owner: 'o', repo: 'r' }, eventName: o2.event || 'issues', payload: { issue: o2.issue } }
  return { github, core, context, calls, log, warns, failed }
}
const run = (w, extra) => runEpicReadyPr(w, { ownerLogin: 'pmcp', ...extra })
const child = { number: 1, body: BLOCK(7, 'epic/7-x') }

// #3846 rule: a rolling epic is finished only when every step has a closed ticket — after step 0
// merges, every sub-issue written so far is closed, but the epic→main PR must not open.
const STEP_LIST = (tickets) => ({ body: '<!-- epic-steps:v1 -->\n```json\n' + JSON.stringify(tickets.map((t, i) => ({ title: `s${i}`, goal: 'g', proves: 'p', blockedBy: i ? [i - 1] : [], ticket: t }))) + '\n```', user: { login: 'nuxt-harness[bot]', type: 'Bot' } })
const rollingEpic = (w) => { w.github.rest.issues.get = async () => ({ data: { title: 'Epic: T', body: '', labels: [{ name: 'epic' }, { name: 'tickets:rolling' }] } }) }
test('10. a rolling epic with a step still missing its ticket never opens the epic→main PR', async () => {
  const w = world({ issue: child, subIssues: [{ number: 1, state: 'closed', title: 'a' }], comments: { 7: [STEP_LIST([1, null])] } })
  rollingEpic(w)
  await run(w)
  assert.equal(w.calls.create.length, 0)
  assert.ok(w.log.some(m => /1 step\(s\) of the step list not finished/.test(m)))
})
test('10. a rolling epic whose every step has a closed ticket opens it as today', async () => {
  const w = world({ issue: child, subIssues: [{ number: 1, state: 'closed', title: 'a' }, { number: 2, state: 'closed', title: 'b' }], comments: { 7: [STEP_LIST([1, 2])] } })
  rollingEpic(w)
  await run(w)
  assert.equal(w.calls.create.length, 1)
})

// #4163: when a step becomes ready (blockers closed, no ticket yet) the epic gets one note.
const CHAIN = { body: '<!-- epic-steps:v1 -->\n```json\n' + JSON.stringify([0, 1, 2].map(i => ({ title: `s${i}`, goal: 'g', proves: 'p', blockedBy: i ? [i - 1] : [] }))) + '\n```', user: { login: 'nuxt-harness[bot]', type: 'Bot' } }
const step0Closed = [{ number: 11, state: 'closed', title: 'a', body: '<!-- pipeline: epic=7 step=0 -->' }]
// covers: T4
test('4163. a rolling epic whose next step is ready gets exactly one next-step note; a second run posts none', async () => {
  const w = world({ issue: child, subIssues: step0Closed, comments: { 7: [CHAIN] } })
  rollingEpic(w)
  await run(w)
  assert.equal(w.calls.comment.length, 1)
  assert.equal(w.calls.comment[0].issue_number, 7)
  assert.ok(w.calls.comment[0].body.includes('<!-- next-step-needed:7:1 -->'))
  assert.equal(w.calls.create.length, 0)
  const posted = { body: w.calls.comment[0].body, user: { login: 'nuxt-harness[bot]', type: 'Bot' } }
  const w2 = world({ issue: child, subIssues: step0Closed, comments: { 7: [CHAIN, posted] } })
  rollingEpic(w2)
  await run(w2)
  assert.equal(w2.calls.comment.length, 0)
})
// covers: T5
test('4163. a failing note is a warning, never a failure; a non-rolling epic gets no note', async () => {
  const w = world({ issue: child, subIssues: step0Closed, comments: { 7: [CHAIN] }, commentThrows: true })
  rollingEpic(w)
  await run(w)
  assert.ok(w.warns.some(m => /next-step note for step 1 failed/.test(m)))
  assert.deepEqual(w.failed, [])
  assert.ok(w.log.some(m => /step\(s\) of the step list not finished/.test(m)))
  const w2 = world({ issue: child, subIssues: step0Closed, comments: { 7: [CHAIN] } })
  await run(w2)
  assert.equal(w2.calls.comment.length, 0)
})
// covers: T6
test('4163. nextStepComment names the step, the ticket marker and the review command, with no mention', () => {
  const b = nextStepComment(7, { step: 1, title: 'Build X', goal: 'G' })
  assert.ok(b.startsWith('<!-- pipeline-note -->'))
  assert.ok(b.split('\n').includes("🛠 **Step 1 is next: Build X** — its ticket isn't written yet."))
  assert.ok(b.includes('epic=7 step=1'))
  assert.ok(b.includes('ticket-review.yml -f epic=7 -f subject=<ticket>'))
  assert.match(b, /<details>[\s\S]*\nG\n[\s\S]*<\/details>/)
  assert.ok(b.endsWith('<!-- next-step-needed:7:1 -->'))
  assert.ok(!b.includes('@'))
})

test('dispatch with no epic number → skip', async () => {
  const w = world({ event: 'workflow_dispatch' })
  await run(w, { dispatchBranch: 'feature/x' })
  assert.equal(w.calls.create.length, 0)
  assert.ok(w.log.some(m => m.includes('could not resolve an epic number')))
})
test('closed child with block → opens PR and requests owner review', async () => {
  const w = world({ issue: child })
  await run(w)
  assert.equal(w.calls.create.length, 1)
  assert.equal(w.calls.create[0].head, 'epic/7-x')
  assert.equal(w.calls.create[0].base, 'main')
  assert.deepEqual(w.calls.review[0].reviewers, ['pmcp'])
})
test('no branch in block → matching-refs; none found → skip', async () => {
  const w = world({ issue: { number: 1, body: '<!-- pipeline: epic=7 -->' } })
  await run(w)
  assert.ok(w.log.includes('no epic branch for #7; skip.'))
  const w2 = world({ issue: { number: 1, body: '<!-- pipeline: epic=7 -->' }, refs: [{ ref: 'refs/heads/epic/7-y' }] })
  await run(w2)
  assert.equal(w2.calls.create[0].head, 'epic/7-y')
})
test('genuine epic closing itself → skip', async () => {
  const w = world({ issue: { number: 7, body: BLOCK(7, 'epic/7-x') } })
  await run(w)
  assert.equal(w.calls.create.length, 0)
  assert.ok(w.log.some(m => m.includes('closed via /close-epic')))
})
test('solo leaf → opens with one child', async () => {
  const w = world({ issue: { number: 7, body: BLOCK(7, 'epic/7-x') }, subIssues: [] })
  await run(w)
  assert.equal(w.calls.create.length, 1)
  assert.ok(w.calls.create[0].body.includes('**Children (1):**'))
  assert.ok(w.calls.create[0].body.includes('- #7 undefined')) // quirk preserved — see #3619
})
test('existing open PR → idempotent', async () => {
  const w = world({ issue: child, existing: [{ number: 5 }] })
  await run(w)
  assert.equal(w.calls.create.length, 0)
})
test('compare throws → warning, no create', async () => {
  const w = world({ issue: child, compareThrows: true })
  await run(w)
  assert.equal(w.calls.create.length, 0)
  assert.ok(w.warns.some(m => m.startsWith('compare main...epic/7-x')))
})
test('gather throws on first sub-PR → warns, opens with no carry', async () => {
  const w = world({ issue: child, merged: [{ number: 11, merged_at: 'x', body: '' }], files: { 11: new Error('api') } })
  await run(w)
  assert.ok(w.warns.includes('sub-PR approval gather for epic/7-x: api — the shared-code check will ask'))
  const body = w.calls.create[0].body
  assert.ok(!body.includes('Packages-approved') && !body.includes('🔒'))
})
test('create throws → setFailed', async () => {
  const w = world({ issue: child, createThrows: true })
  await run(w)
  assert.ok(w.failed.some(m => m.startsWith('create epic→main PR failed')))
})
test('requestReviewers throws → warning only', async () => {
  const w = world({ issue: child, reviewThrows: true })
  await run(w)
  assert.equal(w.calls.create.length, 1)
  assert.equal(w.failed.length, 0)
  assert.ok(w.warns.some(m => m.startsWith('requestReviewers @pmcp')))
})
test('approved-then-throw withholds the approval (partial gather)', async () => {
  // #3659: a partial gather never declares
  const w = world({
    issue: child,
    merged: [{ number: 11, merged_at: 'x', body: '' }, { number: 12, merged_at: 'x', body: '' }],
    files: { 11: ['packages/x/a.ts'], 12: new Error('api') },
    comments: { 11: [{ user: { login: 'pmcp' }, body: 'ok' }] },
  })
  await run(w)
  assert.ok(w.warns.some(m => m.includes('sub-PR approval gather for epic/7-x')))
  const body = w.calls.create[0].body
  // the 🔒 section itself mentions "a `Packages-approved:` line", so match the declaration form
  assert.ok(!body.includes('Packages-approved: owner approved'))
  assert.ok(body.includes('🔒 Shared code not yet signed off'))
  assert.ok(body.includes('#12'))
  assert.ok(w.log.some(m => m.includes('incomplete=true')))
})
test('full gather with all packages PRs approved → declares', async () => {
  const w = world({
    issue: child,
    merged: [{ number: 11, merged_at: 'x', body: '' }, { number: 12, merged_at: 'x', body: '' }],
    files: { 11: ['packages/x/a.ts'], 12: ['packages/y/b.ts'] },
    comments: { 11: [{ user: { login: 'pmcp' }, body: 'ok' }], 12: [{ user: { login: 'pmcp' }, body: 'ok' }] },
  })
  await run(w)
  assert.equal(w.warns.length, 0)
  const body = w.calls.create[0].body
  assert.ok(body.includes('Packages-approved: owner approved #11, #12'))
  assert.ok(!body.includes('🔒'))
})

// Empty epic→main PRs #4063, #4034, #3628: the branch was ahead only by the bot's own
// "merge main into epic" commits (the world's ahead_by is 3), with no file differing from main.
test('a branch ahead in commits but with no changed file never opens the epic→main PR', async () => {
  const w = world({ issue: child, changed: 0 })
  await run(w)
  assert.equal(w.calls.create.length, 0)
  assert.ok(w.log.some(m => /no file differs from main/.test(m)), w.log.join('\n'))
})
test('the same epic with changed files opens it', async () => {
  const w = world({ issue: child, changed: 2 })
  await run(w)
  assert.equal(w.calls.create.length, 1)
})
