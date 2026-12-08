// An epic closes by itself only when it is on main, its test card is ok'd (or it has none) and its
// postmortem is posted (#3012). A wrong verdict either closes an epic the owner never tested, or
// leaves a finished one open forever.
//   node --test scripts/epic-auto-close.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decideAutoClose, runAutoClose, DEPLOY_PATHS } from './epic-auto-close.mjs'
import { CARD_MARKER } from './test-card.mjs'
import { epicOnMain } from './lib/epic-on-main.mjs'

const merged = [{ number: 9, state: 'closed', merged_at: 'x', head: { ref: 'epic/7-x' } }]
const bot = body => ({ body, user: { type: 'Bot', login: 'github-actions[bot]' } })
const human = body => ({ body, user: { type: 'User', login: 'someone' }, author_association: 'NONE' })
const PM = bot('<!-- postmortem:done epic=#7 -->\nretro')
const PM_SKIPPED = bot('<!-- postmortem:skipped epic=#7 -->\nno run')
const CARD = bot(`${CARD_MARKER}\nplease test`)
const kids = [{ number: 1, state: 'closed' }]
const base = { state: 'open', labels: ['epic'], subIssues: kids, prs: merged, comments: [PM], prFiles: ['scripts/x.mjs'] }
const has = (d, re) => d.waiting.some(w => re.test(w))

test('merged + no card + only scripts changed + postmortem done → close (pipeline-only epic)', () => {
  assert.equal(decideAutoClose(base).action, 'close')
})
test('merged + status:to-test + postmortem done → wait on the test card', () => {
  const d = decideAutoClose({ ...base, labels: ['epic', 'status:to-test'], comments: [PM, CARD] })
  assert.equal(d.action, 'wait')
  assert.ok(has(d, /test card waiting/))
})
test('merged + status:verified + no postmortem → wait on only the postmortem', () => {
  const d = decideAutoClose({ ...base, labels: ['epic', 'status:verified'], comments: [CARD] })
  assert.equal(d.action, 'wait')
  assert.deepEqual(d.waiting, ['postmortem not posted'])
})
test('order: card ok + postmortem before the merge → wait "not on main yet", then close once merged', () => {
  const early = { ...base, labels: ['epic', 'status:verified'], comments: [PM, CARD], prs: [] }
  const d = decideAutoClose(early)
  assert.equal(d.action, 'wait')
  assert.ok(has(d, /not on main yet/))
  assert.equal(decideAutoClose({ ...early, prs: merged }).action, 'close')
})
test('order: merged + postmortem before the card (app change) → wait "card not posted yet", close after ok', () => {
  const gap = { ...base, prFiles: ['apps/velo/x.vue'] }
  const d = decideAutoClose(gap)
  assert.equal(d.action, 'wait')
  assert.ok(has(d, /test card not posted yet/))
  assert.equal(decideAutoClose({ ...gap, labels: ['epic', 'status:verified'], comments: [PM, CARD] }).action, 'close')
})
test('status:failed (not ok) → wait', () => {
  const d = decideAutoClose({ ...base, labels: ['epic', 'status:failed'], comments: [PM, CARD] })
  assert.equal(d.action, 'wait')
  assert.ok(has(d, /not ok/))
})
test('already closed → none; no epic label → none', () => {
  assert.equal(decideAutoClose({ ...base, state: 'closed' }).action, 'none')
  assert.equal(decideAutoClose({ ...base, labels: [] }).action, 'none')
})
test('skipped postmortem, open sub-issue, open epic→main PR → wait, each named', () => {
  assert.ok(has(decideAutoClose({ ...base, comments: [PM_SKIPPED] }), /postmortem didn't run/))
  const kid = decideAutoClose({ ...base, subIssues: [{ number: 4, state: 'open' }] })
  assert.equal(kid.action, 'wait')
  assert.ok(has(kid, /#4/))
  const open = decideAutoClose({ ...base, prs: [{ number: 9, state: 'open', merged_at: null, head: { ref: 'epic/7-x' } }] })
  assert.equal(open.action, 'wait')
  assert.ok(has(open, /#9 \(epic→main PR still open\)/))
})
test('a card marker planted by a non-bot user is not a card', () => {
  const app = { ...base, prFiles: ['packages/crouton/x.ts'] }
  const d = decideAutoClose({ ...app, comments: [PM, human(`${CARD_MARKER}\nfake`)] })
  assert.ok(has(d, /test card not posted yet/))
  // …whereas a real (bot) card is one: it no longer waits for a card to be posted
  assert.ok(!has(decideAutoClose({ ...app, comments: [PM, CARD] }), /test card not posted yet/))
})
test('a bot card with neither status:to-test nor status:verified (label not added yet, or stripped on a reopen) → wait on the ok', () => {
  for (const prFiles of [['apps/velo/x.vue'], ['scripts/x.mjs']]) {
    const d = decideAutoClose({ ...base, labels: ['epic'], prFiles, comments: [PM, CARD] })
    assert.equal(d.action, 'wait')
    assert.ok(has(d, /test card waiting on your ok/))
  }
})
test('runAutoClose: a reopened epic with its card but no status:* labels → no close', async () => {
  const w = world({ labels: ['epic'] })
  await runAutoClose(w.ctx, { epic: '7', via: 'sub-issue' })
  assert.deepEqual(w.calls, [])
})
test('DEPLOY_PATHS matches on.push.paths in deploy-apps.yml (drift guard)', () => {
  const y = readFileSync(new URL('../.github/workflows/deploy-apps.yml', import.meta.url), 'utf8')
  const push = y.slice(y.indexOf('\n  push:'), y.indexOf('\n  pull_request:'))
  const paths = push.slice(push.indexOf('paths:')).split('\n').slice(1)
    .map(l => l.match(/^\s*-\s*'([^']+)'/)?.[1]).filter(Boolean)
  assert.ok(paths.length > 0)
  assert.deepEqual(DEPLOY_PATHS, paths)
})

// runAutoClose — the function the auto-close job runs — with a recording fake of the github-script octokit.
// The epic's PRs are found from its timeline (every page) + pulls.get (#4912); ticket PRs by head.
function world({ labels = ['epic', 'status:verified', 'status:ready-to-close'], comments = [PM, CARD], pulls = merged, files = ['apps/velo/x.vue'], state = 'open', reread = state, subs = kids, ticketPulls = {}, body = '' } = {}) {
  const calls = []
  let gets = 0
  const listComments = Symbol('listComments')
  const listFiles = Symbol('listFiles')
  const list = Symbol('pulls.list')
  const byNumber = Object.fromEntries(pulls.map(p => [p.number, { base: { ref: 'main' }, ...p }]))
  const timeline = pulls.map(p => ({ event: 'cross-referenced', source: { issue: { number: p.number, pull_request: {} } } }))
  const github = {
    paginate: async (route, params = {}) => {
      if (route === listComments) return comments
      if (route === listFiles) return files.map(filename => ({ filename }))
      if (route === list) return ticketPulls[params.head] || []
      if (String(route).includes('/sub_issues')) return subs
      if (String(route).includes('/timeline')) return timeline
      throw new Error(`unexpected paginate ${String(route)}`)
    },
    rest: {
      issues: {
        get: async () => ({ data: { state: gets++ ? reread : state, body, labels: labels.map(name => ({ name })) } }),
        listComments,
        update: async p => { calls.push(['update', p.state, p.state_reason]) },
        removeLabel: async p => { calls.push(['removeLabel', p.name]) },
        createComment: async p => { calls.push(['comment', p.body]) },
      },
      pulls: { list, get: async ({ pull_number }) => ({ data: byNumber[pull_number] }), listFiles },
    },
  }
  return { ctx: { github, context: { repo: { owner: 'o', repo: 'r' } }, core: { info: () => {} } }, calls }
}

test('runAutoClose: all three hold → closed as completed, every status:* stripped, one "closed by itself" comment', async () => {
  const w = world()
  await runAutoClose(w.ctx, { epic: '7', via: 'merge' })
  assert.deepEqual(w.calls.find(c => c[0] === 'update'), ['update', 'closed', 'completed'])
  assert.deepEqual(w.calls.filter(c => c[0] === 'removeLabel').map(c => c[1]), ['status:verified', 'status:ready-to-close'])
  const notes = w.calls.filter(c => c[0] === 'comment')
  assert.equal(notes.length, 1)
  assert.match(notes[0][1], /closed by itself/)
  assert.match(notes[0][1], /checked on: merge/)
})
// #3846: a second safety net — a rolling epic with steps still to build never auto-closes.
test('10. decideAutoClose: pending steps of a rolling epic → wait', () => {
  const d = decideAutoClose({ labels: ['epic', 'status:verified'], subIssues: kids, prs: merged, comments: [PM], pendingSteps: 1 })
  assert.equal(d.action, 'wait')
  assert.match(d.reason, /1 step\(s\) not finished/)
  assert.equal(decideAutoClose({ labels: ['epic', 'status:verified'], subIssues: kids, prs: merged, comments: [PM], pendingSteps: 0 }).action, 'close')
})
test('10. runAutoClose: a rolling epic whose bot step list has an unwritten step is not closed', async () => {
  const list = { body: '<!-- epic-steps:v1 -->\n```json\n' + JSON.stringify([{ title: 'a', goal: 'g', proves: 'p', blockedBy: [], ticket: 1 }, { title: 'b', goal: 'g', proves: 'p', blockedBy: [0], ticket: null }]) + '\n```', user: { type: 'Bot', login: 'nuxt-harness[bot]' } }
  const w = world({ labels: ['epic', 'tickets:rolling', 'status:verified'], comments: [PM, CARD, list] })
  await runAutoClose(w.ctx, { epic: '7', via: 'sub-issue' })
  assert.deepEqual(w.calls, [])
})
// #4912: an epic with no epic PR whose tickets' work-<n> PRs merged straight into main.
const done = n => ({ number: n, state: 'closed', state_reason: 'completed' })
const work = n => ({ number: 100 + n, state: 'closed', merged_at: 'x', head: { ref: `work-${n}` }, base: { ref: 'main' } })
test('T7: decideAutoClose with a ticket-prs main → close on scripts-only files; waits on the card with an apps/ file', () => {
  const main = epicOnMain({ epicNumber: 7, subIssues: [done(20), done(21)], ticketPrs: { 20: [work(20)], 21: [work(21)] } })
  const input = { ...base, subIssues: [done(20), done(21)], prs: [], main }
  assert.equal(decideAutoClose(input).action, 'close')
  const app = decideAutoClose({ ...input, prFiles: ['apps/velo/x.vue'] })
  assert.equal(app.action, 'wait')
  assert.deepEqual(app.waiting, ['test card not posted yet — waits for the staging deploy'])
})
test('T11: runAutoClose — no epic PR in the timeline, tickets merged work-<n> into main, scripts-only → closed (#4748 shape)', async () => {
  const w = world({ labels: ['epic'], comments: [PM], pulls: [], files: ['scripts/x.mjs'], subs: [done(4749), done(4836)],
    ticketPulls: { 'o:work-4749': [work(4749)], 'o:work-4836': [work(4836)] } })
  await runAutoClose(w.ctx, { epic: '4748', via: 'sub-issue' })
  assert.deepEqual(w.calls.find(c => c[0] === 'update'), ['update', 'closed', 'completed'])
  // …and one ticket still only on its epic branch → stays open
  const stuck = world({ labels: ['epic'], comments: [PM], pulls: [], files: ['scripts/x.mjs'], subs: [done(4749), done(4836)],
    ticketPulls: { 'o:work-4749': [work(4749)], 'o:work-4836': [{ ...work(4836), base: { ref: 'epic/4748-x' } }] } })
  await runAutoClose(stuck.ctx, { epic: '4748', via: 'sub-issue' })
  assert.deepEqual(stuck.calls, [])
})
test('runAutoClose: still waiting (card waiting) → no update, no comment', async () => {
  const w = world({ labels: ['epic', 'status:to-test'] })
  await runAutoClose(w.ctx, { epic: '7', via: 'sub-issue' })
  assert.deepEqual(w.calls, [])
})
test('runAutoClose: a racing run closed it first (re-read finds closed) → no update', async () => {
  const w = world({ reread: 'closed' })
  await runAutoClose(w.ctx, { epic: '7', via: 'dispatch' })
  assert.deepEqual(w.calls, [])
})

test('wiring: postmortem.yml has the auto-close job on the App token; the card handler never closes itself', () => {
  const y = readFileSync(new URL('../.github/workflows/postmortem.yml', import.meta.url), 'utf8')
  const job = y.slice(y.indexOf('\n  auto-close:'))
  assert.ok(job.length > 200, 'auto-close job exists')
  assert.match(job, /create-github-app-token/)
  assert.match(job, /needs: \[target, write, post\]/)
  assert.match(job, /needs\.write\.result != 'cancelled'/)
  assert.match(job, /github-token: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  assert.match(job, /runAutoClose\(/)
  const h = readFileSync(new URL('./handle-test-reply.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(h, /state: 'closed'/)
  assert.match(h, /workflow: 'postmortem\.yml'/)
})

// #4936: #4910 was closed by itself after its first of four steps — the steps were listed in the
// epic's own text, which only the bot step list of a rolling epic used to be read from.
const BODY_4910 = [
  '## Steps (in this order; each ticket is written just before it starts)',
  '1. **Preview screenshot on an epic PR stops guessing.** Ticket: #4911.',
  '2. **A check that is red on main does not count against an epic PR.**',
  '3. **A check that went red never stays stuck.**',
  '4. **`epic-merge-decision.mjs` requires every check to pass.**',
  '',
  '## Decisions log',
  '- 2026-12-07 — one epic with 4 tickets instead of one ticket.',
].join('\n')
test('#4936 T9: runAutoClose on #4910 (1 of 4 epic-text steps ticketed, on main, postmortem posted) → not closed', async () => {
  const shape = { labels: ['epic', 'status:verified'], comments: [PM], pulls: [], files: ['scripts/x.mjs'], subs: [done(4911)],
    ticketPulls: { 'o:work-4911': [work(4911)] } }
  const w = world({ ...shape, body: BODY_4910 })
  await runAutoClose(w.ctx, { epic: '4910', via: 'sub-issue' })
  assert.deepEqual(w.calls, [])
  // control: the same epic without a steps list in its text closes (what happened on 8 Dec)
  const plain = world(shape)
  await runAutoClose(plain.ctx, { epic: '4910', via: 'sub-issue' })
  assert.deepEqual(plain.calls.find(c => c[0] === 'update'), ['update', 'closed', 'completed'])
  const reason = '3 of 4 step(s) in the epic text have no ticket yet'
  const d = decideAutoClose({ ...base, labels: ['epic', 'status:verified'], pendingSteps: 3, pendingReason: reason })
  assert.equal(d.action, 'wait')
  assert.deepEqual(d.waiting, [reason])
})
