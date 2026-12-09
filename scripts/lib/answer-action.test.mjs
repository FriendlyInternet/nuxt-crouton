// answer-action.mjs (#5038): what the owner's first answer to a builder's question does.
//   node --test scripts/lib/answer-action.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerAction, resumeNote } from './answer-action.mjs'

const A = (o) => answerAction({ starts: 'answer-worker', ...o })

// covers: T3
test('answerAction: approval hold + open PR + ok → none (the merge step takes it)', () => {
  assert.equal(A({ needs: 'approval', prOpen: true, isApproval: true }), 'none')
})

// covers: T3
test('answerAction: open PR + text → revise; action hold + open PR + ok → revise', () => {
  assert.equal(A({ needs: 'answer', prOpen: true, isApproval: false }), 'revise')
  assert.equal(A({ needs: 'approval', prOpen: true, isApproval: false }), 'revise')
  assert.equal(A({ needs: 'action', prOpen: true, isApproval: true }), 'revise')
  assert.equal(A({ needs: 'answer', prOpen: true, isApproval: true }), 'revise')
})

// covers: T3
test('answerAction: no PR + ok → restart (the #2604 case); no PR + text → replan', () => {
  assert.equal(A({ needs: 'action', prOpen: false, isApproval: true }), 'restart')
  assert.equal(A({ needs: 'approval', prOpen: false, isApproval: true }), 'restart')
  assert.equal(A({ needs: 'answer', prOpen: false, isApproval: false }), 'replan')
  assert.equal(A({ needs: 'action', prOpen: false, isApproval: false }), 'replan')
})

// covers: T3
test('answerAction: an older record with no needs counts as answer', () => {
  assert.equal(A({ prOpen: true, isApproval: true }), 'revise')
  assert.equal(A({ prOpen: false, isApproval: true }), 'restart')
})

// covers: T3
test('answerAction: starts not answer-worker → null (today\'s path)', () => {
  for (const starts of [undefined, '', 'replan-with-yes', 'answer-ticket-revise']) {
    assert.equal(answerAction({ starts, needs: 'answer', prOpen: true, isApproval: true }), null)
  }
})

// covers: T4
test('resumeNote: only the block still on → nothing', () => {
  assert.equal(resumeNote({ subIssues: false, mergedPR: false, closed: false, newComment: false, started: false }), 'nothing')
  assert.equal(resumeNote({ stillBlocked: true }), 'nothing')
  assert.equal(resumeNote(), 'nothing')
})

// covers: T4
test('resumeNote: new comment → ok; restart started → ok; revision saved for the sweep → ok', () => {
  assert.equal(resumeNote({ newComment: true }), 'ok')
  assert.equal(resumeNote({ started: true, newComment: true }), 'ok')
  assert.equal(resumeNote({ started: true, newComment: false }), 'ok')
  assert.equal(resumeNote({ subIssues: true }), 'ok')
  assert.equal(resumeNote({ mergedPR: true }), 'ok')
  assert.equal(resumeNote({ closed: true }), 'ok')
})
