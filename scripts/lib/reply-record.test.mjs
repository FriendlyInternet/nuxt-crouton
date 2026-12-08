// Reply record marker (#4113). node --test scripts/lib/reply-record.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RECORD_PREFIX, recordMarker, readRecord, newestRecord, openRecord, openRecordAt, readReply, isStatusNote } from './reply-record.mjs'
import { isBareApproval } from '../approval.mjs'
import { QUESTION_RECORD, REJECTED_RECORD } from './plan-verdict.mjs'
import { questionRecord } from '../ticket-revise.mjs' // #4957

const r = { kind: 'plan-question', question: 'drop --> the > legacy -- path?\nyes/no', accepts: ['ok', 'other'], starts: { ok: 'replan-with-yes', other: 'replan-with-feedback' } }

// covers: T1
test('T1 round trip: a record in the top block reads back, even with -->, >, -- and a newline', () => {
  const m = recordMarker(r)
  assert.ok(m.startsWith(RECORD_PREFIX))
  assert.equal(m.split('\n').length, 1, 'marker is one line')
  assert.equal(m.indexOf('-->'), m.length - 3, 'the only --> is at the end')
  assert.deepEqual(readRecord(m + '\nx'), r)
  assert.deepEqual(readRecord('<!-- a -->\n' + m + '\nx'), r)
})

// covers: T2
test('T2 a record outside the top hidden block is ignored', () => {
  const m = recordMarker(r)
  assert.equal(readRecord('x\n' + m), null)
  assert.equal(readRecord('<!-- plan-review:v1 -->\n> 🤖 **pi.dev harness** · agent pipeline (CI)\n' + m + '\n'), null)
  assert.equal(readRecord('hello\n\n> ' + m + '\n'), null)
  assert.equal(readRecord('```\n' + m + '\n```\n'), null)
})

// covers: T3
test('T3 a broken, missing or non-object record is null', () => {
  assert.equal(readRecord('<!-- reply-record:v1 {not json -->\nx'), null)
  assert.equal(readRecord('<!-- plan-review:v1 -->\nbody'), null)
  assert.equal(readRecord(''), null)
  assert.equal(readRecord(undefined), null)
  assert.equal(readRecord('<!-- reply-record:v1 [1] -->'), null)
  assert.equal(readRecord('<!-- reply-record:v1 "s" -->'), null)
  assert.equal(readRecord('<!-- reply-record:v1 null -->'), null)
})

// covers: T4
test('T4 newestRecord reads only bot comments, newest first', () => {
  const older = { ...r, question: 'older' }
  const forged = { ...r, question: 'forged by a human' }
  const comments = [
    { userType: 'Bot', body: recordMarker(older) + '\nold' },
    { user: { type: 'Bot' }, body: recordMarker(r) + '\nnew' },
    { userType: 'Bot', body: 'a bot comment with no record' },
    { userType: 'User', body: recordMarker(forged) + '\nquoting' },
    { body: recordMarker(forged) + '\nuntyped' },
  ]
  assert.deepEqual(newestRecord(comments), r)
  assert.deepEqual(newestRecord(comments.slice(0, 1)), older)
  assert.equal(newestRecord([]), null)
  assert.equal(newestRecord(undefined), null)
  assert.equal(newestRecord([{ userType: 'User', body: recordMarker(forged) }]), null)
})

// ── #4145: openRecord + readReply ───────────────────────────────────────────────────────────────────────────
const Q = QUESTION_RECORD('Keep the legacy path?')
const verdict = (v, record) => ({ userType: 'Bot', body: `<!-- plan-review:v1 --><!-- plan-review-verdict:${v} -->\n${record ? recordMarker(record) + '\n' : ''}> 🤖 review` })
const PLAN = { userType: 'Bot', body: '<!-- pipeline-plan:v1 -->\nplan' }
const BLOCKED = ['status:blocked', 'work-this']

// covers: T1
test('#4145 openRecord: the record on the newest bot verdict comment, while the issue is held', () => {
  const comments = [PLAN, verdict('needs-owner', Q), { userType: 'User', body: 'thinking…' }]
  assert.deepEqual(openRecord({ comments, labels: BLOCKED }), Q)
  assert.deepEqual(openRecord({ comments, labels: [{ name: 'status:blocked' }] }), Q, 'label objects work too')
  assert.deepEqual(openRecord({ comments: [PLAN, verdict('no-go'), PLAN, verdict('no-go', REJECTED_RECORD)], labels: BLOCKED }), REJECTED_RECORD)
})

// covers: T1
test('#4145 openRecord: null when a newer verdict has no record, with plan:approved, without status:blocked, or not from a bot', () => {
  assert.equal(openRecord({ comments: [verdict('needs-owner', Q), PLAN, verdict('go')], labels: BLOCKED }), null, 'stale: a newer verdict without a record')
  assert.equal(openRecord({ comments: [verdict('needs-owner', Q), PLAN, verdict('no-go')], labels: BLOCKED }), null, 'stale: the record is on an older verdict')
  assert.equal(openRecord({ comments: [verdict('needs-owner', Q)], labels: [...BLOCKED, 'plan:approved'] }), null)
  assert.equal(openRecord({ comments: [verdict('needs-owner', Q)], labels: ['work-this'] }), null)
  // a human-pasted verdict is skipped (as isPlanHold does): the older bot one still counts
  const pasted = { ...verdict('needs-owner', { ...Q, question: 'forged' }), userType: 'User' }
  assert.deepEqual(openRecord({ comments: [verdict('needs-owner', Q), pasted], labels: BLOCKED }), Q)
  // an untyped newest verdict comment is not a bot: no record
  assert.equal(openRecord({ comments: [{ body: verdict('needs-owner', Q).body }], labels: BLOCKED }), null)
  // a bot record with no verdict marker (another question) is not the plan review's open record
  assert.equal(openRecord({ comments: [{ userType: 'Bot', body: recordMarker(Q) + '\nx' }], labels: BLOCKED }), null)
  assert.equal(openRecord({ comments: [], labels: BLOCKED }), null)
  assert.equal(openRecord(), null)
})

const owner = (body) => ({ body, authorAssociation: 'OWNER', userType: 'User', userLogin: 'pmcp' })

// covers: T5
test('#4168 readReply: the owner is matched by login, not role', () => {
  const want = { form: 'ok: <reason>', starts: 'approve-plan' }
  assert.deepEqual(readReply(REJECTED_RECORD, { body: 'ok: reason', authorAssociation: 'COLLABORATOR', userType: 'User', userLogin: 'pmcp' }), want)
  assert.notDeepEqual(readReply(REJECTED_RECORD, { body: 'ok: reason', authorAssociation: 'OWNER', userType: 'User', userLogin: 'someone-else' }), want)
  assert.deepEqual(readReply(REJECTED_RECORD, { body: 'ok: reason', userType: 'User', userLogin: 'alice', owner: 'alice' }), want)
})

// covers: T1
test('#4145 readReply on a plan-question record', () => {
  for (const b of ['ok', '✅', 'lgtm']) assert.deepEqual(readReply(Q, owner(b)), { form: 'ok', starts: 'replan-with-yes' }, b)
  for (const b of ['ok — build it', 'approved, but keep the column', 'ok:', 'ok: reason', 'drop it']) {
    assert.deepEqual(readReply(Q, owner(b)), { form: 'other', starts: 'replan-with-feedback' }, b)
  }
})

// covers: T1
test('#4145 readReply on a plan-rejected record', () => {
  for (const b of ['ok: reason', '> quoted\nok: reason']) assert.deepEqual(readReply(REJECTED_RECORD, owner(b)), { form: 'ok: <reason>', starts: 'approve-plan' }, b)
  for (const b of ['ok', 'lgtm', 'ok:', 'approved, but keep the column']) assert.deepEqual(readReply(REJECTED_RECORD, owner(b)), { form: 'approval', starts: 'plan-needs-reason' }, b)
  assert.deepEqual(readReply(REJECTED_RECORD, owner('ok : x')), { form: null, starts: null })
  for (const b of ['change X', 'ok — build it']) assert.deepEqual(readReply(REJECTED_RECORD, owner(b)), { form: 'other', starts: 'replan-with-feedback' }, b)
})

// ── #4192: the worker's question ─────────────────────────────────────────────────────────────────────────────────────────────────────
const WQ = { kind: 'worker-question', question: 'A or B?', accepts: ['other'], starts: { other: 'answer-worker' } }
const wq = { userType: 'Bot', userLogin: 'nuxt-harness[bot]', body: `${recordMarker(WQ)}\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _the worker's question during the build_\n\n## 🔀 Blocked — A or B?\n**Needs:** answer` }
const CLAIM = { userType: 'User', userLogin: 'pmcp', body: "> 🤖 **Claude Code** · interactive agent · chat 1be68d · posted from `@pmcp`'s account (not Maarten) · _claim_\n\n🪪 claimed by chat 1be68d" }
const RELAY = { userType: 'User', userLogin: 'pmcp', body: "> 🤖 **Claude Code** · interactive agent · posted from `@pmcp`'s account (not Maarten) · _owner answer in chat 2026-11-17_\n\n**A** — default it off." }
const typed = (body) => ({ userType: 'User', userLogin: 'pmcp', body })
const HELD = ['status:blocked', 'plan:approved', 'work-this']

// covers: T2
test('#4192 openRecord: a worker question is open (even with plan:approved) until the owner has answered it', () => {
  assert.deepEqual(openRecord({ comments: [wq, typed('A')], labels: HELD }), WQ, 'the reply being routed is the newest comment')
  assert.deepEqual(openRecord({ comments: [wq], labels: HELD }), WQ)
  assert.deepEqual(openRecord({ comments: [wq, RELAY], labels: HELD }), WQ, 'a relayed first answer reads it too')
  assert.equal(openRecord({ comments: [wq, typed('A'), typed('ok')], labels: HELD }), null, 'a typed answer closes it')
  assert.equal(openRecord({ comments: [wq, RELAY, typed('ok')], labels: HELD }), null, 'a relayed answer closes it')
  assert.deepEqual(openRecord({ comments: [wq, { userType: 'User', userLogin: 'someone', body: 'B!' }, typed('A')], labels: HELD }), WQ, 'a non-owner comment between does not close it')
  assert.deepEqual(openRecord({ comments: [wq, CLAIM, typed('A')], labels: HELD }), WQ, "a chat's status note between does not close it")
})

// covers: T2
test('#4192 openRecord: a newer verdict, no status:blocked, or a record on a non-bot comment ⇒ null', () => {
  assert.equal(openRecord({ comments: [wq, PLAN, verdict('needs-owner', Q), typed('A')], labels: HELD }), null, 'newer verdict + plan:approved')
  assert.deepEqual(openRecord({ comments: [wq, PLAN, verdict('needs-owner', Q), typed('A')], labels: BLOCKED }), Q, 'the newer verdict decides')
  assert.equal(openRecord({ comments: [wq, typed('A')], labels: ['plan:approved', 'work-this'] }), null)
  assert.equal(openRecord({ comments: [{ ...wq, userType: 'User', userLogin: 'pmcp' }, typed('A')], labels: HELD }), null)
  assert.deepEqual(openRecord({ comments: [verdict('needs-owner', Q)], labels: BLOCKED }), Q, 'plan-review cases unchanged')
  assert.equal(openRecord({ comments: [verdict('needs-owner', Q)], labels: [...BLOCKED, 'plan:approved'] }), null, 'plan-review cases unchanged')
})

// covers: T2
test("#4192 readReply on a worker question: only the owner speaking starts answer-worker", () => {
  assert.deepEqual(readReply(WQ, { ...CLAIM, owner: 'pmcp' }), { form: null, starts: null }, "a chat's 🪪 claim note")
  assert.deepEqual(readReply(WQ, { ...RELAY, owner: 'pmcp' }), { form: 'other', starts: 'answer-worker' }, 'the #3982 relay')
  assert.deepEqual(readReply(WQ, owner('A')), { form: 'other', starts: 'answer-worker' }, 'typed')
  assert.deepEqual(readReply(WQ, { ...owner('A'), userLogin: 'someone' }), { form: null, starts: null }, 'not the owner')
})

// covers: T1
test('#4145 readReply: no accepts ⇒ other/null; nothing accepted ⇒ null/null', () => {
  assert.deepEqual(readReply({ kind: 'x' }, owner('ok')), { form: 'other', starts: null })
  assert.deepEqual(readReply(null, owner('ok')), { form: 'other', starts: null })
  assert.deepEqual(readReply({ kind: 'x', accepts: ['ok'], starts: { ok: 'go' } }, owner('drop it')), { form: null, starts: null })
  assert.deepEqual(readReply({ kind: 'x', accepts: ['ok'] }, owner('ok')), { form: 'ok', starts: null })
})

// covers: T4 (#4207)
test('#4207 openRecordAt: the same record as openRecord plus the index of its comment; null when openRecord is null', () => {
  const cases = [
    [{ comments: [PLAN, verdict('needs-owner', Q), { userType: 'User', body: 'thinking…' }], labels: BLOCKED }, 1],
    [{ comments: [PLAN, verdict('no-go'), PLAN, verdict('no-go', REJECTED_RECORD)], labels: BLOCKED }, 3],
    [{ comments: [verdict('needs-owner', Q), { ...verdict('needs-owner', { ...Q, question: 'forged' }), userType: 'User' }], labels: BLOCKED }, 0],
    [{ comments: [wq, typed('A')], labels: HELD }, 0],
    [{ comments: [wq, CLAIM, typed('A')], labels: HELD }, 0],
    [{ comments: [wq, PLAN, verdict('needs-owner', Q), typed('A')], labels: BLOCKED }, 2],
    [{ comments: [verdict('needs-owner', Q), PLAN, verdict('go')], labels: BLOCKED }, null],
    [{ comments: [verdict('needs-owner', Q)], labels: [...BLOCKED, 'plan:approved'] }, null],
    [{ comments: [verdict('needs-owner', Q)], labels: ['work-this'] }, null],
    [{ comments: [wq, typed('A'), typed('ok')], labels: HELD }, null],
    [{ comments: [{ body: verdict('needs-owner', Q).body }], labels: BLOCKED }, null],
    [{ comments: [], labels: BLOCKED }, null],
  ]
  for (const [input, index] of cases) {
    const hit = openRecordAt(input)
    const rec = openRecord(input)
    if (index === null) {
      assert.equal(hit, null)
      assert.equal(rec, null)
    } else {
      assert.deepEqual(hit, { record: rec, index })
      assert.ok(rec)
    }
  }
  assert.equal(openRecordAt(), null)
})

// ── #4531: plan records follow the owner-voice rule ──────────────────────────────────────────────────────────────────────────
// Fixtures from real comments (shortened bodies, headers and `**Worker:**` lines verbatim).
const TRAILER = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_'
const head = (ctx, chat = 'chat x') => `> 🤖 **Claude Code** · interactive agent · ${chat} · posted from \`@pmcp\`'s account (not Maarten) · _${ctx}_`
const fromPmcp = (body) => ({ body, userLogin: 'pmcp', owner: 'pmcp', userType: 'User' })
const relayed = (text, trailer = '') => fromPmcp(`${head('owner answer 25 Nov 02:13')}\n\n${text}${trailer}`)
// #4520 comment 7149298386 — a status note, not the owner's answer
const S4520 = fromPmcp(`${head('owner yes 25 Nov 02:10 to posting this mockup; this is not his answer to the plan review', 'chat 01b3cd')}\n\n👀 **review — the mockup for this ticket.** The plan run posted no picture, so this chat made one.${TRAILER}`)
// #4456 comment 7127906624 — a chat's re-plan request
const G4456a = fromPmcp(`${head('guidance after the second plan rejection; this chat wrote #4456 and drives it', 'pipeline hardening chat (d9b85c)')}\n\n🛠 **action** — re-plan with the two corrections below.\n**You:** nothing.\n\n**Worker:** Re-plan.\n\n1. **Who the gate is for.** …`)
// #4456 comment 7134379570 — a chat's re-plan request whose header says it is not the owner's decision
const G4456b = fromPmcp(`${head('answers to the two open points of the third plan review; the "block alone" wording was this chat\'s, not a decision of the owner\'s', 'pipeline hardening chat (d9b85c)')}\n\n🛠 **action** — re-plan with these two answers.\n**You:** nothing.\n\n**Worker:** Re-plan with:\n\n1. **Recognising a pipeline-made ticket: option A.** …`)

// covers: T5
test('#4531 T5 a relayed ok / ✅ on a plan question counts as yes (with or without the generated trailer)', () => {
  for (const c of [relayed('ok'), relayed('✅'), relayed('ok', TRAILER), relayed('lgtm')]) {
    assert.deepEqual(readReply(Q, c), { form: 'ok', starts: 'replan-with-yes' }, c.body)
  }
})

// covers: T6
test("#4531 T6 a chat's status note on a plan record starts nothing; a chat's **Worker:** request still re-plans", () => {
  const notes = [S4520, fromPmcp(`${head('claim')}\n\n🪪 claimed by chat x`), fromPmcp(`${head('status update')}\n\nmerged the sibling`)]
  for (const record of [Q, REJECTED_RECORD]) {
    for (const n of notes) {
      assert.deepEqual(readReply(record, n), { form: null, starts: null }, `${record.kind}: ${n.body.slice(0, 160)}`)
      assert.equal(isStatusNote(record, n), true)
    }
    for (const g of [G4456a, G4456b]) {
      assert.deepEqual(readReply(record, g), { form: 'other', starts: 'replan-with-feedback' }, `${record.kind}: ${g.body.slice(0, 80)}`)
      assert.equal(isStatusNote(record, g), false)
    }
  }
  // the worker-question rule is untouched: isStatusNote covers plan kinds only
  assert.equal(isStatusNote(WQ, S4520), false)
})

// covers: T7
test('#4531 T7 strict everywhere else: typed replies unchanged, a relayed sentence is feedback, isBareApproval stays strict', () => {
  assert.deepEqual(readReply(Q, owner('ok')), { form: 'ok', starts: 'replan-with-yes' })
  assert.deepEqual(readReply(Q, owner('not ok: x')), { form: 'other', starts: 'replan-with-feedback' })
  assert.deepEqual(readReply(Q, relayed('ok — build it')), { form: 'other', starts: 'replan-with-feedback' })
  assert.deepEqual(readReply(REJECTED_RECORD, relayed('lgtm')), { form: 'approval', starts: 'plan-needs-reason' })
  assert.equal(isBareApproval(relayed('ok').body), false)
})

// ── #4957: the ticket rewrite's needs-owner question ───────────────────────────────────────────────────────────────────
// The record line is built by the REAL helper ticket-revise.yml calls (`ticket-revise.mjs record`).
const TRQ_LINE = questionRecord({ tickets: [4732], subject: '4732', question: '- #4732: should bookings jump ahead?\n' })
const trHold = (line = TRQ_LINE) => ({ userType: 'Bot', userLogin: 'nuxt-harness[bot]', body: `<!-- pipeline-note -->\n${line}\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _ticket rewrite (#3787)_\n\n## 🔀 Blocked — a sent-back ticket needs your decision\n**Needs:** answer` })
const EPIC_HELD = ['epic', 'status:blocked', 'tickets:rolling']

// covers: T1
test('#4957 T1 the needs-owner hold record parses, and the owner\'s typed text or bare ok both start answer-ticket-revise', () => {
  const rec = readRecord(trHold().body)
  assert.equal(rec.kind, 'ticket-revise-question')
  assert.deepEqual(rec.tickets, [4732])
  assert.equal(rec.subject, '4732')
  assert.deepEqual(readReply(rec, typed('yes — bookings first')), { form: 'other', starts: 'answer-ticket-revise' })
  assert.deepEqual(readReply(rec, typed('ok')), { form: 'ok', starts: 'answer-ticket-revise' })
  assert.deepEqual(readReply(rec, { ...typed('yes'), userLogin: 'someone-else' }), { form: null, starts: null }, 'a non-owner is not read')
  assert.deepEqual(readReply(rec, CLAIM), { form: null, starts: null }, "a chat's status note is not read")
  assert.deepEqual(readReply(rec, RELAY), { form: 'other', starts: 'answer-ticket-revise' }, "a chat's relay of the owner's answer is read")
})

// covers: T2
test('#4957 T2 openRecordAt: open while blocked; the owner\'s answer closes it; a status note does not; a re-hold is open again', () => {
  const rec = readRecord(TRQ_LINE)
  assert.deepEqual(openRecordAt({ comments: [trHold(), typed('yes')], labels: EPIC_HELD }), { record: rec, index: 0 })
  assert.deepEqual(openRecord({ comments: [trHold()], labels: EPIC_HELD }), rec)
  assert.equal(openRecord({ comments: [trHold(), typed('yes')], labels: ['epic', 'tickets:rolling'] }), null, 'not blocked')
  assert.equal(openRecord({ comments: [trHold(), typed('yes'), typed('again')], labels: EPIC_HELD }), null, 'the first answer closes it')
  assert.deepEqual(openRecord({ comments: [trHold(), CLAIM, typed('yes')], labels: EPIC_HELD }), rec, "a chat's status note does not close it")
  const again = questionRecord({ tickets: [4732], subject: '4732', question: '- #4732: and the date?' })
  const list = [trHold(), typed('yes'), trHold(again), typed('next week')]
  assert.deepEqual(openRecordAt({ comments: list, labels: EPIC_HELD }), { record: readRecord(again), index: 2 }, 'a newer record on a re-hold is open')
  assert.equal(openRecord({ comments: [{ ...trHold(), userType: 'User', userLogin: 'pmcp' }, typed('yes')], labels: EPIC_HELD }), null, 'a record on a human comment is not read')
})
