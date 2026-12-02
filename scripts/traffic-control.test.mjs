/**
 * #2786 contract — same-package tickets serialise, different packages stay parallel.
 *
 *   node --test scripts/traffic-control.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyWait, WAIT_MARKER, decideTraffic, releaseWaiting, scopeLabels, releasesOnUnlabel, waitNoteBody } from './traffic-control.mjs'

/** `{ n: pr }` → open PRs on the `o:work-<n>` branch, as `paginate(pulls.list)` returns them (#4856). */
function workPrs(map) {
  return Object.entries(map).filter(([, pr]) => pr)
    .map(([n, pr]) => ({ ...pr, head: { sha: 'x', ...pr.head, label: `o:work-${n}`, ref: `work-${n}` } }))
}

test('no other work → proceed', () => {
  const v = decideTraffic({ issue: 2, labels: ['pkg:crouton-bookings'], others: [] })
  assert.equal(v.action, 'proceed')
})

test('in-progress ticket on the same package → wait for it', () => {
  const v = decideTraffic({
    issue: 2, labels: ['pkg:crouton-bookings', 'delegate'],
    others: [{ number: 1, labels: ['pkg:crouton-bookings', 'status:in-progress', 'delegate'] }],
  })
  assert.equal(v.action, 'wait')
  assert.deepEqual(v.waitingFor, [1])
  assert.match(v.reason, /#1/)
})

test('open work PR on the same package → wait, even without in-progress', () => {
  const v = decideTraffic({
    issue: 2, labels: ['pkg:crouton-bookings'],
    others: [{ number: 1, labels: ['pkg:crouton-bookings'], openPr: true }],
  })
  assert.equal(v.action, 'wait')
})

test('different package runs in parallel', () => {
  const v = decideTraffic({
    issue: 2, labels: ['pkg:crouton-bookings'],
    others: [{ number: 1, labels: ['pkg:crouton-events', 'status:in-progress'], openPr: true }],
  })
  assert.equal(v.action, 'proceed')
})

test('same package but idle (no in-progress, no PR) does not block', () => {
  const v = decideTraffic({
    issue: 2, labels: ['pkg:crouton-bookings'],
    others: [{ number: 1, labels: ['pkg:crouton-bookings'] }],
  })
  assert.equal(v.action, 'proceed')
})

test('ticket never waits for itself; no scope label → proceed', () => {
  assert.equal(decideTraffic({
    issue: 2, labels: ['pkg:a'], others: [{ number: 2, labels: ['pkg:a', 'status:in-progress'] }],
  }).action, 'proceed')
  assert.equal(decideTraffic({
    issue: 2, labels: ['delegate'], others: [{ number: 1, labels: ['pkg:a', 'status:in-progress'] }],
  }).action, 'proceed')
})

test('accepts label objects and lists every blocker sorted', () => {
  const v = decideTraffic({
    issue: 9, labels: [{ name: 'app:velo' }],
    others: [
      { number: 5, labels: [{ name: 'app:velo' }, { name: 'status:in-progress' }, { name: 'delegate' }] },
      { number: 3, labels: [{ name: 'app:velo' }], openPr: true },
    ],
  })
  assert.deepEqual(v.waitingFor, [3, 5])
  assert.deepEqual(scopeLabels([{ name: 'poc:x' }, 'type:feat']), ['poc:x'])
})

test('epics and hand-held in-progress tickets do not block; pipeline-owned ones do', () => {
  const mine = ['pkg:b']
  const w = (others) => decideTraffic({ issue: 9, labels: mine, others }).action
  assert.equal(w([{ number: 1, labels: ['pkg:b', 'epic', 'status:in-progress', 'delegate'], openPr: true }]), 'proceed')
  assert.equal(w([{ number: 2, labels: ['pkg:b', 'status:in-progress'] }]), 'proceed')
  assert.equal(w([{ number: 3, labels: ['pkg:b', 'status:in-progress', 'work-this'] }]), 'wait')
  assert.equal(w([{ number: 4, labels: ['pkg:b'], openPr: true }]), 'wait')
})

test('releaseWaiting releases only the lowest number per scope', async () => {
  const mk = (number, l) => ({ number, labels: l.map((name) => ({ name })) })
  const waiting = [mk(8, ['status:blocked', 'pkg:b']), mk(5, ['status:blocked', 'pkg:b']), mk(7, ['status:blocked', 'pkg:c'])]
  const added = []
  const github = { paginate: async (fn, o) => (fn === 'pulls' ? [] : fn === 'list' ? (o.labels === 'status:blocked,traffic:waiting' ? waiting : []) : [{ body: '<!-- traffic-wait -->' }]),
    rest: { issues: { listForRepo: 'list', listComments: 'comments',
      removeLabel: async () => {}, addLabels: async (o) => added.push(o.issue_number) },
      pulls: { list: 'pulls' } } }
  const released = await releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' } } })
  assert.deepEqual(released, [5, 7])
})

test('a plan-mode ticket never blocks others, but once it has a PR it does (#3214)', () => {
  const w = (o) => decideTraffic({ issue: 9, labels: ['pkg:b'], others: [o] }).action
  const base = { number: 1, labels: ['pkg:b', 'status:in-progress', 'work-this'] }
  assert.equal(w({ ...base, planning: true }), 'proceed')
  assert.equal(w({ ...base, planning: false }), 'wait')
  assert.equal(w({ ...base, planning: true, openPr: true }), 'wait')
})

// ── Unblocks: (#3280) ───────────────────────────────────────────────────────────
import { parseUnblocks } from './traffic-control.mjs'

const velo = (number, extra = {}) => ({ number, labels: ['app:velo'], openPr: true, ...extra })

test('Unblocks: #3130 lets #3217 proceed past the open PR on #3130 (replay)', () => {
  const v = decideTraffic({ issue: 3217, labels: ['app:velo'], body: 'Fix.\n\nUnblocks: #3130\n', others: [velo(3130)] })
  assert.equal(v.action, 'proceed')
  assert.deepEqual(v.unblocking, [3130])
  assert.match(v.reason, /proceeding before #3130/)
})

test('same ticket without the line still waits', () => {
  const v = decideTraffic({ issue: 3217, labels: ['app:velo'], body: 'Fix.', others: [velo(3130)] })
  assert.equal(v.action, 'wait')
  assert.deepEqual(v.waitingFor, [3130])
})

test('Unblocks: names #1 only — an unrelated same-scope ticket still blocks', () => {
  const v = decideTraffic({ issue: 9, labels: ['app:velo'], body: 'Unblocks: #1', others: [velo(1), velo(2)] })
  assert.equal(v.action, 'wait')
  assert.deepEqual(v.waitingFor, [2])
  assert.deepEqual(v.unblocking, [1])
  assert.equal(decideTraffic({ issue: 9, labels: ['app:velo'], body: 'Unblocks: #77', others: [velo(2)] }).action, 'wait')
})

test('parseUnblocks: several numbers, case-insensitive, none, mid-sentence', () => {
  assert.deepEqual(parseUnblocks('unblocks: #1, #2 #3'), [1, 2, 3])
  assert.deepEqual(parseUnblocks('nothing here'), [])
  assert.deepEqual(parseUnblocks(undefined), [])
  assert.deepEqual(parseUnblocks('This one Unblocks: #5 later'), [])
})

test('releaseWaiting releases a parked ticket whose body has Unblocks:', async () => {
  const parked = { number: 20, body: 'Unblocks: #10', labels: [{ name: 'status:blocked' }, { name: 'app:velo' }] }
  const blocker = { number: 10, labels: [{ name: 'app:velo' }] }
  const added = []
  const github = {
    paginate: async (fn, o) => (fn === 'pulls' ? workPrs({ 10: { number: 99 } })
      : fn === 'list' ? (o.labels === 'status:blocked,traffic:waiting' ? [parked] : [blocker]) : [{ body: '<!-- traffic-wait -->' }]),
    rest: { issues: { listForRepo: 'list', listComments: 'comments',
      removeLabel: async () => {}, addLabels: async (o) => added.push(o.issue_number) },
      pulls: { list: 'pulls' } } }
  const released = await releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' } } })
  assert.deepEqual(released, [20])
})

// ── (#3311) release only holds traffic control still owns ───────────────────────
function releaseHarness({ comments, events, ownPr }) {
  const parked = { number: 31, labels: [{ name: 'status:blocked' }, { name: 'pkg:b' }] }
  const calls = []
  const store = { comments: comments.map((c, i) => ({ id: i + 1, ...c })) }
  const github = {
    paginate: async (fn, o) => (fn === 'pulls' ? workPrs({ 31: ownPr && { number: 1 } })
      : fn === 'list' ? (o.labels === 'status:blocked,traffic:waiting' ? [parked] : [])
      : fn === 'events' ? events : store.comments),
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
      removeLabel: async (o) => calls.push(`rm ${o.name}`), addLabels: async (o) => calls.push(`add ${o.labels}`),
      updateComment: async (o) => { store.comments.find((c) => c.id === o.comment_id).body = o.body } },
      pulls: { list: 'pulls' } } }
  return { github, calls, store, run: () => releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' } } }) }
}
const blocked = (at) => ({ event: 'labeled', label: { name: 'status:blocked' }, created_at: at })
const wait = (at) => ({ body: '<!-- traffic-wait -->', created_at: at })

test('replay #3131: old wait comment, newer blocks, open PR → not released', async () => {
  const h = releaseHarness({
    comments: [wait('2026-11-02T16:18:00Z'), { body: 'CI fix gave up', created_at: '2026-11-03T17:01:00Z' }],
    events: [blocked('2026-11-02T16:18:00Z'), blocked('2026-11-03T17:01:00Z'), blocked('2026-11-03T18:02:00Z')], ownPr: true })
  assert.deepEqual(await h.run(), [])
  assert.deepEqual(h.calls, [])
})

test('genuine park releases once and retires the marker', async () => {
  const h = releaseHarness({ comments: [wait('2026-11-02T16:18:01Z')], events: [blocked('2026-11-02T16:18:00Z')], ownPr: false })
  assert.deepEqual(await h.run(), [31])
  assert.ok(!h.store.comments[0].body.includes('<!-- traffic-wait -->'))
  assert.deepEqual(await h.run(), []) // second pass
})

test('parked ticket with an open work PR is not re-dispatched', async () => {
  const h = releaseHarness({ comments: [wait('2026-11-02T16:18:01Z')], events: [blocked('2026-11-02T16:18:00Z')], ownPr: true })
  assert.deepEqual(await h.run(), [])
  assert.deepEqual(h.calls, [])
})

test('blocked again after the wait comment, no open PR → left alone', async () => {
  const h = releaseHarness({
    comments: [wait('2026-11-02T16:18:01Z')],
    events: [blocked('2026-11-02T16:18:00Z'), blocked('2026-11-03T17:01:00Z')], ownPr: false })
  assert.deepEqual(await h.run(), [])
  assert.deepEqual(h.calls, [])
})

// ── (#3323) a label removal that 404s must not crash the release pass ───────────
function removalHarness(failFor) {
  const mk = (n, scope) => ({ number: n, labels: [{ name: 'status:blocked' }, { name: scope }] })
  const parked = [mk(41, 'pkg:a'), mk(42, 'pkg:b'), mk(43, 'pkg:a')]
  const calls = []
  const github = {
    paginate: async (fn, o) => (fn === 'pulls' ? [] : fn === 'list' ? (o.labels === 'status:blocked,traffic:waiting' ? parked : [])
      : fn === 'events' ? [] : [{ id: 1, body: '<!-- traffic-wait -->', created_at: '2026-11-02T16:18:01Z' }]),
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
      removeLabel: async (o) => {
        const status = failFor(o)
        if (status) throw Object.assign(new Error('x'), { status })
        calls.push(`rm ${o.issue_number} ${o.name}`)
      },
      addLabels: async (o) => calls.push(`add ${o.issue_number} ${o.labels}`),
      updateComment: async () => {} },
      pulls: { list: 'pulls' } } }
  return { calls, run: () => releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' } } }) }
}

test('status:blocked 404 → peer released it: skip, claim scope, release other scopes', async () => {
  const h = removalHarness((o) => (o.issue_number === 41 && o.name === 'status:blocked' ? 404 : 0))
  assert.deepEqual(await h.run(), [42])
  assert.ok(!h.calls.some((c) => c.startsWith('add 41')))
  assert.ok(!h.calls.some((c) => c.includes(' 43 '))) // same scope as 41: not released
})

test('status:blocked 500 → rejects', async () => {
  const h = removalHarness((o) => (o.name === 'status:blocked' ? 500 : 0))
  await assert.rejects(h.run())
})

test('work-this removal: 404 ignored, 500 rejects', async () => {
  const ok = removalHarness((o) => (o.name === 'work-this' ? 404 : 0))
  assert.deepEqual(await ok.run(), [41, 42])
  const bad = removalHarness((o) => (o.name === 'work-this' ? 500 : 0))
  await assert.rejects(bad.run())
})

// ── (#3386) the walk lists only tickets traffic parked ──────────────────────────
test('genuine park: both labels come off, in order, before work-this is re-added', async () => {
  const h = releaseHarness({ comments: [wait('2026-11-02T16:18:01Z')], events: [blocked('2026-11-02T16:18:00Z')], ownPr: false })
  await h.run()
  assert.deepEqual(h.calls, ['rm status:blocked', 'rm traffic:waiting', 'rm work-this', 'add work-this'])
})

test('peer already released (status:blocked 404) → traffic:waiting not touched', async () => {
  const h = removalHarness((o) => (o.issue_number === 41 && o.name === 'status:blocked' ? 404 : 0))
  await h.run()
  assert.ok(!h.calls.includes('rm 41 traffic:waiting'))
})

test('applyWait sends status:blocked and traffic:waiting in ONE addLabels call', async () => {
  const log = []
  const github = { rest: { issues: {
    addLabels: async (o) => log.push(['add', o.labels]),
    removeLabel: async (o) => log.push(['rm', o.name]),
    createComment: async (o) => log.push(['comment', o.body]) } } }
  await applyWait({ github, context: { repo: { owner: 'o', repo: 'r' } }, issueNumber: 1, verdict: { reason: 'r' } })
  assert.deepEqual(log.slice(0, 2), [['add', ['status:blocked', 'traffic:waiting']], ['rm', 'work-this']])
  assert.equal(log.length, 3)
  assert.ok(log[2][1].includes(WAIT_MARKER))
})

test('parked tickets are released; held tickets traffic did not park are never read', async () => {
  const store = new Map([
    [60, { labels: new Set(['status:blocked', 'pkg:x']), comments: [{ id: 1, body: 'plain', created_at: '2026-11-02T00:00:00Z' }] }],
    [61, { labels: new Set(['status:blocked', 'pkg:y']), comments: [{ id: 2, body: WAIT_MARKER, created_at: '2026-11-02T00:00:00Z' }] }],
    [50, { labels: new Set(['pkg:z', 'work-this']), comments: [] }],
  ])
  const reads = []
  const github = {
    paginate: async (fn, o) => {
      if (fn === 'pulls') return []
      if (fn === 'list') {
        const want = o.labels.split(',')
        return [...store].filter(([, v]) => want.every((l) => v.labels.has(l)))
          .map(([number, v]) => ({ number, labels: [...v.labels].map((name) => ({ name })) }))
      }
      reads.push(o.issue_number)
      return fn === 'events' ? [] : store.get(o.issue_number).comments
    },
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
      addLabels: async (o) => o.labels.forEach((l) => store.get(o.issue_number).labels.add(l)),
      removeLabel: async (o) => { if (!store.get(o.issue_number).labels.delete(o.name)) throw Object.assign(new Error('x'), { status: 404 }) },
      createComment: async (o) => store.get(o.issue_number).comments.push({ id: 9, body: o.body, created_at: '2026-11-03T00:00:00Z' }),
      updateComment: async (o) => { const c = store.get(50).comments.find((x) => x.id === o.comment_id); if (c) c.body = o.body } },
      pulls: { list: 'pulls' } },
  }
  const context = { repo: { owner: 'o', repo: 'r' } }
  await applyWait({ github, context, issueNumber: 50, verdict: { reason: 'r' } })
  reads.length = 0
  assert.deepEqual(await releaseWaiting({ github, context }), [50])
  const l = store.get(50).labels
  assert.ok(!l.has('status:blocked') && !l.has('traffic:waiting') && l.has('work-this'))
  assert.ok(!reads.includes(60) && !reads.includes(61))
  assert.deepEqual(await releaseWaiting({ github, context }), [])
})

test('held PRs do not block; Blocked-by still waits (#3583)', () => {
  const w = (o, body) => decideTraffic({ issue: 9, labels: ['pkg:b'], body,
    others: [{ number: 1, ...o, labels: ['pkg:b', ...(o.labels || [])] }] })
  assert.equal(w({ openPr: true }).action, 'wait')
  assert.equal(w({ openPr: true, held: true }).action, 'proceed')
  assert.equal(w({ openPr: true, held: true, labels: ['status:blocked'] }).action, 'proceed')
  assert.equal(w({ planning: true }).action, 'proceed')
  assert.equal(w({ openPr: true, labels: ['epic'] }).action, 'proceed')
  const v = w({ openPr: true, held: true }, 'Blocked-by: #1')
  assert.equal(v.action, 'wait')
  assert.deepEqual(v.waitingFor, [1])
})

test('gatherTrafficFacts marks held from draft or status:blocked (#3583)', async () => {
  const { gatherTrafficFacts } = await import('./traffic-control.mjs')
  const items = [
    { number: 1, title: 't', labels: [{ name: 'pkg:b' }] },
    { number: 2, title: 't', labels: [{ name: 'pkg:b' }, { name: 'status:blocked' }] },
    { number: 3, title: 't', labels: [{ name: 'pkg:b' }] },
  ]
  const draft = { 1: true, 2: false, 3: false }
  const github = { paginate: async (fn) => (fn === 'pulls' ? workPrs(Object.fromEntries(Object.entries(draft).map(([n, d]) => [n, { draft: d }]))) : items),
    rest: { issues: { listForRepo: 'x' },
      pulls: { list: 'pulls' } } }
  const others = await gatherTrafficFacts({ github, context: { repo: { owner: 'o', repo: 'r' } }, issueNumber: 9, labels: ['pkg:b'] })
  assert.deepEqual(others.map((o) => o.held), [true, true, false])
})

test('releaseWaiting releases a parked ticket behind a held draft (#3583)', async () => {
  const mk = (number, l) => ({ number, labels: l.map((name) => ({ name })) })
  const waiting = [mk(5, ['status:blocked', 'pkg:b'])]
  const other = { number: 4, title: 't', labels: [{ name: 'pkg:b' }, { name: 'status:in-progress' }, { name: 'work-this' }] }
  const github = { paginate: async (fn, o) => (fn === 'pulls' ? workPrs({ 4: { draft: true } }) : fn === 'list'
      ? (o.labels === 'status:blocked,traffic:waiting' ? waiting : [other])
      : fn === 'events' ? [] : [{ body: '<!-- traffic-wait -->' }]),
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events', removeLabel: async () => {}, addLabels: async () => {} },
      pulls: { list: 'pulls' } } }
  const released = await releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' } } })
  assert.deepEqual(released, [5])
})

// ── (#4730) an approved PR reviewed `go` on its current head is held ──────────────────────────────────────────
// One fake GitHub: `issues` are open tickets, `prs[n]` the open work-<n> PR, `reviews[prNumber]`
// the reviewer bot's verdict comments on that PR. Parked tickets get the traffic-wait comment.
const reviewComment = (sha, verdict = 'go', at = '2026-12-01T02:00:00Z') => ({
  user: { type: 'Bot', login: 'nuxt-harness[bot]' }, created_at: at,
  body: `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:${verdict} -->\n✅ **Build review: go**` })
function goHarness({ issues, prs = {}, reviews = {} }) {
  const commentReads = []
  const lbl = (it) => it.labels.map((l) => l.name ?? l)
  const github = {
    paginate: async (fn, o) => {
      if (fn === 'pulls') return workPrs(prs)
      if (fn === 'list') {
        if (o.labels === 'status:blocked,traffic:waiting') {
          return issues.filter((it) => lbl(it).includes('status:blocked') && lbl(it).includes('traffic:waiting'))
        }
        return issues.filter((it) => lbl(it).includes(o.labels))
      }
      if (fn === 'events') return []
      if (fn === 'comments') {
        commentReads.push(o.issue_number)
        if (reviews[o.issue_number]) return reviews[o.issue_number]
        return [{ id: 1, body: WAIT_MARKER, created_at: '2026-12-01T01:00:00Z' }]
      }
      return []
    },
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
      removeLabel: async () => {}, addLabels: async () => {}, updateComment: async () => {} },
    pulls: { list: 'pulls' } },
  }
  return { github, commentReads, context: { repo: { owner: 'o', repo: 'r' } } }
}
const ticket = (number, labels) => ({ number, title: 't', body: '', labels: labels.map((name) => ({ name })) })
const workPr = (number, sha, { approved = true, draft = false } = {}) =>
  ({ number, draft, head: { sha }, labels: approved ? [{ name: 'build:approved' }] : [] })

// covers: T1
test('gatherTrafficFacts: approved + go on the current head is held; stale/no-go/plain are not (#4730)', async () => {
  const { gatherTrafficFacts } = await import('./traffic-control.mjs')
  const issues = [1, 2, 3, 4, 5, 6].map((n) => ticket(n, n === 6 ? ['pkg:b', 'status:blocked'] : ['pkg:b']))
  const prs = {
    1: workPr(101, 'aaa'), // approved, go on head → held
    2: workPr(102, 'bbb'), // approved, go only on an older commit → not held
    3: workPr(103, 'ccc'), // approved, but head reviewed no-go → not held
    4: workPr(104, 'ddd', { approved: false }), // plain open PR → not held, no comment read
    5: workPr(105, 'eee', { approved: false, draft: true }), // draft → held
    6: workPr(106, 'fff', { approved: false }), // ticket status:blocked → held
  }
  const reviews = { 101: [reviewComment('aaa')], 102: [reviewComment('old')], 103: [reviewComment('ccc', 'no-go')], 104: [reviewComment('ddd')] }
  const h = goHarness({ issues, prs, reviews })
  const others = await gatherTrafficFacts({ github: h.github, context: h.context, issueNumber: 9, labels: ['pkg:b'] })
  assert.deepEqual(others.map((o) => [o.number, o.held]), [[1, true], [2, false], [3, false], [4, false], [5, true], [6, true]])
  assert.ok(!h.commentReads.includes(104), 'no comment read for a PR without build:approved')
  assert.ok(!h.commentReads.includes(105) && !h.commentReads.includes(106), 'cheap held cases skip the read')
})

// covers: T2
test('an approved + go PR on the same scope does not block; Blocked-by on it still waits (#4730)', async () => {
  const { gatherTrafficFacts } = await import('./traffic-control.mjs')
  const h = goHarness({ issues: [ticket(1, ['pkg:b'])], prs: { 1: workPr(101, 'aaa') }, reviews: { 101: [reviewComment('aaa')] } })
  const others = await gatherTrafficFacts({ github: h.github, context: h.context, issueNumber: 9, labels: ['pkg:b'] })
  assert.equal(decideTraffic({ issue: 9, labels: ['pkg:b'], body: '', others }).action, 'proceed')
  const v = decideTraffic({ issue: 9, labels: ['pkg:b'], body: 'Blocked-by: #1', others })
  assert.equal(v.action, 'wait')
  assert.deepEqual(v.waitingFor, [1])
})

// covers: T3
test('replay 1 Dec 02:23: #4375 stays parked while #4643 head is unreviewed, released after a go on it (#4730)', async () => {
  const scopes = ['pkg:crouton-admin', 'pkg:crouton-auth', 'pkg:crouton-core', 'pkg:crouton-i18n', 'pkg:crouton-pages', 'pkg:crouton-sales']
  const issues = [
    ticket(4375, ['status:blocked', 'traffic:waiting', ...scopes]),
    ticket(4614, ['pkg:crouton-pages']),
    ticket(4623, ['pkg:crouton-auth']),
    ticket(4643, ['pkg:crouton-core']),
  ]
  const prs = { 4614: workPr(4635, 'aaa'), 4623: workPr(4636, 'bbb'), 4643: workPr(4650, 'b2bcf27') }
  const reviews = { 4635: [reviewComment('aaa')], 4636: [reviewComment('bbb')], 4650: [reviewComment('3133d68')] }
  const h = goHarness({ issues, prs, reviews })
  assert.deepEqual(await releaseWaiting({ github: h.github, context: h.context, env: {} }), [])
  reviews[4650].push(reviewComment('b2bcf27', 'go', '2026-12-01T02:30:00Z'))
  assert.deepEqual(await releaseWaiting({ github: h.github, context: h.context, env: {} }), [4375])
})

// covers: T4
test('build-review.yml go) case writes held=1 so release-traffic walks (#4730)', async () => {
  const { readFileSync } = await import('node:fs')
  const wf = readFileSync(new URL('../.github/workflows/build-review.yml', import.meta.url), 'utf8')
  const start = wf.indexOf('            go) ')
  const end = wf.indexOf('needs-owner)', start)
  assert.ok(start > 0 && end > start, 'go) case found before needs-owner)')
  assert.ok(wf.slice(start, end).includes('echo "held=1" >> "$GITHUB_OUTPUT"'))
  assert.match(wf, /if: \$\{\{ always\(\) && needs\.review\.outputs\.held == '1' \}\}/)
})

test('held=1 is set in its own step right after finish, and release-traffic reads that step (#3583)', async () => {
  const { readFileSync } = await import('node:fs')
  const wf = readFileSync(new URL('../.github/workflows/work-issue-pidev.yml', import.meta.url), 'utf8')
  const finish = wf.indexOf('- id: finish')
  const held = wf.indexOf('- id: held')
  const line = wf.indexOf('echo "held=1" >> "$GITHUB_OUTPUT"')
  assert.ok(finish > 0 && held > finish && line > held, 'held step must follow finish')
  assert.equal(wf.split('echo "held=1"').length - 1, 1)
  assert.match(wf, /held: \$\{\{ steps\.held\.outputs\.held \}\}/)
  assert.match(wf, /if: \$\{\{ always\(\) && \(needs\.work-pi\.outputs\.held == '1' \|\| needs\.work-pi\.outputs\.waiting == '1'\) \}\}/)
  assert.match(wf, /waiting: \$\{\{ steps\.waiting\.outputs\.waiting \}\}/)
})

// ── (#3403) the run cap + urgent ───────────────────────────────────────────────────────
import { countInFlight, parseMax } from './traffic-control.mjs'

const busy = { number: 1, labels: ['pkg:b', 'status:in-progress', 'delegate'] }

test('T1 decideTraffic run cap: under/at cap, urgent, no cap, no scope, urgent beats scope wait', () => {
  const d = (o) => decideTraffic({ issue: 9, labels: ['pkg:b'], others: [], ...o })
  assert.equal(d({ inFlight: 5, max: 6 }).action, 'proceed')
  const full = d({ inFlight: 6, max: 6 })
  assert.equal(full.action, 'wait')
  assert.equal(full.cap, true)
  assert.equal(full.reason, '6 pipeline runs already going (cap 6)')
  assert.equal(d({ inFlight: 6, max: 6, labels: ['pkg:b', 'urgent'] }).action, 'proceed')
  assert.equal(d({ inFlight: 6, max: null }).action, 'proceed')
  assert.equal(d({ inFlight: 6, max: 6, labels: ['delegate'] }).action, 'wait')
  assert.equal(d({ labels: ['pkg:b', 'urgent'], others: [busy] }).action, 'proceed')
  assert.equal(d({ others: [busy] }).action, 'wait')
})

test('T2 plan mode: only the run cap applies (#3214)', () => {
  const d = (o) => decideTraffic({ issue: 9, labels: ['pkg:b'], mode: 'plan', ...o })
  assert.equal(d({ inFlight: 6, max: 6, others: [] }).action, 'wait')
  assert.equal(d({ inFlight: 5, max: 6, others: [busy] }).action, 'proceed')
})

function capHarness({ total, runs, parked }) {
  runs = runs || Array.from({ length: total }, (_, i) => ({ id: 1000 + i, status: 'in_progress' }))
  const added = []
  const github = {
    request: async () => ({ data: { total_count: total, workflow_runs: runs } }),
    paginate: async (fn, o) => {
      if (fn === 'pulls') return []
      if (fn === 'list') return o.labels === 'status:blocked,traffic:waiting' ? parked.map((p) => p.it) : []
      if (fn === 'events') return []
      return [{ id: o.issue_number, body: WAIT_MARKER, created_at: parked.find((p) => p.it.number === o.issue_number).at }]
    },
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
      removeLabel: async () => {}, addLabels: async (o) => added.push(o.issue_number), updateComment: async () => {} },
      pulls: { list: 'pulls' } } }
  return { added, github }
}
const parkedT = (number, scope, at, extra = []) => ({ at, it: { number, title: 't', labels: ['status:blocked', 'traffic:waiting', scope, ...extra].map((name) => ({ name })) } })

test('T3 releaseWaiting under a cap releases urgent first, then the oldest wait, up to the budget', async () => {
  const { github, added } = capHarness({ total: 4, parked: [
    parkedT(10, 'pkg:a', '2026-11-20T03:00:00Z'),
    parkedT(11, 'pkg:b', '2026-11-20T01:00:00Z'),
    parkedT(12, 'pkg:c', '2026-11-20T02:00:00Z'),
    parkedT(13, 'pkg:d', '2026-11-20T09:00:00Z', ['urgent']),
  ] })
  const released = await releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' }, runId: 1 }, env: { MAX_WORKERS: '6' } })
  assert.deepEqual(released, [13, 11])
  assert.deepEqual(added, [13, 11])
})

test('T4 countInFlight leaves out its own run; error → null + one warning; full cap releases nothing', async () => {
  const context = { repo: { owner: 'o', repo: 'r' }, runId: 42 }
  const gh = (data) => ({ request: async () => ({ data }) })
  assert.equal(await countInFlight({ github: gh({ total_count: 7, workflow_runs: [{ id: 1, status: 'in_progress' }, { id: 42, status: 'in_progress' }] }), context }), 1)
  assert.equal(await countInFlight({ github: gh({ total_count: 7, workflow_runs: [{ id: 1, status: 'in_progress' }] }), context }), 1)
  const warnings = []
  const bad = { request: async () => { throw new Error('nope') } }
  assert.equal(await countInFlight({ github: bad, context, core: { warning: (m) => warnings.push(m) } }), null)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /no cap this time/)
  const { github, added } = capHarness({ total: 6, parked: [parkedT(10, 'pkg:a', '2026-11-20T03:00:00Z')] })
  assert.deepEqual(await releaseWaiting({ github, context, env: { MAX_WORKERS: '6' } }), [])
  assert.deepEqual(added, [])
})

const ctx4595 = { repo: { owner: 'o', repo: 'r' }, runId: 42 }
const gh4595 = (data) => ({ request: async () => ({ data }) })
const ip = (id) => ({ id, status: 'in_progress' })

// covers: T1
// covers: T5
test('#4595 countInFlight ignores a lagging total_count when no runs are listed; error → null + one warning', async () => {
  assert.equal(await countInFlight({ github: gh4595({ total_count: 6, workflow_runs: [] }), context: ctx4595 }), 0)
  const warnings = []
  const bad = { request: async () => { throw new Error('nope') } }
  assert.equal(await countInFlight({ github: bad, context: ctx4595, core: { warning: (m) => warnings.push(m) } }), null)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /no cap this time/)
})

// covers: T2
test('#4595 countInFlight counts every listed in_progress run even when total_count is lower', async () => {
  assert.equal(await countInFlight({ github: gh4595({ total_count: 1, workflow_runs: [ip(1), ip(2)] }), context: ctx4595 }), 2)
})

// covers: T3
test('#4595 countInFlight leaves out the listed run that is this run', async () => {
  assert.equal(await countInFlight({ github: gh4595({ total_count: 9, workflow_runs: [ip(1), ip(42)] }), context: ctx4595 }), 1)
})

// covers: T4
test('#4595 countInFlight does not count listed runs that are queued or completed', async () => {
  const runs = [{ id: 1, status: 'queued' }, { id: 2, status: 'completed' }, ip(3)]
  assert.equal(await countInFlight({ github: gh4595({ total_count: 2, workflow_runs: runs }), context: ctx4595 }), 1)
})

// covers: T6
test('#4595 countInFlight warns when a full page of 100 runs is listed', async () => {
  const runs = Array.from({ length: 100 }, (_, i) => ip(i === 0 ? 42 : 1000 + i))
  const warnings = []
  assert.equal(await countInFlight({ github: gh4595({ total_count: 150, workflow_runs: runs }), context: ctx4595, core: { warning: (m) => warnings.push(m) } }), 99)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /may be short/)
})

test('T5 parseMax; applyWait with a cap verdict posts the cap sentence and keeps WAIT_MARKER', async () => {
  assert.equal(parseMax('6'), 6)
  for (const raw of [undefined, '', 'abc', '0', '-1']) assert.equal(parseMax(raw), null, String(raw))
  const log = []
  const github = { rest: { issues: {
    addLabels: async (o) => log.push(['add', o.labels]),
    removeLabel: async (o) => log.push(['rm', o.name]),
    createComment: async (o) => log.push(['comment', o.body]) } } }
  await applyWait({ github, context: { repo: { owner: 'o', repo: 'r' } }, issueNumber: 1, verdict: { reason: 'r', cap: true } })
  assert.deepEqual(log[0], ['add', ['status:blocked', 'traffic:waiting']])
  assert.match(log[2][1], /Too many pipeline runs are going at once/)
  assert.doesNotMatch(log[2][1], /same package/)
  assert.ok(log[2][1].includes(WAIT_MARKER))
})

test('T6 work-issue-pidev traffic step runs for plans, reads MAX_WORKERS from env; plan step skips a parked run', async () => {
  const { readFileSync } = await import('node:fs')
  const wf = readFileSync(new URL('../.github/workflows/work-issue-pidev.yml', import.meta.url), 'utf8')
  const start = wf.indexOf('        id: traffic\n')
  assert.ok(start > 0, 'traffic step not found')
  const step = wf.slice(start, wf.indexOf('\n      - ', start))
  assert.match(step, /^        if: \$\{\{ inputs\.feedback == '' \}\}$/m)
  assert.doesNotMatch(step, /inputs\.mode != 'plan'/)
  assert.match(step, /^          MAX_WORKERS: \$\{\{ vars\.MAX_WORKERS \}\}$/m)
  const script = step.slice(step.indexOf('script: |'))
  assert.doesNotMatch(script, /vars\.MAX_WORKERS/)
  assert.match(script, /process\.env\.MAX_WORKERS/)
  const plan = wf.slice(wf.indexOf('      - id: plan\n'))
  assert.match(plan.split('\n')[1], /steps\.traffic\.outcome != 'failure'/)
})

// #3086: only a label whose removal can free a waiter starts a release walk.
// covers: T1
for (const name of ['status:blocked', 'traffic:waiting', 'status:in-progress', 'work-this', 'pkg:crouton-core']) {
  test(`releasesOnUnlabel: removing ${name} walks (#3086)`, () => assert.equal(releasesOnUnlabel(name), true))
}
// covers: T1
for (const name of ['type:fix', 'status:ready-to-close', 'status:verified']) {
  test(`releasesOnUnlabel: removing ${name} does not walk (#3086)`, () => assert.equal(releasesOnUnlabel(name), false))
}

// ── (#4782) the walk rewrites a stale wait note and logs why each ticket waits ─────────────
// One walk over the real releaseWaiting: parked tickets (each with one wait note), same-scope
// blockers with an open work-<n> PR, recorded updateComment/createComment, and a core that collects logs.
function walkHarness({ parked, blockers = [], updateFails, running } = {}) {
  const notes = new Map(parked.map((p) => [p.number, [{ id: p.number * 100, body: p.note ?? WAIT_MARKER, created_at: p.at || '2026-12-01T10:00:00Z' }]]))
  const issues = parked.map((p) => ({ number: p.number, title: 't', body: '',
    labels: ['status:blocked', 'traffic:waiting', ...p.scopes].map((name) => ({ name })) }))
  const blockerIssues = blockers.map((b) => ({ number: b.number, title: 't', body: '', labels: [{ name: b.scope }] }))
  const reads = [], updates = [], created = [], added = [], info = [], warning = []
  const github = {
    request: async () => ({ data: { total_count: running, workflow_runs: Array.from({ length: running || 0 }, (_, i) => ({ id: 1000 + i, status: 'in_progress' })) } }),
    paginate: async (fn, o) => {
      reads.push(fn)
      if (fn === 'pulls') return workPrs(Object.fromEntries(blockers.map((b) => [b.number, { number: 1, draft: false, head: { sha: 'x' } }])))
      if (fn === 'list') return o.labels === 'status:blocked,traffic:waiting' ? issues : blockerIssues.filter((b) => b.labels[0].name === o.labels)
      if (fn === 'events') return []
      return notes.get(o.issue_number) || []
    },
    rest: { issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
      removeLabel: async () => {}, addLabels: async (o) => added.push(o.issue_number),
      createComment: async (o) => created.push(o),
      updateComment: async (o) => {
        updates.push(o)
        if (updateFails) { const e = new Error('boom'); e.status = 500; throw e }
        for (const list of notes.values()) for (const c of list) if (c.id === o.comment_id) c.body = o.body
      } },
    pulls: { list: 'pulls' } } }
  const core = { info: (m) => info.push(m), warning: (m) => warning.push(m) }
  const run = (env = {}) => releaseWaiting({ github, context: { repo: { owner: 'o', repo: 'r' }, runId: 1 }, core, env })
  return { run, notes, reads, updates, created, added, info, warning }
}
const staleNote = `<!-- pipeline-note -->\n⏸️ **waiting for #4607, #4612 (same pkg:crouton-pages).**\n\nAnother ticket on the same package is still being built. This one starts by itself when that work lands.\n\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _traffic control (#2786)_\n\n${WAIT_MARKER}`

// covers: T1
test('(#4782) T1 a stale wait note is rewritten in place to name the live blocker; a second walk edits nothing', async () => {
  const h = walkHarness({ parked: [{ number: 4375, scopes: ['pkg:crouton-pages'], note: staleNote }],
    blockers: [{ number: 4614, scope: 'pkg:crouton-pages' }] })
  assert.deepEqual(await h.run(), [])
  assert.equal(h.updates.length, 1)
  assert.equal(h.updates[0].comment_id, 437500)
  const want = waitNoteBody({ reason: 'waiting for #4614 (same pkg:crouton-pages)' })
  assert.equal(h.updates[0].body, want)
  assert.ok(h.updates[0].body.includes(WAIT_MARKER))
  assert.doesNotMatch(h.updates[0].body, /#4607|#4612/)
  assert.equal(h.created.length, 0)
  assert.deepEqual(await h.run(), [])
  assert.equal(h.updates.length, 1, 'same facts on the second walk → no edit')
})

// covers: T2
test('(#4782) T2 a note first written for the run cap is rewritten to the same-package reason', async () => {
  const capNote = waitNoteBody({ reason: '6 pipeline runs already going (cap 6)', cap: true })
  const h = walkHarness({ parked: [{ number: 50, scopes: ['pkg:x'], note: capNote }], blockers: [{ number: 40, scope: 'pkg:x' }] })
  assert.deepEqual(await h.run(), [])
  assert.equal(h.updates.length, 1)
  const body = h.updates[0].body
  assert.match(body, /⏸️ \*\*waiting for #40 \(same pkg:x\)\.\*\*/)
  assert.doesNotMatch(body, /Too many pipeline runs/)
  assert.match(body, /Another ticket on the same package is still being built/)
  assert.ok(body.includes(WAIT_MARKER))
})

// covers: T3
test('(#4782) T3 one log line per parked ticket; budget 0 reads nothing; budget used up mid-walk is logged', async () => {
  const h = walkHarness({ parked: [
    { number: 60, scopes: ['pkg:x'], at: '2026-12-01T01:00:00Z' },
    { number: 61, scopes: ['pkg:y'], at: '2026-12-01T02:00:00Z' },
    { number: 62, scopes: ['pkg:y'], at: '2026-12-01T03:00:00Z' },
  ], blockers: [{ number: 40, scope: 'pkg:x' }] })
  assert.deepEqual(await h.run(), [61])
  assert.deepEqual(h.info, ['#60 waits for #40 (same pkg:x)', '#62: skipped, same scope released this walk'])

  const full = walkHarness({ parked: [{ number: 60, scopes: ['pkg:x'] }], running: 1 })
  assert.deepEqual(await full.run({ MAX_WORKERS: '1' }), [])
  assert.deepEqual(full.info, ['run cap: 1 of 1 running — parked tickets not checked'])
  assert.ok(!full.reads.includes('list') && !full.reads.includes('comments'), 'no queue read at budget 0')

  const mid = walkHarness({ parked: [
    { number: 70, scopes: ['pkg:a'], at: '2026-12-01T01:00:00Z' },
    { number: 71, scopes: ['pkg:b'], at: '2026-12-01T02:00:00Z' },
    { number: 72, scopes: ['pkg:c'], at: '2026-12-01T03:00:00Z' },
  ], running: 1 })
  assert.deepEqual(await mid.run({ MAX_WORKERS: '2' }), [70])
  assert.deepEqual(mid.info, ['run cap reached — 2 parked tickets not checked'])
})

// covers: T4
test('(#4782) T4 refresh-blocked: a traffic note alone is not a citation; a Blocked-by: body still is', async () => {
  const { readFileSync } = await import('node:fs')
  const wf = readFileSync(new URL('../.github/workflows/on-issue-close.yml', import.meta.url), 'utf8')
  const i = wf.indexOf('            const closedNumber = context.payload.issue.number')
  assert.ok(i > -1, 'refresh-blocked script not found')
  const body = []
  for (const l of wf.slice(i).split('\n')) { if (l === '' || l.startsWith('            ')) body.push(l.slice(12)); else break }
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  const fn = new AsyncFunction('github', 'context', 'core', body.join('\n'))
  const nudged = async ({ issueBody = '', comments }) => {
    const posted = []
    const github = {
      paginate: async (f, o) => (f === 'list' ? [{ number: 4375, body: issueBody }] : comments),
      rest: { issues: { listForRepo: 'list', listComments: 'comments', createComment: async (o) => posted.push(o.issue_number) } } }
    await fn(github, { repo: { owner: 'o', repo: 'r' }, payload: { issue: { number: 4607 } } }, { info() {} })
    return posted
  }
  assert.deepEqual(await nudged({ comments: [{ body: `⏸️ **waiting for #4607 (same pkg:x).**\n${WAIT_MARKER}` }] }), [])
  assert.deepEqual(await nudged({ comments: [{ body: '⏸️ **waiting for #4607 (same pkg:x).**\n<!-- traffic-released -->' }] }), [])
  assert.deepEqual(await nudged({ issueBody: 'Blocked-by: #4607', comments: [{ body: `waiting for #4607 ${WAIT_MARKER}` }] }), [4375])
  assert.deepEqual(await nudged({ comments: [{ body: 'still waiting on #4607' }] }), [4375])
})

// covers: T5
test('(#4782) T5 a waiting ticket gets its note edited, is not returned and claims no scope', async () => {
  const h = walkHarness({ parked: [
    { number: 80, scopes: ['pkg:x', 'pkg:y'], note: staleNote, at: '2026-12-01T01:00:00Z' },
    { number: 81, scopes: ['pkg:y'], at: '2026-12-01T02:00:00Z' },
  ], blockers: [{ number: 40, scope: 'pkg:x' }] })
  assert.deepEqual(await h.run(), [81])
  assert.deepEqual(h.updates.map((u) => u.comment_id), [8000, 8100]) // 80's note rewritten; 81's marker retired on release
  assert.match(h.updates[0].body, /waiting for #40 \(same pkg:x, pkg:y\)/)
  assert.deepEqual(h.added, [81])
})

// ── (#4856) one walk shares its lookups: one open-PR list, one read per scope label ───────────
// A fake GitHub that HOLDS STATE (labels and comments change what later reads return) and counts
// every call. `pulls.list` is a real function so the fake answers both the old per-ticket
// `pulls.list({ head })` call and the new `paginate(pulls.list)` call.
function sharedHarness({ tickets, prs = [], comments = {}, events = {}, running } = {}) {
  const store = new Map(tickets.map((t) => [t.number, { ...t, labels: new Set(t.labels) }]))
  const notes = new Map(Object.entries(comments).map(([n, list]) => [Number(n), list.map((c) => ({ ...c }))]))
  const count = { pullsPaginate: 0, pullsList: 0, listForRepo: 0, listComments: [], events: 0 }
  const writes = []
  const info = []
  const asItem = (number, t) => ({ number, title: t.title || 't', body: t.body || '', labels: [...t.labels].map((name) => ({ name })) })
  const pullsList = async (o) => {
    count.pullsList++
    return { data: prs.filter((p) => p.head?.label === o.head) }
  }
  const github = {
    request: async () => ({ data: { workflow_runs: Array.from({ length: running || 0 }, (_, i) => ({ id: 1000 + i, status: 'in_progress' })) } }),
    paginate: async (fn, o) => {
      if (fn === pullsList) { count.pullsPaginate++; return prs.slice() }
      if (fn === 'list') {
        count.listForRepo++
        const want = o.labels.split(',')
        return [...store].filter(([, t]) => want.every((l) => t.labels.has(l))).map(([n, t]) => asItem(n, t))
      }
      if (fn === 'events') { count.events++; return events[o.issue_number] || [] }
      count.listComments.push(o.issue_number)
      return (notes.get(o.issue_number) || []).map((c) => ({ ...c }))
    },
    rest: {
      issues: { listForRepo: 'list', listComments: 'comments', listEvents: 'events',
        addLabels: async (o) => { writes.push(['add', o.issue_number, o.labels]); for (const l of o.labels) store.get(o.issue_number).labels.add(l) },
        removeLabel: async (o) => {
          writes.push(['rm', o.issue_number, o.name])
          if (!store.get(o.issue_number).labels.delete(o.name)) throw Object.assign(new Error('gone'), { status: 404 })
        },
        updateComment: async (o) => {
          writes.push(['update', o.comment_id, o.body])
          for (const list of notes.values()) for (const c of list) if (c.id === o.comment_id) c.body = o.body
        } },
      pulls: { list: pullsList },
    },
  }
  const core = { info: (m) => info.push(m), warning: (m) => info.push(`warn ${m}`) }
  const context = { repo: { owner: 'o', repo: 'r' }, runId: 1 }
  const run = (env = {}) => releaseWaiting({ github, context, core, env })
  return { github, context, store, prs, notes, count, writes, info, run }
}
const sharedPr = (number, n, sha, { approved = false, draft = false, owner = 'o' } = {}) =>
  ({ number, draft, labels: approved ? [{ name: 'build:approved' }] : [], head: { label: `${owner}:work-${n}`, ref: `work-${n}`, sha } })
const waitNote = (n, at, body = WAIT_MARKER) => ({ id: n * 100, body, created_at: at })

// 4 parked tickets over 3 scope labels, 20 open tickets, 6 open PRs. Walk order (oldest wait first):
//   #101 pkg:a → released (pkg:a: a draft PR, idle tickets) ........ (a) and (c)
//   #102 pkg:a → skipped, its package was released this walk ....... (a)
//   #103 pkg:b → waits for #8 (plain PR); #7's approved+go PR is held (c) (d)
//   #104 pkg:b, pkg:c → waits for #8, #12 (stale go), #13; reuses pkg:b (b) (d)
function walkFixture() {
  const T = (number, labels) => ({ number, labels })
  const tickets = [
    T(101, ['status:blocked', 'traffic:waiting', 'pkg:a']),
    T(102, ['status:blocked', 'traffic:waiting', 'pkg:a']),
    T(103, ['status:blocked', 'traffic:waiting', 'pkg:b']),
    T(104, ['status:blocked', 'traffic:waiting', 'pkg:b', 'pkg:c']),
    T(1, ['pkg:a', 'work-this']), T(2, ['pkg:a']), T(3, ['pkg:a']), T(4, ['pkg:a']), T(5, ['pkg:a']),
    T(6, ['pkg:a', 'status:in-progress']),
    T(7, ['pkg:b', 'work-this']), T(8, ['pkg:b', 'work-this']), T(9, ['pkg:b']), T(10, ['pkg:b']), T(11, ['pkg:b']),
    T(12, ['pkg:c']), T(13, ['pkg:c']), T(14, ['pkg:z']), T(15, ['pkg:c']), T(16, ['pkg:c']),
  ]
  const prs = [
    sharedPr(201, 1, 'a1', { draft: true }),
    sharedPr(207, 7, 'a7', { approved: true }),
    sharedPr(208, 8, 'a8'),
    sharedPr(212, 12, 'a12', { approved: true }),
    sharedPr(213, 13, 'a13'),
    sharedPr(214, 14, 'a14'),
  ]
  const comments = {
    101: [waitNote(101, '2026-12-01T01:00:00Z')],
    102: [waitNote(102, '2026-12-01T02:00:00Z')],
    103: [waitNote(103, '2026-12-01T03:00:00Z', staleNote)],
    104: [waitNote(104, '2026-12-01T04:00:00Z')],
    207: [reviewComment('a7')],
    212: [reviewComment('0ld')],
  }
  return sharedHarness({ tickets, prs, comments })
}

// Recorded from the code before #4856 (one pulls.list per ticket, nothing shared) on walkFixture().
const T1_RECORDED = {
  released: [101],
  writes: [
    ['rm', 101, 'status:blocked'], ['rm', 101, 'traffic:waiting'], ['rm', 101, 'work-this'], ['add', 101, ['work-this']],
    ['update', 10100, '<!-- traffic-released -->'],
    ['update', 10300, waitNoteBody({ reason: 'waiting for #8 (same pkg:b)' })],
    ['update', 10400, waitNoteBody({ reason: 'waiting for #8, #12, #13 (same pkg:b, pkg:c)' })],
  ],
  info: ['#102: skipped, same scope released this walk', '#103 waits for #8 (same pkg:b)', '#104 waits for #8, #12, #13 (same pkg:b, pkg:c)'],
}

// covers: T1
test('(#4856) T1 a walk with shared lookups makes the same decisions and writes as before', async () => {
  const h = walkFixture()
  const released = await h.run()
  assert.deepEqual({ released, writes: h.writes, info: h.info }, T1_RECORDED)
})

// covers: T2
test('(#4856) T2 one walk: one open-PR list, one read per scope label, the approved PR read once; full cap reads no PRs', async () => {
  const h = walkFixture()
  await h.run()
  assert.equal(h.count.pullsPaginate, 1)
  assert.equal(h.count.pullsList, 0, 'no per-ticket pulls.list')
  // parked list + pkg:a (#101) + pkg:b (#103) + pkg:c (#104); #102 was skipped and read nothing
  assert.equal(h.count.listForRepo, 4)
  assert.equal(h.count.listComments.filter((n) => n === 207).length, 1, 'approved go PR comments read once')
  assert.equal(h.count.listComments.filter((n) => n === 212).length, 1)
  assert.ok(!h.count.listComments.includes(208) && !h.count.listComments.includes(201), 'no read for unapproved PRs')

  const capped = sharedHarness({ tickets: [{ number: 101, labels: ['status:blocked', 'traffic:waiting', 'pkg:a'] }], running: 2 })
  assert.deepEqual(await capped.run({ MAX_WORKERS: '2' }), [])
  assert.equal(capped.count.pullsPaginate + capped.count.pullsList, 0)
})

// covers: T3
test('(#4856) T3 a single gatherTrafficFacts call: one open-PR list for 10 tickets; no scope label reads no PRs', async () => {
  const { gatherTrafficFacts } = await import('./traffic-control.mjs')
  const tickets = Array.from({ length: 10 }, (_, i) => ({ number: i + 1, labels: ['pkg:b'] }))
  const prs = [sharedPr(301, 3, 'b3'), sharedPr(305, 5, 'b5', { draft: true })]
  const h = sharedHarness({ tickets, prs })
  const others = await gatherTrafficFacts({ github: h.github, context: h.context, issueNumber: 99, labels: ['pkg:b'] })
  assert.equal(h.count.pullsPaginate, 1)
  assert.equal(h.count.pullsList, 0)
  assert.deepEqual(others.map((o) => [o.number, o.openPr, o.held]), [
    [1, false, false], [2, false, false], [3, true, false], [4, false, false], [5, true, true],
    [6, false, false], [7, false, false], [8, false, false], [9, false, false], [10, false, false]])

  const none = sharedHarness({ tickets, prs })
  assert.deepEqual(await gatherTrafficFacts({ github: none.github, context: none.context, issueNumber: 99, labels: ['delegate'] }), [])
  assert.equal(none.count.pullsPaginate + none.count.pullsList, 0)
})

// covers: T4
test('(#4856) T4 prsFor ignores a fork PR on a same-named work-<n> branch; head.repo null does not throw', async () => {
  const { makeFactsLoader } = await import('./traffic-control.mjs')
  const mine = { number: 1, head: { label: 'o:work-5', ref: 'work-5', sha: 'a', repo: null } }
  const fork = { number: 2, head: { label: 'other:work-5', ref: 'work-5', sha: 'b', repo: { full_name: 'other/r' } } }
  const headless = { number: 3, head: null }
  const github = { paginate: async () => [mine, fork, headless], rest: { pulls: { list: 'pulls' } } }
  const loader = makeFactsLoader({ github, context: { repo: { owner: 'o', repo: 'r' } } })
  assert.deepEqual(await loader.prsFor(5), [mine])
  assert.deepEqual(await loader.prsFor(6), [])
})

// covers: T5
test('(#4856) T5 120 open PRs over two pages: each page read once, a PR on page 2 is found', async () => {
  const { makeFactsLoader } = await import('./traffic-control.mjs')
  const all = Array.from({ length: 120 }, (_, i) => ({ number: 1000 + i, head: { label: `o:work-${i + 1}`, ref: `work-${i + 1}`, sha: 'c' } }))
  const pageReads = []
  const github = {
    paginate: async (fn, o) => {
      assert.equal(fn, 'pulls')
      assert.equal(o.per_page, 100)
      const out = []
      for (let page = 1; ; page++) {
        pageReads.push(page)
        const items = all.slice((page - 1) * o.per_page, page * o.per_page)
        out.push(...items)
        if (items.length < o.per_page) return out
      }
    },
    rest: { pulls: { list: 'pulls' } },
  }
  const loader = makeFactsLoader({ github, context: { repo: { owner: 'o', repo: 'r' } } })
  const [a, b] = await Promise.all([loader.prsFor(110), loader.prsFor(3)])
  assert.deepEqual(a.map((p) => p.number), [1109])
  assert.deepEqual(b.map((p) => p.number), [1002])
  assert.deepEqual(await loader.prsFor(120).then((x) => x.map((p) => p.number)), [1119])
  assert.deepEqual(pageReads, [1, 2])
})

// covers: T6
test('(#4856) T6 each walk makes a new loader: a PR opened between walks is seen by the next one', async () => {
  const h = sharedHarness({
    tickets: [
      { number: 50, labels: ['status:blocked', 'traffic:waiting', 'pkg:x'] },
      { number: 51, labels: ['status:blocked', 'traffic:waiting', 'pkg:x'] },
    ],
    comments: { 50: [waitNote(50, '2026-12-01T01:00:00Z')], 51: [waitNote(51, '2026-12-01T02:00:00Z')] },
  })
  assert.deepEqual(await h.run(), [50])
  h.prs.push(sharedPr(250, 50, 'e50')) // #50 started building between walks
  assert.deepEqual(await h.run(), [])
  assert.equal(h.count.pullsPaginate, 2)
  assert.equal(h.count.pullsList, 0)
  assert.ok(h.info.includes('#51 waits for #50 (same pkg:x)'), h.info.join('\n'))
})

// covers: T6
test('(#4782) T6 updateComment fails with 500 → one warning, no throw, the next clear ticket is still released', async () => {
  const h = walkHarness({ parked: [
    { number: 90, scopes: ['pkg:x'], note: staleNote, at: '2026-12-01T01:00:00Z' },
    { number: 91, scopes: ['pkg:z'], at: '2026-12-01T02:00:00Z' },
  ], blockers: [{ number: 40, scope: 'pkg:x' }], updateFails: true })
  assert.deepEqual(await h.run(), [91])
  assert.deepEqual(h.warning, ['#90: could not update wait note (500)'])
  assert.deepEqual(h.added, [91])
})
