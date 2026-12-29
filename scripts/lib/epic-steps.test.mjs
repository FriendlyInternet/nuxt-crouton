// Rolling epics (#3846): plan reviewed once, then one ticket at a time.
//   node --test scripts/lib/epic-steps.test.mjs
// Rules under test:
//   A. a ticket's start depends only on the plan verdict, its own verdict and its own step's
//      blockers — never on a sibling's verdict;
//   B. a rolling epic counts as finished only when every step in its step list has a closed ticket,
//      never just because every sub-issue written so far is closed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeSteps, renderSteps, parseSteps, stepsPending, narrowToSubject, splitVerdict, nextAction,
  countRounds, planWrongOnRecord, stepOf, subjectMarker, PlanError, isHarnessBot, HARNESS_BOT,
  PLAN_WRONG_MARKER, PLAN_GO_MARKER, ROLLING_LABEL, stepClosed,
  ticketOutcome, stepStates, stepSummary, stepsToWrite, bodySteps, pendingDetail, bodyStepNumbers,
} from './epic-steps.mjs'
import { isHarnessBot as reExported } from '../ticket-revise.mjs'

const BOT = { login: HARNESS_BOT, type: 'Bot' }
const HUMAN = { login: 'pmcp', type: 'User' }
const bot = (body) => ({ body, user: BOT })
const human = (body) => ({ body, user: HUMAN })
const STEP = (i, over = {}) => ({ title: `Step ${i}`, goal: `goal ${i}`, proves: `proves ${i}`, blockedBy: i ? [i - 1] : [], ...over })
const steps4 = (over = {}) => normalizeSteps([0, 1, 2, 3].map((i) => STEP(i, over[i] || {})))
const listComment = (steps) => bot(renderSteps(steps))
const verdict = (subject, v = 'no-go') => bot(`<!-- ticket-review:v1 -->\n<!-- ticket-review-verdict:${v} -->\n${subjectMarker(subject)}\n…`)
const sub = (number, state, step = null) => ({ number, state, body: step === null ? 'x' : `x\n<!-- pipeline: epic=9 depth=1 step=${step} -->` })

test('isHarnessBot moved to lib and is re-exported from ticket-revise.mjs unchanged', () => {
  assert.equal(reExported, isHarnessBot)
  assert.equal(isHarnessBot(bot('x')), true)
  assert.equal(isHarnessBot(human('x')), false)
  assert.equal(isHarnessBot('bare string'), false)
})

test('the step list round-trips through its bot comment; a non-bot list is ignored', () => {
  const s = steps4({ 0: { ticket: 11 } })
  assert.deepEqual(parseSteps([listComment(s)]), s)
  assert.equal(parseSteps([human(renderSteps(s))]), null)
  assert.equal(parseSteps([]), null)
  // the newest bot list wins (edited in place, or re-posted)
  const edited = normalizeSteps([STEP(0), STEP(1)])
  assert.deepEqual(parseSteps([listComment(s), listComment(edited)]), edited)
})

test('15. normalizeSteps rejects a missing goal, a self/cyclic blockedBy and a non-integer ticket', () => {
  assert.throws(() => normalizeSteps([STEP(0, { goal: '' })]), (e) => e instanceof PlanError && /goal/.test(e.message))
  assert.throws(() => normalizeSteps([STEP(0, { blockedBy: [0] })]), /itself/)
  assert.throws(() => normalizeSteps([STEP(0, { blockedBy: [1] }), STEP(1, { blockedBy: [0] })]), /cycle/)
  assert.throws(() => normalizeSteps([STEP(0, { ticket: 'x' })]), /ticket/)
  assert.throws(() => normalizeSteps([STEP(0, { ticket: 1.5 })]), /ticket/)
  assert.throws(() => normalizeSteps([]), /non-empty/)
  assert.deepEqual(normalizeSteps([STEP(0)])[0], { step: 0, title: 'Step 0', goal: 'goal 0', proves: 'proves 0', blockedBy: [], needsSplit: false, ticket: null })
})

test('1. new epic (step list + only ticket 1) → nextAction asks for the plan review', () => {
  const s = steps4({ 0: { ticket: 11 } })
  assert.deepEqual(nextAction({ rolling: true, plan: {}, steps: s, tickets: { 11: { state: 'open', step: 0 } } }), [{ type: 'plan-review' }])
})

test('2. plan go + ticket 1 go → ticket 1 starts (and nothing is written for blocked steps)', () => {
  const s = steps4({ 0: { ticket: 11 } })
  const got = nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { 11: { state: 'open', verdict: 'go', started: false, step: 0 } } })
  assert.deepEqual(got, [{ type: 'start', n: 11, label: 'work-this' }])
  // already started → no second start
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { 11: { state: 'open', verdict: 'go', started: true, step: 0 } } }), [])
})

test('3. step 0 closed, step 1 has no ticket → write-ticket {step:1} is REPORTED (one per ready step)', () => {
  const s = normalizeSteps([STEP(0, { ticket: 11 }), STEP(1, { blockedBy: [0] }), STEP(2, { blockedBy: [0] }), STEP(3, { blockedBy: [1] })])
  const got = nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { 11: { state: 'closed', step: 0 } } })
  assert.deepEqual(got, [{ type: 'write-ticket', step: 1 }, { type: 'write-ticket', step: 2 }])
})

test('3. a hand-written next ticket is reviewed alone: narrowToSubject', () => {
  const s = normalizeSteps([STEP(0, { ticket: 11 }), STEP(1), STEP(2, { blockedBy: [] })])
  const tickets = [{ number: 11, state: 'closed' }, sub(12, 'open', 1), sub(13, 'open', 2)]
  assert.deepEqual(narrowToSubject({ subject: '12', tickets, steps: s }).map((t) => t.number), [12])
  assert.deepEqual(narrowToSubject({ subject: '', tickets, steps: s }).map((t) => t.number), [12, 13])
  // plan → the open tickets of steps with no blocker: step 0's is closed, step 2 is a root → #13
  assert.deepEqual(narrowToSubject({ subject: 'plan', tickets, steps: s }).map((t) => t.number), [13])
  // plan with every root ticket closed → nothing (the plan is then reviewed alone)
  assert.deepEqual(narrowToSubject({ subject: 'plan', tickets: [{ number: 11, state: 'closed' }], steps: s }), [])
})

test('4. ticket 2 no-go → ticket 2 held (and the step blocked by it), nothing else held', () => {
  // steps: 0 → 1 → 2 (2 waits on 1); 3 independent
  const s = normalizeSteps([STEP(0, { ticket: 1 }), STEP(1, { ticket: 2 }), STEP(2, { ticket: 4, blockedBy: [1] }), STEP(3, { ticket: 3, blockedBy: [] })])
  const d = { tickets: [{ number: 1, verdict: 'go' }, { number: 2, verdict: 'no-go' }, { number: 3, verdict: 'go' }, { number: 4, verdict: 'go' }] }
  const r = splitVerdict(d, s)
  assert.deepEqual(r.start, [1, 3])
  assert.deepEqual(r.hold, [2, 4])
  // without a step list (an existing epic opted in by label) only the no-go ticket holds
  assert.deepEqual(splitVerdict(d, null), { start: [1, 3, 4], hold: [2] })
  // a needs-owner ticket holds itself, never a go sibling
  assert.deepEqual(splitVerdict({ tickets: [{ number: 1, verdict: 'go' }, { number: 2, verdict: 'needs-owner' }] }, null), { start: [1], hold: [2] })
})

test('4. nextAction per ticket: a no-go ticket is revised, its go sibling still starts', () => {
  const got = nextAction({ rolling: true, plan: { verdict: 'go' }, steps: null, tickets: { 1: { state: 'open', verdict: 'go' }, 2: { state: 'open', verdict: 'no-go', round: 1 } } })
  assert.deepEqual(got, [{ type: 'start', n: 1, label: 'work-this' }, { type: 'revise', n: 2 }])
})

test('5. ticket finds the plan wrong → plan held for the orchestrator; edited list → plan review again', () => {
  const s = steps4({ 0: { ticket: 11 }, 1: { ticket: 12 } })
  const t = { 11: { state: 'open', verdict: 'go', started: true }, 12: { state: 'open', verdict: 'plan-wrong' } }
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: t }), [{ type: 'hold', target: 'plan', reason: 'plan-wrong' }])
  // a newer bot plan-wrong comment (e.g. from the worker) holds too
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go', wrong: true }, steps: s, tickets: { 11: t[11] } }), [{ type: 'hold', target: 'plan', reason: 'plan-wrong' }])
  // after the hold `steps:approved` is gone and the list was edited → the plan needs its review again
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: null, wrong: true }, steps: s, tickets: { 11: t[11] } }), [{ type: 'plan-review' }])
})

test('5. planWrongOnRecord: only a BOT plan-wrong comment newer than the last plan go counts', () => {
  assert.equal(planWrongOnRecord([bot(PLAN_GO_MARKER), bot(PLAN_WRONG_MARKER)]), true)
  assert.equal(planWrongOnRecord([bot(PLAN_WRONG_MARKER), bot(PLAN_GO_MARKER)]), false)
  assert.equal(planWrongOnRecord([bot(PLAN_GO_MARKER), human(PLAN_WRONG_MARKER)]), false)
})

test('6. the round cap counts per ticket and per plan; a non-bot verdict never counts', () => {
  const c = [verdict('5'), verdict('5'), verdict('5'), verdict('6'), verdict('plan'), { ...verdict('6'), user: HUMAN }]
  assert.equal(countRounds(c, '5'), 4)
  assert.equal(countRounds(c, '6'), 2)
  assert.equal(countRounds(c, 'plan'), 2)
  assert.equal(countRounds(c, '7'), 1)
  // marker for #5 does not count for #50
  assert.equal(countRounds([verdict('50')], '5'), 1)
  const t = (round) => ({ 5: { state: 'open', verdict: 'no-go', round } })
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, tickets: t(countRounds(c, '5')) }), [{ type: 'hold', target: 5, reason: 'round-cap' }])
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, tickets: t(countRounds(c, '6')) }), [{ type: 'revise', n: 5 }])
  // a plan no-go holds the plan (the step list is fixed by hand); at round 3 the reason says so
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'no-go', round: 3 }, steps: steps4() }), [{ type: 'hold', target: 'plan', reason: 'round-cap' }])
})

test('7. an epic without tickets:rolling gets nothing from nextAction (today\'s flow decides)', () => {
  assert.deepEqual(nextAction({ rolling: false, plan: {}, steps: steps4() }), [])
})

test('9. stepsPending: step 0 merged → 3 steps still pending; all closed → 0', () => {
  const labels = ['epic', ROLLING_LABEL]
  const s = steps4({ 0: { ticket: 11 } })
  assert.equal(stepsPending({ labels, comments: [listComment(s)], subIssues: [sub(11, 'closed')] }), 3)
  const all = steps4({ 0: { ticket: 11 }, 1: { ticket: 12 }, 2: { ticket: 13 }, 3: { ticket: 14 } })
  const closed = [11, 12, 13, 14].map((n) => sub(n, 'closed'))
  assert.equal(stepsPending({ labels, comments: [listComment(all)], subIssues: closed }), 0)
  // a ticket that exists but is open still counts as pending
  assert.equal(stepsPending({ labels, comments: [listComment(all)], subIssues: [...closed.slice(0, 3), sub(14, 'open')] }), 1)
  // a step list posted by a non-bot account is ignored → fail open to 0
  assert.equal(stepsPending({ labels, comments: [human(renderSteps(s))], subIssues: [sub(11, 'closed')] }), 0)
  // no tickets:rolling → 0, whatever the comments say
  assert.equal(stepsPending({ labels: ['epic'], comments: [listComment(s)], subIssues: [sub(11, 'closed')] }), 0)
  // a hand-written ticket with step=1 finishes step 1 even when the list's ticket is null
  assert.equal(stepsPending({ labels, comments: [listComment(normalizeSteps([STEP(0, { ticket: 11 }), STEP(1)]))], subIssues: [sub(11, 'closed'), sub(12, 'closed', 1)] }), 0)
})

test('9. nextAction reports done only when every step has a closed ticket', () => {
  const s = normalizeSteps([STEP(0, { ticket: 11 }), STEP(1)])
  assert.notDeepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { 11: { state: 'closed' } } }), [{ type: 'done' }])
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { 11: { state: 'closed' }, 12: { state: 'closed', step: 1 } } }), [{ type: 'done' }])
})

// #4184 T4: a plan's `### Split` files a second ticket on the SAME step; the next step waits for it.
test('#4184 T4: step k original closed, its split open → the go ticket of step k+1 is parked on the split', () => {
  const s = normalizeSteps([STEP(0, { ticket: 10 }), STEP(1)])
  const tickets = { 10: { state: 'closed', step: 0 }, 11: { state: 'open', step: 0, verdict: 'go', started: true }, 12: { state: 'open', step: 1, verdict: 'go' } }
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets }), [{ type: 'park', n: 12, waitingOn: [11] }])
  // no ticket for step 1 yet → no write-ticket comes back for it while the split is open
  const noNext = nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { 10: tickets[10], 11: tickets[11] } })
  assert.ok(!noNext.some((a) => a.type === 'write-ticket'), JSON.stringify(noNext))
  assert.ok(!noNext.some((a) => a.type === 'done'))
})

test('#4184 T4: original and split both closed → step k+1 starts (and is written when it has no ticket)', () => {
  const s = normalizeSteps([STEP(0, { ticket: 10 }), STEP(1)])
  const closed = { 10: { state: 'closed', step: 0 }, 11: { state: 'closed', step: 0 } }
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: { ...closed, 12: { state: 'open', step: 1, verdict: 'go' } } }), [{ type: 'start', n: 12, label: 'work-this' }])
  assert.deepEqual(nextAction({ rolling: true, plan: { verdict: 'go' }, steps: s, tickets: closed }), [{ type: 'write-ticket', step: 1 }])
})

test('#4184 T4: pendingDetail counts step k open until both its original and its split close; stepClosed', () => {
  const labels = ['epic', ROLLING_LABEL]
  const s = normalizeSteps([STEP(0, { ticket: 10 })])
  const c = [listComment(s)]
  assert.equal(stepsPending({ labels, comments: c, subIssues: [sub(10, 'closed'), sub(11, 'open', 0)] }), 1)
  assert.equal(stepsPending({ labels, comments: c, subIssues: [sub(10, 'closed'), sub(11, 'closed', 0)] }), 0)
  assert.equal(stepClosed(0, s, [{ number: 10, state: 'closed' }, { number: 11, state: 'open', step: 0 }]), false)
  assert.equal(stepClosed(0, s, [{ number: 11, state: 'closed', step: 0 }]), false) // the listed ticket missing counts as open
  assert.equal(stepClosed(0, normalizeSteps([STEP(0)]), []), false) // no ticket at all is not closed
})

// ── #4316: built vs dropped, counted per step ──
const closedAs = (number, reason, step = null) => ({ ...sub(number, 'closed', step), state_reason: reason })
const steps3 = () => normalizeSteps([0, 1, 2].map((i) => STEP(i)))

// covers: T1
test('#4316 case 1: 4 steps, only step 0 has a (completed) ticket → built + 3 no-ticket, 3 pending', () => {
  const s = steps4({ 0: { ticket: 11 } })
  const subIssues = [closedAs(11, 'completed', 0)]
  assert.deepEqual(stepStates(s, subIssues).map((x) => x.state), ['built', 'no-ticket', 'no-ticket', 'no-ticket'])
  const labels = [ROLLING_LABEL], comments = [listComment(s)]
  assert.equal(stepsPending({ labels, comments, subIssues }), 3)
  const sum = stepSummary({ labels, comments, subIssues })
  assert.equal(sum.kind, 'steps')
  assert.equal(sum.line, 'built 1 of 4 steps, dropped 0 (not planned), 3 not built yet')
})

// covers: T2
test('#4316 case 2: completed / not_planned / completed → built, dropped, built; nothing pending; the drop is named', () => {
  const s = steps3()
  const subIssues = [closedAs(11, 'completed', 0), closedAs(12, 'not_planned', 1), closedAs(13, 'completed', 2)]
  assert.deepEqual(stepStates(s, subIssues).map((x) => x.state), ['built', 'dropped', 'built'])
  const labels = [ROLLING_LABEL], comments = [listComment(s)]
  assert.equal(stepsPending({ labels, comments, subIssues }), 0)
  const sum = stepSummary({ labels, comments, subIssues })
  assert.equal(sum.built, 2)
  assert.deepEqual(sum.dropped, [{ step: 1, tickets: [12] }])
  assert.equal(sum.line, 'built 2 of 3 steps, dropped 1 (not planned): #12')
})

// covers: T3
test('#4316 case 3: a step with a not_planned ticket and a completed split ticket counts as built', () => {
  const s = normalizeSteps([STEP(0, { ticket: 11 })])
  assert.deepEqual(stepStates(s, [closedAs(11, 'not_planned', 0), closedAs(14, 'completed', 0)]).map((x) => x.state), ['built'])
})

// covers: T4
test('#4316 case 4: a step whose only ticket is open is open, and stepsPending counts it', () => {
  const s = steps3()
  const subIssues = [closedAs(11, 'completed', 0), sub(12, 'open', 1), closedAs(13, 'completed', 2)]
  assert.deepEqual(stepStates(s, subIssues).map((x) => x.state), ['built', 'open', 'built'])
  assert.equal(stepsPending({ labels: [ROLLING_LABEL], comments: [listComment(s)], subIssues }), 1)
  // a listed ticket missing from the sub-issues counts as open too
  assert.equal(stepStates(normalizeSteps([STEP(0, { ticket: 99 })]), [])[0].state, 'open')
})

// covers: T5
test('#4316 case 5: no step list, 3 closed children (1 not planned) → kind children, counts line', () => {
  const subIssues = [closedAs(11, 'completed'), closedAs(12, 'not_planned'), closedAs(13, null)]
  const sum = stepSummary({ labels: [], comments: [], subIssues })
  assert.equal(sum.kind, 'children')
  assert.equal(sum.line, '2 merged, 1 not planned: #12')
  assert.deepEqual(sum.notPlanned, [12])
})

// covers: T6
test('#4316 case 6: an unreadable step list → stepsPending 1, kind unreadable', () => {
  const broken = bot('<!-- epic-steps:v1 -->\n```json\n[not json\n```')
  const args = { labels: [ROLLING_LABEL], comments: [broken], subIssues: [closedAs(11, 'completed')] }
  assert.equal(stepsPending(args), 1)
  assert.equal(stepSummary(args).kind, 'unreadable')
})

test('#4316 ticketOutcome: not_planned/duplicate → not_planned; completed or no reason → completed; open → open', () => {
  assert.equal(ticketOutcome({ state: 'open', state_reason: null }), 'open')
  assert.equal(ticketOutcome({ state: 'closed', state_reason: 'not_planned' }), 'not_planned')
  assert.equal(ticketOutcome({ state: 'closed', state_reason: 'duplicate' }), 'not_planned')
  assert.equal(ticketOutcome({ state: 'closed', state_reason: 'completed' }), 'completed')
  assert.equal(ticketOutcome({ state: 'closed', state_reason: null }), 'completed')
  assert.equal(ticketOutcome({ state: 'closed' }), 'completed')
})

// ── #4163: which steps are ready to have their ticket written ──
const rest0 = (reason) => ({ number: 11, state: 'closed', state_reason: reason, body: '<!-- pipeline: epic=7 step=0 -->' })
// covers: T1
test('#4163: step 0 closed (REST sub-issue) → step 1 is the one step to write', () => {
  const s = steps4()
  assert.deepEqual(stepsToWrite({ labels: [ROLLING_LABEL], comments: [listComment(s)], subIssues: [rest0('completed')] }),
    [{ step: 1, title: 'Step 1', goal: 'goal 1' }])
})
// covers: T2
test('#4163: step 0 closed as not planned still unblocks step 1', () => {
  const s = steps4()
  assert.deepEqual(stepsToWrite({ labels: [ROLLING_LABEL], comments: [listComment(s)], subIssues: [rest0('not_planned')] }).map((x) => x.step), [1])
})
// covers: T3
test('#4163: nothing to write once step 1 has a ticket, for a non-rolling epic, or with no bot step list', () => {
  const s = steps4()
  const step1 = { number: 12, state: 'open', body: '<!-- pipeline: epic=7 step=1 -->' }
  assert.deepEqual(stepsToWrite({ labels: [ROLLING_LABEL], comments: [listComment(s)], subIssues: [rest0('completed'), step1] }), [])
  assert.deepEqual(stepsToWrite({ labels: ['epic'], comments: [listComment(s)], subIssues: [rest0('completed')] }), [])
  assert.deepEqual(stepsToWrite({ labels: [ROLLING_LABEL], comments: [human(renderSteps(s))], subIssues: [rest0('completed')] }), [])
})

test('stepOf reads step=<k> from the pipeline block only', () => {
  assert.equal(stepOf('<!-- pipeline: epic=9 depth=1 step=2 dispatch=work-this -->'), 2)
  assert.equal(stepOf('step=2 in prose'), null)
  assert.equal(stepOf(''), null)
})

// ── #4936: steps listed in the epic's own text (rule C) ──────────────────────────────────────────────────
// A trimmed copy of #4910's steps section (4 steps, 1 ticket written) — the epic auto-close shut.
const BODY_4910 = [
  '## Hypothesis',
  '- **We think that** an epic PR can merge with a red check.',
  '',
  '## Steps (in this order; each ticket is written just before it starts)',
  '1. **Preview screenshot on an epic PR stops guessing.** Ticket: #4911.',
  '2. **A check that is red on main does not count against an epic PR.**',
  '3. **A check that went red never stays stuck.**',
  '4. **`epic-merge-decision.mjs` requires every check to pass.**',
  '',
  '## Decisions log',
  '- 2026-12-07 — one epic with 4 tickets instead of one ticket.',
  '- 2026-12-07 — the main ruleset stays as it is.',
].join('\n')

test('#4936 T1: #4910 body, 1 closed sub-issue, labels [epic] → 3 pending, reason names the epic text', () => {
  const args = { labels: ['epic'], comments: [], subIssues: [sub(4911, 'closed')], body: BODY_4910 }
  assert.equal(stepsPending(args), 3)
  assert.match(pendingDetail(args).reason, /3 of 4 step\(s\) in the epic text have no ticket yet/)
})

test('#4936 T2: #4910 body with 4 closed sub-issues → 0', () => {
  const subIssues = [1, 2, 3, 4].map((i) => sub(4910 + i, 'closed'))
  assert.equal(stepsPending({ labels: ['epic'], subIssues, body: BODY_4910 }), 0)
})

test('#4936 T3: 2 listed steps, 3 sub-issues → 0 (never below 0)', () => {
  const body = '## Steps\n1. a\n2. b\n'
  assert.equal(stepsPending({ labels: ['epic'], subIssues: [sub(1, 'closed'), sub(2, 'closed'), sub(3, 'closed')], body }), 0)
})

test('#4936 T4: no steps heading (only a numbered list under Hypothesis) → 0, reason unchanged', () => {
  const body = '## Hypothesis\n1. one\n2. two\n3. three\n'
  const args = { labels: ['epic'], subIssues: [sub(1, 'closed')], body }
  assert.equal(stepsPending(args), 0)
  assert.equal(pendingDetail(args).reason, 'not a rolling epic')
})

test('#4936 T5: a rolling epic with a readable bot list ignores the epic text', () => {
  const s = normalizeSteps([STEP(0, { ticket: 11 }), STEP(1)])
  const body = '## Steps\n1. a\n2. b\n3. c\n4. d\n5. e\n6. f\n'
  assert.equal(stepsPending({ labels: ['epic', ROLLING_LABEL], comments: [listComment(s)], subIssues: [sub(11, 'closed')], body }), 1)
})

test('#4936 T6: items 0. to 5. (one written as 2)) → bodySteps 6', () => {
  assert.equal(bodySteps('## Steps\n0. a\n1. b\n2) c\n3. d\n4. e\n5. f\n'), 6)
})

test('#4936 T7: decoys are not counted', () => {
  const body = [
    '## Hypothesis',
    '1. not a step',
    '2. not a step',
    '## Order (only the next step is ticketed)',
    '1. not a step either',
    '## Steps',
    '1. real one',
    '   1. indented sub-item',
    '```',
    '3. inside a fence',
    '```',
    '### Notes',
    '4. under a deeper heading, still the steps section',
    '2. real two',
    '## Decisions log',
    '1. after the section',
  ].join('\n')
  // "4." under the deeper ### heading is still inside the steps section (deeper headings are skipped).
  assert.equal(bodySteps(body), 3)
  assert.equal(bodySteps('## Order (… only the next step …)\n1. a\n2. b\n'), 0)
  assert.equal(bodySteps('## 🧪 How to test (after the last step)\n1. a\n'), 0)
  assert.equal(bodySteps('## 🤖 For agents — steps (in order)\n1. a\n2. b\n'), 2)
  assert.equal(bodySteps('## Rough steps (each written later)\n1. a\n## Steps\n1. b\n2. c\n'), 1)
})

test('#4936 T8: a struck-through item is not counted', () => {
  assert.equal(bodySteps('## Steps\n1. Auth\n2. Profile\n3. ~~Bookings~~\n4. Billing\n'), 3)
})

// ── #5720: the epic text counts STEPS covered, not tickets ────────────────────────────────────────────────
// A ticket marked `step=<k>` covers listed step k once; `step=none`, a split, or an unlisted number
// covers nothing; an unmarked ticket still counts as one step (the #4936 behaviour).
const listBody = (n) => `## Steps\n${Array.from({ length: n }, (_, i) => `${i + 1}. step ${i + 1}`).join('\n')}\n`
const NONE = (number) => ({ number, state: 'closed', body: 'extra fix\n<!-- pipeline: epic=9 depth=1 step=none -->' })

// covers: T1
test('#5720 T1: 10 listed steps, 13 closed tickets marked with steps 1–5 only → 5 pending', () => {
  const marks = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 1, 2, 3]
  const subIssues = marks.map((k, i) => sub(100 + i, 'closed', k))
  const args = { labels: ['epic'], subIssues, body: listBody(10) }
  assert.equal(stepsPending(args), 5)
  assert.match(pendingDetail(args).reason, /5 of 10 step\(s\) in the epic text have no ticket yet/)
})

// covers: T2
test('#5720 T2: 4 steps, 4 unmarked closed tickets → 0, as before', () => {
  const subIssues = [1, 2, 3, 4].map((i) => sub(i, 'closed'))
  assert.equal(stepsPending({ labels: ['epic'], subIssues, body: listBody(4) }), 0)
})

// covers: T3
test('#5720 T3: 3 steps, tickets marked 1, 2 and step=none → 1', () => {
  const subIssues = [sub(1, 'closed', 1), sub(2, 'closed', 2), NONE(3)]
  assert.equal(stepsPending({ labels: ['epic'], subIssues, body: listBody(3) }), 1)
})

// covers: T4
test('#5720 T4: 2 steps, a ticket marked 1 plus its split → 1', () => {
  const split = { number: 2, state: 'closed', body: 'part two\n<!-- plan-split:v1 from #1 plan=abc -->\n<!-- pipeline: epic=9 depth=1 step=1 -->' }
  assert.equal(stepsPending({ labels: ['epic'], subIssues: [sub(1, 'closed', 1), split], body: listBody(2) }), 1)
  // an unmarked split counts 0 too (the original already counts for its step)
  const bare = { number: 3, state: 'closed', body: '<!-- plan-split:v1 from #1 plan=abc -->' }
  assert.equal(stepsPending({ labels: ['epic'], subIssues: [sub(1, 'closed'), bare], body: listBody(2) }), 1)
})

// covers: T5
test('#5720 T5: a rolling epic with a readable bot list and marked tickets keeps the bot-list count', () => {
  const s = steps4()
  const subIssues = [sub(11, 'closed', 0), sub(12, 'closed', 1)]
  const args = { labels: ['epic', ROLLING_LABEL], comments: [listComment(s)], subIssues, body: listBody(6) }
  const expected = stepStates(s, subIssues).filter((x) => x.state === 'open' || x.state === 'no-ticket').length
  assert.equal(expected, 2)
  assert.equal(stepsPending(args), expected)
  assert.match(pendingDetail(args).reason, /2 of 4 step\(s\) not finished/)
})

// covers: T6
test('#5720 T6: a struck-through step is in neither count; a ticket marked with it covers nothing', () => {
  const body = '## Steps\n1. a\n2. ~~b~~\n3. c\n'
  assert.deepEqual(bodyStepNumbers(body), [1, 3])
  assert.equal(stepsPending({ labels: ['epic'], subIssues: [sub(1, 'closed', 1), sub(2, 'closed', 2)], body }), 1)
})

// covers: T7
test('#5720 T7: 3 steps, tickets marked 1, 2 and 9 (unlisted) → 1', () => {
  const subIssues = [sub(1, 'closed', 1), sub(2, 'closed', 2), sub(3, 'closed', 9)]
  assert.equal(stepsPending({ labels: ['epic'], subIssues, body: listBody(3) }), 1)
})

// covers: T8
test('#5720 T8: a step=none ticket quoting a step block in backticks covers nothing', () => {
  const quoting = { number: 2, state: 'closed', body: 'Like `<!-- pipeline: epic=9 step=2 -->` on #1.\n\n<!-- pipeline: epic=9 depth=1 step=none -->' }
  assert.equal(stepsPending({ labels: ['epic'], subIssues: [sub(1, 'closed', 1), quoting], body: listBody(2) }), 1)
})

// covers: T9
test('#5720 T9: 4 steps, marks 1 and 1 plus one unmarked ticket → 2', () => {
  const subIssues = [sub(1, 'closed', 1), sub(2, 'closed', 1), sub(3, 'closed')]
  assert.equal(stepsPending({ labels: ['epic'], subIssues, body: listBody(4) }), 2)
})

// covers: T10
test('#5720 T10: sub-issues without a body or number count one each, no throw', () => {
  const subIssues = [{ state: 'closed' }, { state: 'closed' }]
  assert.equal(stepsPending({ labels: ['epic'], subIssues, body: listBody(3) }), 1)
})

// ── #5978: tickets named under a step cover that step once ──────────────────────────────────────────
// An unmarked ticket named `#<n>` in a step item's text covers that item (by position), once; a
// `step=<k>` mark still wins; one named nowhere still counts as one step.
const epicArgs = (body, subIssues) => ({ labels: ['epic'], comments: [], subIssues, body })
const unmarked = (...nums) => nums.map((n) => sub(n, 'closed'))

// covers: T1
test('#5978 T1: #5711 replay — step 4 split into two tickets does not cover step 5 → 1', () => {
  const body = '## Steps\n1. a #1\n2. b #2\n3. c #3\n4. d\n   - #4\n   - #5\n5. e\n'
  assert.equal(stepsPending(epicArgs(body, unmarked(1, 2, 3, 4, 5))), 1)
})

// covers: T3
test('#5978 T3: a mark beats a name', () => {
  const body = '## Steps\n1. a\n2. b\n   - #11\n3. c #10 #12\n'
  const subIssues = [sub(10, 'closed', 2), sub(11, 'closed'), NONE(12)]
  assert.equal(stepsPending(epicArgs(body, subIssues)), 2)
})

// covers: T4
test('#5978 T4: whole numbers only — #58 is not #5815', () => {
  assert.equal(stepsPending(epicArgs('## Steps\n1. a (#5815, #5816)\n2. b #58\n', unmarked(5815, 5816))), 1)
  assert.equal(stepsPending(epicArgs('## Steps\n1. a #5815\n2. b\n', unmarked(5815, 58))), 0)
})

// covers: T5
test('#5978 T5: a struck item owns its own lines; a ticket named there counts as one', () => {
  const body = '## Steps\n1. a\n2. ~~b~~\n   - #20\n3. c #21 #23\n4. d\n'
  assert.equal(stepsPending(epicArgs(body, unmarked(20, 21, 23))), 1)
})

// covers: T6
test('#5978 T6: a #n inside a fence or under a later heading is named nowhere', () => {
  const body = '## Steps\n1. a #30 #34\n```\n#31\n```\n2. b\n3. c\n## Notes\n#35\n'
  assert.equal(stepsPending(epicArgs(body, unmarked(30, 34, 31, 35))), 0)
  const four = body.replace('3. c\n', '3. c\n4. d\n')
  assert.equal(stepsPending(epicArgs(four, unmarked(30, 34, 31, 35))), 1)
})

// covers: T7
test('#5978 T7: coverage is by position, not by the typed number', () => {
  assert.equal(stepsPending(epicArgs('## Steps\n1. a #1\n1. b #2\n1. c #3\n', unmarked(1, 2, 3))), 0)
  assert.equal(stepsPending(epicArgs('## Steps\n1. a #1 #4\n1. b #2\n1. c\n', unmarked(1, 4, 2))), 1)
})

// covers: T8
test('#5978 T8: a struck step marked Dropped does not count; ~~old~~ new text does', () => {
  assert.deepEqual(bodyStepNumbers('## Steps\n1. a\n2. ~~b~~ Dropped 26 Dec: why\n3. ~~c~~ — **Dropped**\n4. ~~old~~ new text\n'), [1, 4])
})

// covers: T9
test('#5978 T9: a ticket named under two steps covers the first only', () => {
  assert.equal(stepsPending(epicArgs('## Steps\n1. a #40\n2. b #40\n3. c #41 #42\n', unmarked(40, 41, 42))), 1)
})

// covers: T10
test('#5978 T10: a mark and a name claiming one step cover it once', () => {
  const a = '## Steps\n1. a\n2. b #3\n3. c\n'
  assert.equal(stepsPending(epicArgs(a, [sub(1, 'closed', 1), sub(2, 'closed', 2), sub(3, 'closed')])), 1)
  const b = '## Steps\n1. a #7\n1. b\n1. c\n'
  assert.equal(stepsPending(epicArgs(b, [sub(6, 'closed', 1), sub(7, 'closed')])), 2)
})

// covers: T11
test('#5978 T11: an item\'s text ends at a blank line + unindented paragraph, or at any heading', () => {
  const para = '## Steps\n1. a\n2. b\n3. c #12 #14\n\nNotes: #13 also did step 1.\n'
  assert.equal(stepsPending(epicArgs(para, unmarked(12, 13, 14))), 1)
  const head = '## Steps\n1. a\n2. b\n3. c #12 #14\n### Notes\n#13 also did step 1.\n'
  assert.equal(stepsPending(epicArgs(head, unmarked(12, 13, 14))), 1)
})

// covers: T12
test('#5978 T12: the reason names the missing steps when every ticket is placed', () => {
  const three = '## Steps\n1. a\n2. b #2\n3. c\n'
  assert.equal(pendingDetail(epicArgs(three, [sub(1, 'closed', 1), sub(2, 'closed')])).reason,
    '1 of 3 step(s) in the epic text have no ticket yet (step 3)')
  assert.equal(pendingDetail(epicArgs(three, [sub(1, 'closed', 1), sub(9, 'closed')])).reason,
    '1 of 3 step(s) in the epic text have no ticket yet')
  const five = '## Steps\n1. a #1\n2. b #2\n3. c\n4. d #4\n5. e\n'
  assert.equal(pendingDetail(epicArgs(five, unmarked(1, 2, 4))).reason,
    '2 of 5 step(s) in the epic text have no ticket yet (steps 3, 5)')
})
