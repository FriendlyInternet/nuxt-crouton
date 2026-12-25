// Replay fixtures for the ticket reviewer (#2776). node --test scripts/lib/ticket-verdict.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseVerdicts, precheck, decide, renderComment, shouldReview, releasable } from './ticket-verdict.mjs'
import { planToActions } from '../apply-decompose-plan.mjs'

const fx = (n) => readFileSync(new URL(`../fixtures/ticket-review/${n}`, import.meta.url), 'utf8')
const set = (n) => JSON.parse(fx(n)).tickets

test('a clean ticket set is go and its first ticket is released', () => {
  const d = decide(set('clean.json'), fx('clean.verdict.md'))
  assert.equal(d.ok, true)
  assert.equal(d.verdict, 'go')
  assert.deepEqual(releasable(set('clean.json')).map((r) => r.number), [1, 2])
})

test('replay #229 as first written: no-go on item 9, citing the 2026-06 priority experiment on #227', () => {
  const d = decide(set('229.json'), fx('229.verdict.md'))
  assert.equal(d.verdict, 'no-go')
  assert.deepEqual(d.tickets[0].failed, ['9'])
  assert.match(d.tickets[0].items['9'].evidence, /2026-06 experiment on #227/)
  assert.match(renderComment(d), /Tickets sent back/)
})

test('revising (#3787): the no-go headline says the pipeline is rewriting, and asks the owner for nothing', () => {
  const d = decide(set('229.json'), fx('229.verdict.md'))
  const c = renderComment(d, { revising: 2 })
  assert.match(c, /Tickets sent back/)
  assert.match(c, /round 2 of 3/)
  assert.match(c, /\*\*Next:\*\* none/)
  assert.doesNotMatch(c, /fix the tickets/)
  assert.match(renderComment(d), /fix the tickets/) // the hold case (round 3) keeps the ask
})

test('replay #2725 as first written: "force teamId" is flagged as mechanism-without-rule even when the model says go', () => {
  assert.ok(precheck(set('2725.json')[0])['8'])
  const d = decide(set('2725.json'), fx('2725.lenient.verdict.md'))
  assert.equal(d.verdict, 'no-go')
  assert.deepEqual(d.tickets[0].failed, ['8'])
})

test('a behaviour ticket with a rule but no test fails item 8; docs tickets are exempt', () => {
  assert.match(precheck({ labels: ['type:feat'], body: 'Rule: nothing leaks across teams.' })['8'].evidence, /no test/)
  assert.deepEqual(precheck({ labels: ['type:docs'], body: 'words' }), {})
  assert.deepEqual(precheck({ labels: ['type:feat'], body: 'Rule: x.\nTest: y.' }), {})
})

test('a lenient go is rejected when its own rubric fails; a missing ticket section is an error', () => {
  const bad = fx('clean.verdict.md').replace('- 9: PASS', '- 9: FAIL').replace('go\n### Rubric', 'go\n### Rubric')
  assert.equal(decide(set('clean.json'), bad).ok, false)
  assert.equal(decide(set('clean.json'), fx('229.verdict.md')).ok, false)
})

test('a malformed verdict is rejected, never approved', () => {
  assert.equal(parseVerdicts('no marker here').ok, false)
  assert.equal(decide(set('clean.json'), '<!-- ticket-review:v1 -->\n## Ticket #1\n### Verdict\nmaybe').ok, false)
})

test('needs-owner needs a question', () => {
  const v = fx('clean.verdict.md').replace('1\n### Verdict\ngo\n### Rubric\n- 3: PASS — single call site checked\n- 4: PASS — one-line change\n- 5: PASS — no casts\n- 6: PASS — one change\n- 7: PASS — mechanical', '1\n### Verdict\nneeds-owner\n### Rubric\n- 3: PASS — a\n- 4: PASS — a\n- 5: PASS — a\n- 6: PASS — a\n- 7: FAIL — cost')
  assert.match(decide(set('clean.json'), v).errors.join(), /Question/)
})

test('scope: docs/chore-only and pocs/-only sets skip the review', () => {
  assert.equal(shouldReview([{ labels: ['type:docs'], body: 'x' }, { labels: ['type:chore'], body: 'y' }]), false)
  assert.equal(shouldReview([{ labels: ['type:feat'], body: 'edit pocs/gallery/app.vue' }]), false)
  assert.equal(shouldReview([{ labels: ['type:feat'], body: 'edit packages/x/y.ts' }]), true)
  assert.equal(shouldReview(set('clean.json')), true)
})

test('releasable skips blocked and already-dispatched tickets and uses the recorded dispatch label', () => {
  const r = releasable([
    { number: 1, labels: [], body: 'a\n<!-- pipeline: epic=9 depth=1 dispatch=delegate-pi -->' },
    { number: 2, labels: [], body: 'Blocked-by: #1' },
    { number: 3, labels: ['work-this'], body: 'b' },
  ])
  assert.deepEqual(r, [{ number: 1, label: 'delegate-pi' }])
})

test('hold: with reviewTickets no child gets a trigger label, a review is requested, dispatch is recorded', () => {
  const plan = { leaf: false, children: [{ title: 'a', body: 'x', labels: [], blockedBy: [] }, { title: 'b', body: 'y', labels: [], blockedBy: [0] }] }
  const ctx = { target: 5, epic: 5, depth: 0, epic_branch: 'epic/5-x' }
  const held = planToActions(plan, { ...ctx, reviewTickets: true })
  assert.equal(held.filter((a) => a.type === 'trigger-label').length, 0)
  assert.deepEqual(held.at(-1), { type: 'request-ticket-review', epic: 5 })
  assert.match(held.find((a) => a.type === 'create').body, /dispatch=work-this/)
  const open = planToActions(plan, ctx)
  assert.equal(open.filter((a) => a.type === 'trigger-label').length, 1)
  assert.equal(open.some((a) => a.type === 'request-ticket-review'), false)
})

test('item 10 (own test steps) alone → no-go; only item 7 makes needs-owner (#3833)', () => {
  const stated = (v) => fx('clean.verdict.md').replace('## Ticket #1\n### Verdict\ngo', `## Ticket #1\n### Verdict\n${v}`)
  const fail10 = (s) => s.replace('- 10: PASS — every step exercises only this ticket', '- 10: FAIL — step 2 needs #2828 seed data')
  const fail7 = (s) => s.replace('- 7: PASS — mechanical', '- 7: FAIL — needs a cost decision')
  const ask = (s) => s.replace('### Question\n\n## Ticket #2', '### Question\nShip it?\n\n## Ticket #2')
  // (a) only 10 FAIL, stated no-go, NO question → accepted as no-go (no malformed-file error)
  const da = decide(set('clean.json'), fail10(stated('no-go')))
  assert.equal(da.ok, true, String(da.errors))
  assert.equal(da.tickets[0].verdict, 'no-go')
  assert.equal(da.verdict, 'no-go')
  // (b) only 7 FAIL with a question → needs-owner; without a question → error
  const db = decide(set('clean.json'), ask(fail7(stated('needs-owner'))))
  assert.equal(db.ok, true, String(db.errors))
  assert.equal(db.tickets[0].verdict, 'needs-owner')
  assert.equal(db.verdict, 'needs-owner')
  assert.match(decide(set('clean.json'), fail7(stated('needs-owner'))).errors.join(), /needs-owner needs a Question/)
  // (c) 7 and 10 FAIL with a question → needs-owner (an owner question beats a wording fix)
  const dc = decide(set('clean.json'), ask(fail10(fail7(stated('needs-owner')))))
  assert.equal(dc.ok, true, String(dc.errors))
  assert.equal(dc.tickets[0].verdict, 'needs-owner')
  // (d) 10 + a hard fail (4) → no-go
  const dd = fail10(stated('no-go')).replace('- 4: PASS — one-line change', '- 4: FAIL — bigger fix exists')
  assert.equal(decide(set('clean.json'), dd).tickets[0].verdict, 'no-go')
  // (d) "10" parses as id 10, not 1
  assert.equal(parseVerdicts(fx('clean.verdict.md')).tickets[1].items['10'].pass, true)
  // (e) missing line → error
  const e = fx('clean.verdict.md').replace(/^- 10: .*\n/gm, '')
  assert.match(decide(set('clean.json'), e).errors.join(), /rubric item 10 missing a PASS\/FAIL line/)
})

// ── #3846: the step-list (`## Plan`) rubric, the plan-wrong verdict, the subject marker ──
const PLAN = (v = 'go', fail = '') => `## Plan\n### Verdict\n${v}\n### Rubric\n${['P1', 'P2', 'P3', 'P4'].map((id) => `- ${id}: ${id === fail ? 'FAIL' : 'PASS'} — checked the order`).join('\n')}\n${v === 'needs-owner' ? '### Question\nShip both?\n' : ''}`

test('14. a plan review never crashes for lack of an open ticket, and never passes without a step list section', () => {
  const body = `<!-- ticket-review:v1 -->\n${PLAN()}`
  const d = decide([], body, { subject: 'plan' })
  assert.equal(d.ok, true)
  assert.equal(d.plan.verdict, 'go')
  assert.deepEqual(d.tickets, [])
  assert.equal(d.verdict, 'go')
  // without the plan subject, a verdict with no ticket section is still an error
  assert.equal(decide([], body).ok, false)
  // a plan review with no `## Plan` section is an error
  assert.match(decide(set('clean.json'), fx('clean.verdict.md'), { subject: 'plan' }).errors.join(), /## Plan/)
})

test('the plan rubric: P1–P3 FAIL → no-go, P4 FAIL → needs-owner, a lenient go is refused', () => {
  const v = (p) => `<!-- ticket-review:v1 -->\n${p}\n${fx('clean.verdict.md').replace('<!-- ticket-review:v1 -->', '')}`
  assert.equal(decide(set('clean.json'), v(PLAN('no-go', 'P2')), { subject: 'plan' }).plan.verdict, 'no-go')
  assert.equal(decide(set('clean.json'), v(PLAN('no-go', 'P2')), { subject: 'plan' }).verdict, 'no-go')
  assert.equal(decide(set('clean.json'), v(PLAN('needs-owner', 'P4')), { subject: 'plan' }).plan.verdict, 'needs-owner')
  assert.equal(decide(set('clean.json'), v(PLAN('go', 'P1')), { subject: 'plan' }).ok, false)
  assert.match(renderComment(decide(set('clean.json'), v(PLAN('no-go', 'P3')), { subject: 'plan' }), { subject: 'plan' }), /Step list sent back/)
})

test('plan-wrong is a 4th ticket verdict and needs a Why', () => {
  const wrong = fx('clean.verdict.md').replace(/(## Ticket #1\n### Verdict\n)go/, '$1plan-wrong')
  assert.match(decide(set('clean.json'), wrong).errors.join(), /Why/)
  const d = decide(set('clean.json'), wrong.replace(/(## Ticket #1\n[\s\S]*?)(\n## Ticket #2)/, '$1\n### Why\nstep 2 needs the table step 3 adds$2'))
  assert.equal(d.ok, true)
  assert.equal(d.tickets[0].verdict, 'plan-wrong')
  assert.equal(d.verdict, 'plan-wrong')
  assert.match(renderComment(d, { subject: '1' }), /step list looks wrong/)
})

test('the subject marker is written only for a subject review; the legacy marker stays', () => {
  const d = decide(set('clean.json'), fx('clean.verdict.md'))
  assert.doesNotMatch(renderComment(d), /ticket-review-subject/)
  const one = decide([set('clean.json')[0]], fx('clean.verdict.md'))
  const c = renderComment(one, { subject: '1' })
  assert.match(c, /<!-- ticket-review-subject:1 -->/)
  assert.match(c, /<!-- ticket-review-verdict:go -->/)
})

test('T4 (#4353): a Suggested title line is carried through and never changes the verdict or the rubric', () => {
  const tickets = set('clean.json').map((t, i) => (i === 0 ? { ...t, title: 'velo: the bookings cancel route returns 404' } : t))
  const base = decide(tickets, fx('clean.verdict.md'))
  const withTitle = fx('clean.verdict.md').replace('## Ticket #1\n', '## Ticket #1\nSuggested title: Cancelling a booking works again\n')
  const d = decide(tickets, withTitle)
  assert.equal(d.ok, true, String(d.errors))
  assert.equal(d.verdict, base.verdict)
  assert.equal(d.tickets[0].verdict, 'go')
  assert.deepEqual(d.tickets[0].items, base.tickets[0].items)
  assert.equal(d.tickets[0].suggestedTitle, 'Cancelling a booking works again')
  assert.equal(d.tickets[1].suggestedTitle, '')
  assert.match(renderComment(d), /💡 Suggested title: Cancelling a booking works again/)
})

test('#5731 T3 a numbered FAIL keeps its first bracket; a missing item is still refused (rule)', () => {
  const one = fx('clean.verdict.md').split(/(?=^## Ticket #2)/m)[0]
  const t3 = one.replace('- 3: PASS — single call site checked', '- 3: FAIL — (1) `a` (2) b').replace('go\n### Rubric', 'no-go\n### Rubric')
  const v = parseVerdicts(t3)
  assert.equal(v.ok, true, v.errors.join())
  assert.match(v.tickets[1].items['3'].evidence, /^\(1\) `a`/)
  const plan = `<!-- ticket-review:v1 -->\n## Plan\n### Verdict\nno-go\n### Rubric\n- P1: FAIL (1) misses x (2) misses y\n- P2: PASS — ok\n- P3: PASS — ok\n- P4: PASS — ok\n`
  assert.match(parseVerdicts(plan, { subject: 'plan' }).plan.items.P1.evidence, /^\(1\) misses x \(2\) misses y$/)
  const no9 = t3.replace(/^- 9:.*\n/m, '')
  assert.equal(parseVerdicts(no9).ok, false)
  assert.match(parseVerdicts(no9).errors.join(), /rubric item 9 missing/)
})
