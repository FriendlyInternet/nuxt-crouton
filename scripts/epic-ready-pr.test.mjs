import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runEpicReadyPr, nextStepComment, resolveEpicAndBranch } from './epic-ready-pr.mjs'
import { chooseEpicBase } from './epic-base.mjs'

const BLOCK = (epic, branch) => `<!-- pipeline: epic=${epic} epic_branch=${branch} -->`

// Fake github-script world. `o.subIssues`, `o.merged`, `o.files[n]` (value or Error), etc.
function world(o = {}) {
  const calls = { create: [], review: [], comment: [], request: [] }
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
    repos: { compareCommitsWithBasehead: async () => { if (o2.compareThrows) throw new Error('cmp'); return { data: { ahead_by: 3, files: o2.cmpFiles || Array.from({ length: o2.changed }, (_, i) => ({ filename: `f${i}` })) } } } },
  }
  const github = {
    rest,
    paginate: async (f, a) => {
      if (typeof f === 'string') {
        if (!f.includes('matching-refs')) return o2.subIssues
        return o2.refsByPrefix ? (o2.refsByPrefix[a.prefix] || []) : o2.refs
      }
      if (f === rest.pulls.list) return a.state === 'open' ? o2.existing : o2.merged
      if (f === rest.pulls.listFiles) { const v = o2.files[a.pull_number]; if (v instanceof Error) throw v; return (v || []).map(filename => ({ filename })) }
      if (f === rest.issues.listComments) return o2.comments[a.issue_number] || []
      return []
    },
    // #4828: github-script's raw request, used for the parent link + its matching-refs lookup.
    request: async (route) => {
      calls.request.push(route)
      const path = route.replace(/^GET \//, '')
      let m = path.match(/issues\/(\d+)\/parent$/)
      if (m) {
        const n = Number(m[1])
        if (o2.requestFail?.[n]) throw o2.requestFail[n]
        const p = o2.parents?.[n]
        if (!p) throw Object.assign(new Error('Not Found - https://docs.github.com/rest'), { status: 404 })
        return { data: p }
      }
      m = path.match(/matching-refs\/heads\/(epic\/\d+-)$/)
      if (m) return { data: o2.refsByPrefix ? (o2.refsByPrefix[m[1]] || []) : o2.refs }
      throw new Error('unexpected ' + route)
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
// #4936: a NON-rolling epic whose own text lists 4 steps, with 1 closed sub-issue, waits too.
const BODY_STEPS = '## Steps (in this order; each ticket is written just before it starts)\n1. a\n2. b\n3. c\n4. d\n\n## Decisions log\n- 2026-12-07 — x\n'
const textEpic = (w, body) => { w.github.rest.issues.get = async () => ({ data: { title: 'Epic: T', body, labels: [{ name: 'epic' }] } }) }
test('#4936 T12: a non-rolling epic whose text lists 4 steps with 1 closed sub-issue never opens the epic→main PR', async () => {
  const w = world({ issue: child, subIssues: [{ number: 1, state: 'closed', title: 'a' }] })
  textEpic(w, BODY_STEPS)
  await run(w)
  assert.equal(w.calls.create.length, 0)
  // control: the same epic without a steps heading opens it
  const c = world({ issue: child, subIssues: [{ number: 1, state: 'closed', title: 'a' }] })
  textEpic(c, '## Hypothesis\n1. x\n')
  await run(c)
  assert.equal(c.calls.create.length, 1)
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
// #5000: the epic PR body opens with the workflow files the epic branch changes against main.
test('#5000: epic changes workflow files → body starts with the "Workflow files changed" list', async () => {
  const w = world({ issue: child, cmpFiles: [{ filename: '.github/workflows/a.yml' }, { filename: 'scripts/x.mjs' }, { filename: '.github/workflows/b.yml' }] })
  await run(w)
  const body = w.calls.create[0].body
  assert.ok(body.startsWith('## ⚙️ Workflow files changed\n'), body)
  assert.ok(body.includes('- `.github/workflows/a.yml`\n- `.github/workflows/b.yml`'))
  assert.ok(!body.includes('scripts/x.mjs'))
  assert.ok(body.indexOf('Workflow files changed') < body.indexOf('Assembles epic #7'))
})
test('#5000: epic changes no workflow files → no section, body starts as before', async () => {
  const w = world({ issue: child })
  await run(w)
  const body = w.calls.create[0].body
  assert.ok(!body.includes('Workflow files changed'))
  assert.ok(body.startsWith('Assembles epic #7'), body)
})
test('#5000: the file list cannot be read in full → the section says so', async () => {
  const cmpFiles = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}` }))
  const w = world({ issue: child, cmpFiles })
  await run(w)
  const body = w.calls.create[0].body
  assert.ok(body.startsWith('## ⚙️ Workflow files changed\n'), body)
  assert.match(body, /Could not read the full list of changed files \(GitHub lists only the first 300 changed files\)/)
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

// ── #4828: a closed ticket whose pipeline line names no epic finds it through GitHub's parent link ──
const ref = (b) => [{ ref: `refs/heads/${b}` }]
const parentReqs = (w) => w.calls.request.filter(p => /\/parent$/.test(p))
const resolve = (w) => resolveEpicAndBranch(w, {})

test('E1. the 2 Dec replay: no epic in the line, open parent epic with a branch → that parent', async () => {
  const w = world({
    issue: { number: 4786, body: '<!-- pipeline: dispatch=work-this -->' },
    parents: { 4786: { number: 4638, state: 'open' } },
    refsByPrefix: { 'epic/4638-': ref('epic/4638-github-limit-wait') },
  })
  const r = await resolve(w)
  assert.equal(r.skip, undefined)
  assert.equal(r.epicNumber, 4638)
  assert.equal(r.epicBranch, 'epic/4638-github-limit-wait')
  assert.equal(r.closedIssueNumber, 4786)
  assert.ok(w.log.includes('epic from parent link: #4638 (epic/4638-github-limit-wait)'), w.log.join('\n'))
})
test('E2. the line names an epic → it wins, no parent call', async () => {
  const w = world({ issue: { number: 1, body: BLOCK(100, 'epic/100-x') }, parents: { 1: { number: 4638, state: 'open' } }, refsByPrefix: { 'epic/4638-': ref('epic/4638-y') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 100)
  assert.equal(r.epicBranch, 'epic/100-x')
  assert.equal(parentReqs(w).length, 0)
})
test('E3. solo leaf, parent lookup 404 → today\'s result, no failure logged', async () => {
  const w = world({ issue: { number: 50, body: '' } })
  const r = await resolve(w)
  assert.deepEqual(r, { skip: 'no epic branch' })
  assert.equal(parentReqs(w).length, 1)
  assert.ok(!w.log.some(m => /parent link not used|parent read failed/.test(m)), w.log.join('\n'))
  assert.equal(w.warns.length, 0)
  const w2 = world({ issue: { number: 50, body: '' }, refsByPrefix: { 'epic/50-': ref('epic/50-own') } })
  const r2 = await resolve(w2)
  assert.equal(r2.epicNumber, 50)
  assert.equal(r2.epicBranch, 'epic/50-own')
})
test('E4. closed parent with no grandparent → today\'s result for the own number', async () => {
  const w = world({ issue: { number: 50, body: '' }, parents: { 50: { number: 4638, state: 'closed' } }, refsByPrefix: { 'epic/4638-': ref('epic/4638-y'), 'epic/50-': ref('epic/50-own') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 50)
  assert.equal(r.epicBranch, 'epic/50-own')
})
test('E5. parent read fails with 500 → today\'s result, reason logged; no-status error has no "HTTP undefined"', async () => {
  const w = world({ issue: { number: 50, body: '' }, requestFail: { 50: Object.assign(new Error('Server Error'), { status: 500 }) }, refsByPrefix: { 'epic/50-': ref('epic/50-own') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 50)
  assert.equal(r.epicBranch, 'epic/50-own')
  assert.ok(w.log.some(m => /parent link not used: parent read failed: HTTP 500 Server Error/.test(m)), w.log.join('\n'))
  const w2 = world({ issue: { number: 50, body: '' }, requestFail: { 50: new Error('socket hang up') } })
  await resolve(w2)
  const line = w2.log.find(m => /parent link not used/.test(m)) || ''
  assert.match(line, /socket hang up/)
  assert.ok(!line.includes('HTTP undefined'))
})
test('E6. workflow_dispatch path is unchanged and makes no parent call', async () => {
  const w = world({ event: 'workflow_dispatch', parents: { 4786: { number: 4638, state: 'open' } } })
  const r = await resolveEpicAndBranch(w, { dispatchBranch: 'epic/4638-github-limit-wait' })
  assert.deepEqual(r, { epicNumber: 4638, epicBranch: 'epic/4638-github-limit-wait', closedIssueNumber: null, blockEpicNumber: null })
  assert.equal(w.calls.request.length, 0)
})
test('E7. legacy branch-only line → today\'s result, no parent call', async () => {
  const w = world({ issue: { number: 60, body: 'pipeline: epic_branch=epic/50-x' }, parents: { 60: { number: 4638, state: 'open' } }, refsByPrefix: { 'epic/4638-': ref('epic/4638-y') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 60)
  assert.equal(r.epicBranch, 'epic/50-x')
  assert.equal(parentReqs(w).length, 0)
})
test('E8. a closed sub-epic (label epic) → today\'s result, no parent call', async () => {
  const w = world({ issue: { number: 70, body: '', labels: [{ name: 'epic' }] }, parents: { 70: { number: 4638, state: 'open' } }, refsByPrefix: { 'epic/4638-': ref('epic/4638-y'), 'epic/70-': ref('epic/70-sub') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 70)
  assert.equal(r.epicBranch, 'epic/70-sub')
  assert.equal(parentReqs(w).length, 0)
  const w2 = world({ issue: { number: 70, body: '', labels: ['epic'] }, parents: { 70: { number: 4638, state: 'open' } } })
  await resolve(w2)
  assert.equal(parentReqs(w2).length, 0)
})
test('E9. a line with only base=main → today\'s result, no parent call', async () => {
  const w = world({ issue: { number: 80, body: '<!-- pipeline: base=main -->' }, parents: { 80: { number: 4638, state: 'open' } }, refsByPrefix: { 'epic/4638-': ref('epic/4638-y') } })
  const r = await resolve(w)
  assert.deepEqual(r, { skip: 'no epic branch' })
  assert.equal(parentReqs(w).length, 0)
})

// ── #5741: a line naming an epic but no branch (split children) still asks the parent link ──
// covers: T1
test('E10. the 24 Dec replay: split child names the grand-epic, open parent with a branch → that parent, one PR into main', async () => {
  const o = {
    issue: { number: 5667, body: '<!-- pipeline: epic=5479 -->' },
    parents: { 5667: { number: 5658, state: 'open' } },
    refsByPrefix: { 'epic/5658-': ref('epic/5658--v1-x') },
  }
  const r = await resolve(world(o))
  assert.equal(r.epicNumber, 5658)
  assert.equal(r.epicBranch, 'epic/5658--v1-x')
  const w = world(o)
  await run(w)
  assert.equal(w.calls.create.length, 1)
  assert.equal(w.calls.create[0].head, 'epic/5658--v1-x')
  assert.equal(w.calls.create[0].base, 'main')
})
// covers: T2
test('E11. parent is the line\'s own epic → same epic and branch, via the parent lookup', async () => {
  const w = world({ issue: { number: 1, body: '<!-- pipeline: epic=100 -->' }, parents: { 1: { number: 100, state: 'open' } }, refsByPrefix: { 'epic/100-': ref('epic/100-x') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 100)
  assert.equal(r.epicBranch, 'epic/100-x')
  assert.equal(parentReqs(w).length, 1)
})
// covers: T3
test('E12. open parent with no branch and no grandparent → the line\'s epic branch', async () => {
  const w = world({ issue: { number: 1, body: '<!-- pipeline: epic=100 -->' }, parents: { 1: { number: 200, state: 'open' } }, refsByPrefix: { 'epic/100-': ref('epic/100-x') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 100)
  assert.equal(r.epicBranch, 'epic/100-x')
  assert.equal(parentReqs(w).length, 2)
})
// covers: T4
test('E13. parent read fails with 500 → the line\'s epic branch, reason logged', async () => {
  const w = world({ issue: { number: 1, body: '<!-- pipeline: epic=100 -->' }, requestFail: { 1: Object.assign(new Error('Server Error'), { status: 500 }) }, refsByPrefix: { 'epic/100-': ref('epic/100-x') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 100)
  assert.equal(r.epicBranch, 'epic/100-x')
  assert.ok(w.log.some(m => /parent link not used: parent read failed: HTTP 500 Server Error/.test(m)), w.log.join('\n'))
})
// covers: T5
test('E14. closed parent with no grandparent → the line\'s epic branch', async () => {
  const w = world({ issue: { number: 1, body: '<!-- pipeline: epic=100 -->' }, parents: { 1: { number: 200, state: 'closed' } }, refsByPrefix: { 'epic/100-': ref('epic/100-x'), 'epic/200-': ref('epic/200-y') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 100)
  assert.equal(r.epicBranch, 'epic/100-x')
  assert.equal(parentReqs(w).length, 2)
})
// covers: T6
test('E15. a line naming the ticket itself, open parent with a branch → that parent, same as the worker\'s chooseEpicBase', async () => {
  const w = world({ issue: { number: 50, body: '<!-- pipeline: epic=50 -->' }, parents: { 50: { number: 300, state: 'open' } }, refsByPrefix: { 'epic/300-': ref('epic/300-p') } })
  const r = await resolve(w)
  assert.equal(r.epicNumber, 300)
  assert.equal(r.epicBranch, 'epic/300-p')
  const c = chooseEpicBase({ block: { epic: 50 }, ancestors: [{ number: 300, state: 'open', branch: 'epic/300-p' }] })
  assert.equal(c.epic, r.epicNumber)
  assert.equal(c.epic_branch, r.epicBranch)
})
