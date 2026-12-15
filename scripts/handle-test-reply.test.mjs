// The owner's reply to a test card (#2542). A wrong verdict marks an epic verified/failed wrongly.
//   node --test scripts/handle-test-reply.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideTestReply, buildFailureIssue, verifiedNote, handOffEpic, applyTestReply, skipOutcome } from './handle-test-reply.mjs'

const base = { labels: ['epic', 'status:to-test'], association: 'OWNER' }

test('ok → verified', () => {
  assert.deepEqual(decideTestReply({ ...base, body: 'ok' }), { act: true, result: 'ok', note: '' })
})
test('not ok: note → failed with the note', () => {
  const d = decideTestReply({ ...base, body: 'not ok: login button does nothing' })
  assert.equal(d.result, 'not-ok')
  assert.equal(d.note, 'login button does nothing')
})
test('ignored unless the card is awaiting a test', () => {
  assert.equal(decideTestReply({ ...base, labels: ['epic'], body: 'ok' }).act, false)
})
test('ignored from a non-collaborator', () => {
  assert.equal(decideTestReply({ ...base, association: 'NONE', body: 'ok' }).act, false)
})
// ── A failed epic (#5067): a later `ok` / `not ok` still answers it. ──
test('T1 owner ok on a failed + blocked epic → verified', () => {
  assert.deepEqual(
    decideTestReply({ labels: ['status:failed', 'status:blocked', 'epic'], body: 'ok', association: 'OWNER' }),
    { act: true, result: 'ok', note: '' }
  )
})
test('T2 owner not ok on a failed epic → another fix task with the note', () => {
  assert.deepEqual(
    decideTestReply({ labels: ['status:failed'], body: 'not ok: x', association: 'OWNER' }),
    { act: true, result: 'not-ok', note: 'x' }
  )
})
test('T3 a non-collaborator ok on a failed epic is refused by the trust check', () => {
  assert.deepEqual(
    decideTestReply({ labels: ['status:failed'], body: 'ok', association: 'NONE' }),
    { act: false, reason: 'commenter is not the owner/a collaborator' }
  )
})
function recordingGh() {
  const calls = []
  const gh = async (path, init = {}) => {
    const call = { method: init.method || 'GET', path, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (call.method === 'POST' && /\/issues$/.test(path)) return { id: 1, number: 99 }
    return {}
  }
  return { gh, calls }
}
test('T4 applyTestReply ok on a failed + blocked epic clears both, verifies and hands off', async () => {
  const { gh, calls } = recordingGh()
  const handed = []
  await applyTestReply({
    gh, repo: 'o/r', number: 5,
    labels: ['status:failed', 'status:blocked', 'status:ready-to-close'],
    decision: { act: true, result: 'ok', note: '' },
    handOff: async l => { handed.push(l) }
  })
  const dels = calls.filter(c => c.method === 'DELETE').map(c => c.path)
  assert.ok(dels.some(p => p.endsWith('status%3Afailed')))
  assert.ok(dels.some(p => p.endsWith('status%3Ablocked')))
  assert.ok(calls.some(c => c.method === 'POST' && c.path.endsWith('/labels') && JSON.stringify(c.body) === JSON.stringify({ labels: ['status:verified'] })))
  assert.ok(calls.some(c => c.method === 'POST' && c.path.endsWith('/comments') && /Marked \*\*verified\*\*/.test(c.body.body)))
  assert.equal(handed.length, 1)
  assert.ok(handed[0].includes('status:verified'))
  assert.ok(handed[0].includes('status:ready-to-close'))
  assert.ok(!handed[0].includes('status:failed'))
  assert.ok(!handed[0].includes('status:blocked'))
})
test('T4 applyTestReply ok still succeeds when a label is missing (DELETE throws)', async () => {
  const calls = []
  const gh = async (path, init = {}) => {
    calls.push({ method: init.method, path })
    if (init.method === 'DELETE') throw new Error('GitHub 404')
    return {}
  }
  let handed = 0
  await applyTestReply({ gh, repo: 'o/r', number: 5, labels: ['status:failed'], decision: { act: true, result: 'ok', note: '' }, handOff: async () => { handed++ } })
  assert.equal(handed, 1)
  assert.ok(calls.some(c => c.method === 'POST' && c.path.endsWith('/labels')))
})
test('T4 applyTestReply not ok on a failed epic makes a fix task and leaves the hold', async () => {
  const { gh, calls } = recordingGh()
  let handed = 0
  const { child } = await applyTestReply({
    gh, repo: 'o/r', number: 5, labels: ['status:failed', 'status:blocked'],
    decision: { act: true, result: 'not-ok', note: 'still broken' },
    handOff: async () => { handed++ }
  })
  assert.equal(child.number, 99)
  assert.ok(calls.some(c => c.method === 'POST' && c.path === '/repos/o/r/issues' && c.body.title.startsWith('Fix: test of #')))
  assert.ok(!calls.some(c => c.method === 'DELETE' && c.path.endsWith('status%3Ablocked')))
  assert.ok(calls.some(c => c.method === 'POST' && c.path.endsWith('/labels') && c.body.labels[0] === 'status:failed'))
  assert.equal(handed, 0)
})
test('ordinary chatter is not a verdict', () => {
  assert.equal(decideTestReply({ ...base, body: "it's ok I guess" }).act, false)
})
test('failure issue carries the note, the epic link and a dedup line', () => {
  const { title, body } = buildFailureIssue({ epicNumber: 7, note: 'x broke' })
  assert.match(title, /#7/)
  assert.match(body, /Part of #7/)
  assert.match(body, /> x broke/)
  assert.match(body, /Dedup-checked:/)
})
// ── The note after a verified `ok` (#5052): reads main like the auto-close (#4912). ──
// handOffEpic is the production path: it reads, posts the note and dispatches postmortem.yml.
const REPO = 'FriendlyInternet/nuxt-crouton'
const EPIC = 4910
const R = `/repos/${REPO}`
const bot = { login: 'nuxt-harness[bot]', type: 'Bot' }
const pmDone = { user: bot, body: `<!-- postmortem:done epic=#${EPIC} -->\nPostmortem.` }
const done = n => ({ number: n, state: 'closed', state_reason: 'completed' })
const pr = (n, head, base = 'main', merged = true) =>
  ({ number: n, head: { ref: head }, base: { ref: base }, state: 'closed', merged_at: merged ? '2026-12-08T10:00:00Z' : null })
const xref = n => ({ event: 'cross-referenced', source: { issue: { number: n, pull_request: {} } } })
const STEPS4_STRUCK = '## Steps\n1. one\n2. two\n3. ~~three (dropped)~~\n4. four\n'
const STEPS4 = '## Steps\n1. one\n2. two\n3. three\n4. four\n'

/** A fake `gh` keyed by path (the `page=` param dropped; page 2+ is empty). Unknown paths throw. */
function fakeGh(routes) {
  const posts = []
  const gh = async (path, init) => {
    if (init?.method === 'POST') { posts.push({ path, body: JSON.parse(init.body) }); return {} }
    const page = Number(path.match(/[?&]page=(\d+)/)?.[1] || 1)
    const key = path.replace(/[?&]page=\d+/, '')
    if (!(key in routes)) throw new Error(`fake gh: no route for ${key}`)
    if (page > 1) return []
    const v = routes[key]
    return typeof v === 'function' ? v() : v
  }
  return { gh, posts }
}

function epicRoutes({ subIssues, timeline = [], pulls = {}, byHead = {}, comments = [pmDone] }) {
  const routes = {
    [`${R}/issues/${EPIC}/sub_issues?per_page=100`]: subIssues,
    [`${R}/issues/${EPIC}/comments?per_page=100`]: comments,
    [`${R}/issues/${EPIC}/timeline?per_page=100`]: timeline
  }
  for (const [n, p] of Object.entries(pulls)) {
    routes[`${R}/pulls/${n}`] = p
    routes[`${R}/pulls/${n}/files?per_page=100`] = [{ filename: 'scripts/x.mjs' }]
  }
  for (const s of subIssues) {
    routes[`${R}/pulls?head=FriendlyInternet:work-${s.number}&state=closed&per_page=100`] = byHead[s.number] || []
  }
  return routes
}

const issue = body => ({ number: EPIC, state: 'open', body })
const labels = ['epic', 'status:verified']
async function runHandOff(routes, body) {
  const { gh, posts } = fakeGh(routes)
  const dispatched = []
  const warnings = []
  await handOffEpic({
    gh, repo: REPO, number: EPIC, issue: issue(body), labels,
    dispatch: async a => { dispatched.push(a) },
    log: { log: () => {}, warn: m => warnings.push(m) }
  })
  return { posts, dispatched, warnings, note: posts[0]?.body.body }
}

test('#4910 replay: tickets merged into main one by one, no epic PR → "closing now"', async () => {
  const routes = epicRoutes({
    subIssues: [done(4915), done(4916), done(4917)],
    timeline: [xref(4922)],
    pulls: { 4922: pr(4922, 'work-4915'), 4990: pr(4990, 'work-4916'), 5021: pr(5021, 'work-4917') },
    byHead: { 4915: [pr(4922, 'work-4915')], 4916: [pr(4990, 'work-4916')], 4917: [pr(5021, 'work-4917')] }
  })
  const r = await runHandOff(routes, STEPS4_STRUCK)
  assert.match(r.note, /^<!-- pipeline-note -->\nVerified — closing now\.\n/)
  assert.equal(r.posts[0].path, `${R}/issues/${EPIC}/comments`)
  assert.deepEqual(r.dispatched, [{ kind: 'dispatch', issue: EPIC, workflow: 'postmortem.yml', inputs: { epic: String(EPIC) } }])
})

test('epic PR merged → "closing now" (unchanged)', async () => {
  const routes = epicRoutes({
    subIssues: [done(4915), done(4916)],
    timeline: [xref(5000)],
    pulls: { 5000: pr(5000, `epic/${EPIC}-thing`) }
  })
  const r = await runHandOff(routes, '')
  assert.match(r.note, /Verified — closing now\./)
})

test('nothing merged → "not on main yet" (unchanged)', async () => {
  const routes = epicRoutes({ subIssues: [done(4915), done(4916)] })
  const { gh } = fakeGh(routes)
  const n = await verifiedNote({ gh, repo: REPO, number: EPIC, issue: issue(''), labels })
  assert.equal(n.body, 'Verified — closing once: not on main yet.')
})

test('tickets merged into the epic branch only, no epic PR merged → "not on main yet"', async () => {
  const head = `epic/${EPIC}-thing`
  const routes = epicRoutes({
    subIssues: [done(4915), done(4916)],
    byHead: { 4915: [pr(4922, 'work-4915', head)], 4916: [pr(4990, 'work-4916', head)] }
  })
  const r = await runHandOff(routes, '')
  assert.match(r.note, /Verified — closing once: not on main yet\./)
})

test('epic text lists 4 steps, 3 sub-issues → says a step has no ticket yet', async () => {
  const routes = epicRoutes({
    subIssues: [done(4915), done(4916), done(4917)],
    timeline: [xref(5000)],
    pulls: { 5000: pr(5000, `epic/${EPIC}-thing`) }
  })
  const r = await runHandOff(routes, STEPS4)
  assert.match(r.note, /Verified — closing once: 1 of 4 step\(s\) in the epic text have no ticket yet\./)
})

test('a read throws → no note, postmortem.yml still dispatched', async () => {
  const routes = epicRoutes({ subIssues: [done(4915)] })
  routes[`${R}/issues/${EPIC}/timeline?per_page=100`] = () => { throw new Error('GitHub 502') }
  const r = await runHandOff(routes, '')
  assert.equal(r.posts.length, 0)
  assert.equal(r.dispatched.length, 1)
  assert.equal(r.dispatched[0].workflow, 'postmortem.yml')
  assert.match(r.warnings[0], /GitHub 502/)
})

// The epic-close decision moved to decideAutoClose in epic-auto-close.mjs (#3012); its cases live in
// epic-auto-close.test.mjs.

// covers: T3 (#5109) — a skipped test-card reply tells the ok-receipt job why, in plain words.
test('T3 skipOutcome: not awaiting a test → skipped with plain words', () => {
  const d = decideTestReply({ ...base, labels: ['epic'], body: 'ok' })
  assert.equal(skipOutcome(d), "skipped:this ticket isn't waiting for a test result any more")
})
test('T3 skipOutcome: acted → null', () => {
  assert.equal(skipOutcome(decideTestReply({ ...base, body: 'ok' })), null)
})
test('T3 skipOutcome: commenter not the owner/a collaborator → null', () => {
  assert.equal(skipOutcome(decideTestReply({ ...base, association: 'NONE', body: 'ok' })), null)
})
test('T3 skipOutcome: unreadable reply → skipped with plain words; unknown reason passes through', () => {
  assert.equal(skipOutcome({ act: false, reason: 'comment is not an ok / not ok reply' }), "skipped:I couldn't read your reply as `ok` or `not ok`")
  assert.equal(skipOutcome({ act: false, reason: 'something else' }), 'skipped:something else')
})
