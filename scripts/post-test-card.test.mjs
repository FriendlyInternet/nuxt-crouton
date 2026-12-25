// findFixDeployed (#4039) — is the latest `not ok` fix of a status:failed epic live on staging?
// Fetchers are injected, so no network; the fixtures mirror the live #2804 / #3046 / #3805 shapes.
//   node --test scripts/post-test-card.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findFixDeployed, isDeployed, epicMainState, decideFirstCard } from './post-test-card.mjs'
import { normalizeSteps, renderSteps } from './lib/epic-steps.mjs'

const SHA = '56cab5998f4bd02e0969489841943ceafedfc5b2'
const fixIssue = { number: 3046, state: 'closed', title: 'Fix: test of #2804 failed — tested on velo staging', closed_at: '2026-11-12T12:18:13Z' }
const children = [
  { number: 2839, state: 'closed', title: 'Step one', closed_at: '2026-10-20T10:00:00Z' },
  fixIssue
]
const xref = (n, mergedAt) => ({ event: 'cross-referenced', source: { issue: { number: n, pull_request: { merged_at: mergedAt } } } })
const timeline3046 = [
  { event: 'closed', commit_id: null },
  xref(3805, '2026-11-12T12:18:12Z')
]
const pulls = { 3805: { number: 3805, base: { ref: 'main' }, merge_commit_sha: SHA } }

test('T5: fix PR merged to main and contained in the deployed sha → fixDeployed', async () => {
  const r = await findFixDeployed({ epicNumber: 2804, subIssues: children, timeline: async () => timeline3046, pull: async n => pulls[n], isContained: async s => s === SHA })
  assert.equal(r.fixDeployed, true)
  assert.equal(r.fixIssue, 3046)
  assert.equal(r.fixClosedAt, '2026-11-12T12:18:13Z')
  assert.equal(r.sha, SHA)
  assert.match(r.reason, /56cab59 \(#3805\) is on staging/)
})

test('T6: same PR but not in the deployed sha → not deployed', async () => {
  const r = await findFixDeployed({ epicNumber: 2804, subIssues: children, timeline: async () => timeline3046, pull: async n => pulls[n], isContained: async () => false })
  assert.equal(r.fixDeployed, false)
  assert.match(r.reason, /not in the deployed sha yet/)
})

test('T7: only an unmerged PR and an epic-branch PR → fix closed without a merge to main', async () => {
  const tl = [
    { event: 'cross-referenced', source: { issue: { number: 3800, pull_request: { merged_at: null } } } },
    xref(3801, '2026-11-12T11:00:00Z')
  ]
  const pr = { 3800: { number: 3800, base: { ref: 'main' }, merge_commit_sha: null }, 3801: { number: 3801, base: { ref: 'epic/2804-x' }, merge_commit_sha: 'abc' } }
  const seen = []
  const r = await findFixDeployed({ epicNumber: 2804, subIssues: children, timeline: async () => tl, pull: async n => (seen.push(n), pr[n]), isContained: async () => true })
  assert.equal(r.fixDeployed, false)
  assert.equal(r.reason, 'fix closed without a merge to main')
  assert.deepEqual(seen, [3801])
})

test('T8: a non-fix child that closed later is ignored; the Fix: test of #N failed one is used', async () => {
  const later = { number: 3999, state: 'closed', title: 'Something else', closed_at: '2026-11-15T00:00:00Z' }
  const asked = []
  const r = await findFixDeployed({ epicNumber: 2804, subIssues: [...children, later], timeline: async n => (asked.push(n), timeline3046), pull: async n => pulls[n], isContained: async () => true })
  assert.deepEqual(asked, [3046])
  assert.equal(r.fixIssue, 3046)
  const none = await findFixDeployed({ epicNumber: 2804, subIssues: [later], timeline: async () => [], pull: async () => null, isContained: async () => true })
  assert.equal(none.fixDeployed, false)
  assert.match(none.reason, /no "Fix: test of #2804 failed" sub-issue/)
})

// #4912: an epic with no epic PR is deployed once every ticket's work-<n> → main merge is live.
const done = n => ({ number: n, state: 'closed', state_reason: 'completed' })
const work = n => ({ number: 100 + n, state: 'closed', merged_at: 'x', head: { ref: `work-${n}` }, base: { ref: 'main' }, merge_commit_sha: `sha${n}` })
test('T12: isDeployed is true only when every ticket PR merge sha is contained', async () => {
  const main = await epicMainState({ epicNumber: 4748, subIssues: [done(4749), done(4836)], timeline: async () => [], pull: async () => null, listByHead: async n => [work(n)] })
  assert.equal(main.via, 'ticket-prs')
  assert.equal(await isDeployed(main, async () => true), true)
  assert.equal(await isDeployed(main, async s => s === 'sha4749'), false)
  assert.equal(await isDeployed({ onMain: false, prs: [], open: [] }, async () => true), false)
})

// ── Which app(s) the card names (#5507) ──
import { derivedApps, cardInputs } from './post-test-card.mjs'
import { buildCard, buildTestMail } from './test-card.mjs'

const shared = ['packages/crouton-core/**']
const apps3 = [{ app: 'kassa', watchPaths: shared }, { app: 'kdm', watchPaths: shared }, { app: 'velo', watchPaths: shared }]
const onMain = prs => ({ onMain: true, via: 'ticket-prs', prs: prs.map(n => ({ number: n })) })
const stubInfo = labels => {
  const id = labels.find(n => n.startsWith('app:'))?.slice(4) || ''
  return { app: id ? id[0].toUpperCase() + id.slice(1) : '', id, stagingUrl: id ? `https://${id}.pmcp.dev` : '', crudChecked: id !== 'kdm', reviewAccount: id ? `review+${id}-main@example.com` : '' }
}
const stubLogin = ({ id, stagingUrl }) => (id && stagingUrl ? `${stagingUrl}/auth/login?email=r&password=p` : '')

test('derivedApps: shared-package files hit every launched app that watches them', async () => {
  // covers: T8
  const r = await derivedApps({ body: 'Makes lists better.' }, onMain([1]), {
    listFiles: async () => ['packages/crouton-core/app/x.ts', 'packages/crouton-i18n/y.json'],
    apps: apps3
  })
  assert.deepEqual(r, { ids: ['kassa', 'kdm', 'velo'], failed: false })
})

test('cardInputs: several ids → every app listed; one id → single app; failed → flagged; label wins', () => {
  // covers: T9
  const several = cardInputs({ labels: ['epic'], lookup: { ids: ['kassa', 'kdm', 'velo'], failed: false }, appInfo: stubInfo, loginLink: stubLogin })
  assert.equal(several.card.app, '')
  assert.equal(several.card.apps.length, 3)
  const c = buildCard({ epicNumber: 1, title: 'T', checks: ['a'], ...several.card })
  const m = buildTestMail({ epicNumber: 1, title: 'T', checks: ['a'], ...several.mail })
  for (const a of ['Kassa', 'Kdm', 'Velo']) {
    assert.ok(c.includes(a), `card names ${a}`)
    assert.ok(m.subject.includes(a) && m.text.includes(`Open and sign in to ${a}: https://`), `mail names ${a}`)
  }
  assert.doesNotMatch(c, /Nothing to open/)
  assert.doesNotMatch(m.text, /Nothing to open/)

  const one = cardInputs({ labels: ['epic'], lookup: { ids: ['kassa'], failed: false }, appInfo: stubInfo, loginLink: stubLogin })
  assert.equal(one.card.app, 'Kassa')
  assert.deepEqual(one.card.apps, [])
  assert.equal(one.mail.loginUrl, 'https://kassa.pmcp.dev/auth/login?email=r&password=p')

  const failed = cardInputs({ labels: ['epic'], lookup: { ids: [], failed: true }, appInfo: stubInfo, loginLink: stubLogin })
  assert.equal(failed.card.lookupFailed, true)
  assert.equal(failed.mail.lookupFailed, true)

  const labelled = cardInputs({ labels: ['epic', 'app:velo'], lookup: { ids: ['kassa', 'kdm'], failed: true }, appInfo: stubInfo, loginLink: stubLogin })
  assert.equal(labelled.card.app, 'Velo')
  assert.deepEqual(labelled.card.apps, [])
  assert.equal(labelled.card.lookupFailed, false)
})

test('derivedApps: files only in .github/ and scripts/ → no app, card says "Nothing to open"', async () => {
  // covers: T2
  const r = await derivedApps({ body: '' }, onMain([1]), { listFiles: async () => ['.github/workflows/x.yml', 'scripts/y.mjs'], apps: apps3 })
  assert.deepEqual(r, { ids: [], failed: false })
  const { card } = cardInputs({ labels: ['epic'], lookup: r, appInfo: stubInfo, loginLink: stubLogin })
  assert.match(buildCard({ epicNumber: 1, title: 'T', checks: ['a'], ...card }), /Nothing to open/)
})

test('derivedApps: no PRs to read, or a failed file read → failed', async () => {
  // covers: T3
  assert.deepEqual(await derivedApps({ body: '' }, { onMain: true, prs: [] }, { listFiles: async () => [], apps: apps3 }), { ids: [], failed: true })
  assert.deepEqual(await derivedApps({ body: '' }, null, { listFiles: async () => [], apps: apps3 }), { ids: [], failed: true })
  const boom = async () => { throw new Error('GitHub 502') }
  assert.deepEqual(await derivedApps({ body: '' }, onMain([1]), { listFiles: boom, apps: apps3 }), { ids: [], failed: true })
})

test('derivedApps: reads every PR (all pages) and narrows to the app the epic names', async () => {
  // covers: T5
  const called = []
  const listFiles = async (n) => {
    called.push(n)
    return n === 1 ? Array.from({ length: 150 }, (_, i) => `docs/f${i}.md`) : ['packages/crouton-core/app/z.ts']
  }
  const r = await derivedApps({ body: 'Check it in Kassa.' }, onMain([1, 2]), { listFiles, apps: apps3 })
  assert.deepEqual(called, [1, 2])
  assert.deepEqual(r, { ids: ['kassa'], failed: false })
  const { card, mail } = cardInputs({ labels: ['epic'], lookup: r, appInfo: stubInfo, loginLink: stubLogin })
  const before = buildCard({ epicNumber: 1, title: 'T', checks: ['a'], ...stubInfo(['app:kassa']) })
  assert.equal(buildCard({ epicNumber: 1, title: 'T', checks: ['a'], ...card }), before)
  const mailBefore = buildTestMail({ epicNumber: 1, title: 'T', checks: ['a'], app: 'Kassa', loginUrl: stubLogin(stubInfo(['app:kassa'])) })
  assert.deepEqual(buildTestMail({ epicNumber: 1, title: 'T', checks: ['a'], ...mail }), mailBefore)
})

// decideFirstCard (#5714): the first card waits for every listed step, like closing does.
test('T4 decideFirstCard: 10 listed steps, 6 closed tickets → no card; 4 struck through → card', () => {
  const letters = 'abcdefghij'.split('')
  const body = `## Steps\n${letters.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n`
  const subIssues = Array.from({ length: 6 }, () => ({ state: 'closed' }))
  const held = decideFirstCard({ epic: { body }, labels: ['epic'], subIssues, comments: [], deployed: true })
  assert.equal(held.post, false)
  assert.match(held.reason, /4 of 10 step\(s\) in the epic text have no ticket yet/)
  const struck = `## Steps\n${letters.map((l, i) => (i >= 6 ? `${i + 1}. ~~${l}~~` : `${i + 1}. ${l}`)).join('\n')}\n`
  assert.equal(decideFirstCard({ epic: { body: struck }, labels: ['epic'], subIssues, comments: [], deployed: true }).post, true)
})

test('T5 decideFirstCard: rolling epic, bot step list with a step without a ticket → no card', () => {
  const steps = normalizeSteps([
    { title: 'One', goal: 'g1', proves: 'p1', ticket: 11 },
    { title: 'Two', goal: 'g2', proves: 'p2', ticket: null }
  ])
  const comments = [{ user: { type: 'Bot', login: 'nuxt-harness[bot]' }, body: renderSteps(steps) }]
  const d = decideFirstCard({ epic: { body: '' }, labels: ['epic', 'tickets:rolling'], subIssues: [{ number: 11, state: 'closed', body: '' }], comments, deployed: true })
  assert.equal(d.post, false)
  assert.match(d.reason, /1 of 2 step\(s\) not finished/)
})
