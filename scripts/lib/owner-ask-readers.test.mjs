// #5817 T6 — every reader of a review comment gives the same answer with or without the owner's sentence.
// node --test scripts/lib/owner-ask-readers.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as build from './build-verdict.mjs'
import * as plan from './plan-verdict.mjs'
import { needsOwnerQuestion, answerDecision } from '../plan-hold.mjs'
import { openRecord } from './reply-record.mjs'
import { reviewState, countedReviewState } from './build-review-state.mjs'
import { noGoRoundsSinceGo } from './build-review-rounds.mjs'

const SENTENCE = 'Choose: keep the old column or drop it now?'
const fx = (n) => readFileSync(new URL(`../fixtures/plan-review/${n}`, import.meta.url), 'utf8')
const withAsk = (body, ask) => (ask === undefined ? body : `${body.trimEnd()}\n### For the owner\n${ask}\n`)

const TICKET = 'Move the events routes. Rule: a team-B row is never reachable by id from team A.'
const DIFF = `diff --git a/server/api/a.ts b/server/api/b.ts
similarity index 100%
rename from server/api/a.ts
rename to server/api/b.ts
`
const buildVerdict = (v, ask, rows = {}) => withAsk(`<!-- build-review:v1 -->
### Verdict
${v}
### Rubric
${[1, 2, 3, 4, 5, 6, 7].map((i) => `- ${i}: ${rows[i] || 'PASS — ok'}`).join('\n')}
### Question
Is the wider scope intended? Recommend yes.
`, ask)

// The `**Needs:**` match is inline in scripts/lib/artifact-gate.mjs:78 (not exported) — copied here.
const NEEDS_RE = /^\s*\*\*Needs:\*\*\s*(answer|action|approval)\b/mi
const needsKind = (body) => (body.match(NEEDS_RE) || [])[1]

const SHA = 'abc1234'
const BOT = { login: 'nuxt-harness[bot]', type: 'Bot' }
const buildComment = (body, at = '2026-12-01T00:00:00Z') => ({ body: `<!-- build-review-sha:${SHA} -->\n${body}`, user: BOT, created_at: at })

const planCases = (ask) => [
  plan.renderComment(plan.decide(fx('clean.plan.md'), withAsk(fx('owner.verdict.md'), ask)), { round: 1 }),
  plan.renderComment(plan.decide(fx('clean.plan.md'), withAsk(fx('pass.verdict.md').replace(/^go$/m, 'no-go').replace('- 9: PASS', '- 9: FAIL'), ask)), { round: 3 }),
]
const buildCases = (ask) => [
  build.renderComment(build.decide(DIFF, TICKET, buildVerdict('go', ask)), { needsOk: true }),
  build.renderComment(build.decide(DIFF, TICKET, buildVerdict('no-go', ask, { 2: 'FAIL — copied' })), { round: 2 }),
  build.renderComment(build.decide(DIFF, TICKET, buildVerdict('needs-owner', ask)), {}),
]

// covers: T6
test('T6 plan-hold and reply-record readers are unchanged by the sentence', () => {
  const withS = planCases(SENTENCE)
  const without = planCases(undefined)
  for (let i = 0; i < withS.length; i++) {
    assert.ok(withS[i].includes('owner-ask:'), `precondition ${i}`)
    const cw = [{ body: withS[i], userType: 'Bot', user: { type: 'Bot' } }]
    const co = [{ body: without[i], userType: 'Bot', user: { type: 'Bot' } }]
    assert.equal(needsOwnerQuestion(cw), needsOwnerQuestion(co), `needsOwnerQuestion ${i}`)
    const reply = { replyBody: 'ok', date: '2026-12-01T00:00:00Z', url: 'https://example.com/c', userType: 'User', userLogin: 'pmcp' }
    assert.equal(answerDecision({ comments: cw, ...reply }), answerDecision({ comments: co, ...reply }), `answerDecision ${i}`)
    const labels = ['status:blocked']
    assert.deepEqual(openRecord({ comments: cw, labels }), openRecord({ comments: co, labels }), `openRecord ${i}`)
    assert.equal(needsKind(withS[i]), needsKind(without[i]), `Needs kind ${i}`)
  }
  // the needs-owner case really produces a question and a Decisions line, so equality is not vacuous
  assert.ok(needsOwnerQuestion([{ body: withS[0], userType: 'Bot' }]))
  assert.ok(openRecord({ comments: [{ body: withS[0], userType: 'Bot', user: { type: 'Bot' } }], labels: ['status:blocked'] }))
})

test('T6 build-review state, rounds and the Needs match are unchanged by the sentence', () => {
  const withS = buildCases(SENTENCE)
  const without = buildCases(undefined)
  for (let i = 0; i < withS.length; i++) {
    assert.ok(withS[i].includes('owner-ask:'), `precondition ${i}`)
    const cw = [buildComment(withS[i])]
    const co = [buildComment(without[i])]
    const bots = ['nuxt-harness[bot]']
    assert.deepEqual(reviewState({ comments: cw, headSha: SHA, bots }), reviewState({ comments: co, headSha: SHA, bots }), `reviewState ${i}`)
    const commits = [{ sha: SHA, parents: [{}], commit: { message: 'feat: x' } }]
    assert.deepEqual(countedReviewState({ comments: cw, commits, bots }), countedReviewState({ comments: co, commits, bots }), `countedReviewState ${i}`)
    assert.equal(noGoRoundsSinceGo(cw), noGoRoundsSinceGo(co), `noGoRoundsSinceGo ${i}`)
    assert.equal(needsKind(withS[i]), needsKind(without[i]), `Needs kind ${i}`)
  }
  assert.equal(reviewState({ comments: [buildComment(withS[1])], headSha: SHA, bots: ['nuxt-harness[bot]'] }).kind, 'final')
  assert.equal(reviewState({ comments: [buildComment(withS[2])], headSha: SHA, bots: ['nuxt-harness[bot]'] }).kind, 'needs-owner')
})
