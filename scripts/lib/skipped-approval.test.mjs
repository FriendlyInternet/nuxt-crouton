// #4038 T2 — an approval that starts nothing always gets an answer. node --test scripts/lib/skipped-approval.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { skippedApprovalNote, runSkippedApproval, NOTICE } from './skipped-approval.mjs'

test('epic with a wait reason, no PR → the note names the reason (case 4)', () => {
  const b = skippedApprovalNote({ isEpic: true, labels: ['epic'], epicWaiting: ['test card answered not ok — fix sub-issue'] })
  assert.match(b, /this epic waits on/)
  assert.match(b, /- test card answered not ok — fix sub-issue/)
  assert.ok(b.startsWith('<!-- pipeline-note -->\n' + NOTICE + '\n> 🤖 **pi.dev harness** · agent pipeline (CI) · _approval reply on a non-blocked issue_'))
})

test('epic with nothing waiting → "nothing on this issue waits for a reply" (case 3)', () => {
  assert.match(skippedApprovalNote({ isEpic: true, labels: ['epic'], epicWaiting: [] }), /nothing on this issue waits for a reply/)
})

test('open PR into epic/x without status:blocked → the #1665 text naming the PR', () => {
  const b = skippedApprovalNote({ labels: [], openPrs: [{ number: 77, base: { ref: 'epic/x' } }] })
  assert.match(b, /PR #77/)
  assert.match(b, /still open into `epic\/x`/)
  assert.match(b, /Add `status:blocked` back and reply again/)
  assert.match(b, /#1665/)
})

test('#6139 T4: held-for-look draft into epic/x without status:blocked → points to the PR, no "add status:blocked back"', () => {
  const b = skippedApprovalNote({ labels: [], openPrs: [{ number: 77, draft: true, body: '<!-- deploy-preview: full-watch -->', base: { ref: 'epic/x' } }] })
  assert.match(b, /#77/)
  assert.equal((b.match(/Reply `ok`/g) || []).length, 1)
  assert.doesNotMatch(b, /Add `status:blocked` back/)
  assert.doesNotMatch(b, /@\w/)
})

test('plain issue with an open PR into main → lists it, says a reply here starts nothing', () => {
  const b = skippedApprovalNote({ openPrs: [{ number: 12, base: { ref: 'main' } }] })
  assert.match(b, /- #12 into `main`/)
  assert.match(b, /`status:blocked` is not on this issue/)
})

test('plain issue with nothing open → nothing waits', () => {
  assert.match(skippedApprovalNote({}), /nothing on this issue waits for a reply/)
})

test('marker in the last 3 comments → null; 4 comments back → a note', () => {
  const c = (body) => ({ body })
  assert.equal(skippedApprovalNote({ recentComments: [c('a'), c(NOTICE), c('b'), c('c')] }), null)
  assert.ok(skippedApprovalNote({ recentComments: [c(NOTICE), c('a'), c('b'), c('c')] }))
})

test('runSkippedApproval on a plain issue with no PRs posts exactly one note (run 43957677096 used to stay silent)', async () => {
  const posted = []
  const github = {
    rest: {
      issues: {
        listEventsForTimeline: 'timeline', listComments: 'comments',
        get: async () => ({ data: { labels: [{ name: 'type:fix' }] } }),
        createComment: async (a) => { posted.push(a) },
      },
      pulls: { get: async () => { throw new Error('no PRs expected') } },
    },
    paginate: async (fn) => (fn === 'timeline' || fn === 'comments' ? [] : Promise.reject(new Error(fn))),
  }
  const context = { repo: { owner: 'o', repo: 'r' }, payload: { issue: { number: 5 } } }
  await runSkippedApproval({ github, context, core: { info() {}, warning() {} } })
  assert.equal(posted.length, 1)
  assert.match(posted[0].body, /nothing on this issue waits for a reply/)
})

// covers: T4 (#5109) — every quiet return tells the ok-receipt job why; the posting path stays silent.
const fakeRun = ({ timeline = async () => [], comments = async () => [], labels = async () => ({ data: { labels: [] } }) } = {}) => {
  const posted = [], outputs = []
  const github = {
    rest: {
      issues: { listEventsForTimeline: 'timeline', listComments: 'comments', get: labels, createComment: async (a) => { posted.push(a) } },
      pulls: { get: async () => { throw new Error('no PRs expected') } },
    },
    paginate: async (fn) => (fn === 'timeline' ? timeline() : fn === 'comments' ? comments() : Promise.reject(new Error(fn))),
  }
  const core = { info() {}, warning() {}, setOutput: (k, v) => outputs.push([k, v]) }
  const context = { repo: { owner: 'o', repo: 'r' }, payload: { issue: { number: 5 } } }
  return { run: () => runSkippedApproval({ github, context, core }), posted, outputs }
}

test('T4 dedupe: the note is already just above → outcome skipped, nothing posted', async () => {
  const f = fakeRun({ comments: async () => [{ body: NOTICE }] })
  await f.run()
  assert.equal(f.posted.length, 0)
  assert.deepEqual(f.outputs, [['outcome', 'skipped:the same explanation is already just above']])
})

test('T4 probe fails → outcome skipped (could not read), nothing posted', async () => {
  const f = fakeRun({ timeline: async () => { throw new Error('502') } })
  await f.run()
  assert.equal(f.posted.length, 0)
  assert.deepEqual(f.outputs, [['outcome', "skipped:I couldn't read this issue to explain; see the run log"]])
})

test('T4 comments read fails → outcome skipped (could not read), nothing posted', async () => {
  const f = fakeRun({ comments: async () => { throw new Error('502') } })
  await f.run()
  assert.equal(f.posted.length, 0)
  assert.deepEqual(f.outputs, [['outcome', "skipped:I couldn't read this issue to explain; see the run log"]])
})

test('T4 posting path never sets an outcome', async () => {
  const f = fakeRun()
  await f.run()
  assert.equal(f.posted.length, 1)
  assert.deepEqual(f.outputs, [])
})
