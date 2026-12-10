// epicOnMain / findEpicPrs / allPages (#4912) — is an epic's work on main, either via its
// epic/<N>- → main PR or (no epic PR) via every completed ticket's work-<n> PR merged into main?
// A wrong answer either closes an epic early or leaves a finished one open forever.
//   node --test scripts/lib/epic-on-main.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { epicOnMain, findEpicPrs, findTicketPrs, allPages } from './epic-on-main.mjs'

const epicPr = (over = {}) => ({ number: 30, state: 'closed', merged_at: '2026-12-01T00:00:00Z', head: { ref: 'epic/12-x' }, base: { ref: 'main' }, ...over })
const workPr = (n, base = 'main', over = {}) => ({ number: 100 + n, state: 'closed', merged_at: '2026-12-01T00:00:00Z', head: { ref: `work-${n}` }, base: { ref: base }, merge_commit_sha: `sha${n}`, ...over })
const done = n => ({ number: n, state: 'closed', state_reason: 'completed' })
const t20t21 = { 20: [workPr(20)], 21: [workPr(21)] }

test('T1: merged epic/12-x PR into main → onMain via epic-pr', () => {
  const r = epicOnMain({ epicNumber: 12, mainPrs: [epicPr()] })
  assert.equal(r.onMain, true)
  assert.equal(r.via, 'epic-pr')
  assert.deepEqual(r.prs.map(p => p.number), [30])
  assert.deepEqual(r.open, [])
})

test('T2: only an open epic/12-x PR → not on main, open names it', () => {
  const r = epicOnMain({ epicNumber: 12, mainPrs: [epicPr({ state: 'open', merged_at: null })], subIssues: [done(20)], ticketPrs: t20t21 })
  assert.equal(r.onMain, false)
  assert.equal(r.via, null)
  assert.deepEqual(r.open.map(p => p.number), [30])
})

test('T3: no epic PR, tickets 20 + 21 each merged work-<n> into main → onMain via ticket-prs', () => {
  const r = epicOnMain({ epicNumber: 12, subIssues: [done(20), done(21)], ticketPrs: t20t21 })
  assert.equal(r.onMain, true)
  assert.equal(r.via, 'ticket-prs')
  assert.deepEqual(r.prs.map(p => p.number), [120, 121])
})

test('T4: ticket 21 merged only into epic/12-x → not on main', () => {
  const r = epicOnMain({ epicNumber: 12, subIssues: [done(20), done(21)], ticketPrs: { 20: [workPr(20)], 21: [workPr(21, 'epic/12-x')] } })
  assert.equal(r.onMain, false)
  assert.equal(r.via, null)
})

test('T5: ticket 22 closed with no PR is neutral → onMain', () => {
  const r = epicOnMain({ epicNumber: 12, subIssues: [done(20), done(22)], ticketPrs: { 20: [workPr(20)], 22: [] } })
  assert.equal(r.onMain, true)
  assert.equal(r.via, 'ticket-prs')
})

test('T6: no epic PR and no merged ticket PR → not on main', () => {
  const r = epicOnMain({ epicNumber: 12, subIssues: [done(20), done(21)], ticketPrs: { 20: [workPr(20, 'main', { merged_at: null })] } })
  assert.equal(r.onMain, false)
  assert.equal(r.via, null)
  assert.deepEqual(epicOnMain({ epicNumber: 12 }).onMain, false)
})

test('T8: a merged PR into an epic branch that only mentions ticket 20 (head work-99) is ignored', () => {
  const mention = workPr(99, 'epic/12-x')
  const r = epicOnMain({ epicNumber: 12, subIssues: [done(20), done(21)], ticketPrs: { 20: [workPr(20), mention], 21: [workPr(21)] } })
  assert.equal(r.onMain, true)
  assert.deepEqual(r.prs.map(p => p.number), [120, 121])
})

test('T9: a closed unmerged epic/12-x PR plus tickets merged into main → onMain via ticket-prs', () => {
  const r = epicOnMain({ epicNumber: 12, mainPrs: [epicPr({ merged_at: null })], subIssues: [done(20), done(21)], ticketPrs: t20t21 })
  assert.equal(r.onMain, true)
  assert.equal(r.via, 'ticket-prs')
})

const xref = n => ({ event: 'cross-referenced', source: { issue: { number: n, pull_request: {} } } })

test('T10: findEpicPrs finds an old epic PR from the timeline; ignores work-5 and epic/120-x', async () => {
  const pulls = {
    3868: epicPr({ number: 3868, merged_at: '2025-01-01T00:00:00Z' }),
    5: workPr(5),
    7: epicPr({ number: 7, head: { ref: 'epic/120-x' } })
  }
  const asked = []
  const timeline = async () => [{ event: 'labeled' }, xref(3868), xref(5), xref(7), xref(3868)]
  const found = await findEpicPrs({ epicNumber: 12, timeline, pull: async n => (asked.push(n), pulls[n]) })
  assert.deepEqual(found.map(p => p.number), [3868])
  assert.deepEqual(asked, [3868, 5, 7], 'each PR looked up once')
  assert.equal(epicOnMain({ epicNumber: 12, mainPrs: found }).via, 'epic-pr')
})

test('T13: epic PR on timeline page 2 is found via allPages, which stops after the short page', async () => {
  const page1 = Array.from({ length: 100 }, () => ({ event: 'commented' }))
  const page2 = [xref(4816)]
  const calls = []
  const getPage = async p => (calls.push(p), p === 1 ? page1 : p === 2 ? page2 : [])
  const found = await findEpicPrs({ epicNumber: 12, timeline: () => allPages(getPage), pull: async n => epicPr({ number: n }) })
  assert.deepEqual(found.map(p => p.number), [4816])
  assert.deepEqual(calls, [1, 2])
})

test('findTicketPrs: only completed sub-issues are looked up', async () => {
  const asked = []
  const r = await findTicketPrs({ subIssues: [done(20), { number: 21, state: 'closed', state_reason: 'not_planned' }, { number: 22, state: 'open' }], listByHead: async n => (asked.push(n), [workPr(n)]) })
  assert.deepEqual(asked, [20])
  assert.deepEqual(Object.keys(r), ['20'])
})
