import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ownerMergeGo, plainGoReason } from './owner-merge-go.mjs'

const owner = 'pmcp'
const c = (login, body, at, type = 'User') => ({ user: { login, type }, body, created_at: at })
const k = (date, parents = 1) => ({ parents: Array(parents).fill({}), commit: { committer: { date } } })

test('owner ok with older commits → go', () => {
  const r = ownerMergeGo({ owner, comments: [c('pmcp', 'ok', '2026-10-27T10:00:00Z')], commits: [k('2026-10-27T09:00:00Z')] })
  assert.equal(r.go, true)
})

test('legacy lgtm still goes', () => {
  assert.equal(ownerMergeGo({ owner, comments: [c('pmcp', 'lgtm', '2026-10-27T10:00:00Z')], commits: [] }).go, true)
})

test('agent-headed comment containing ok/lgtm does not count', () => {
  const body = '> 🤖 **tool** · posted from pmcp\n\nlgtm'
  assert.equal(ownerMergeGo({ owner, comments: [c('pmcp', body, '2026-10-27T10:00:00Z')], commits: [] }).go, false)
})

test('someone else saying ok does not count', () => {
  assert.equal(ownerMergeGo({ owner, comments: [c('other', 'ok', '2026-10-27T10:00:00Z')], commits: [] }).go, false)
  assert.equal(ownerMergeGo({ owner, comments: [c('pmcp', 'ok', '2026-10-27T10:00:00Z', 'Bot')], commits: [] }).go, false)
})

test('ok, but … is a change request, not a go', () => {
  assert.equal(ownerMergeGo({ owner, comments: [c('pmcp', 'ok, but rename X', '2026-10-27T10:00:00Z')], commits: [] }).go, false)
})

test('a non-merge commit after the approval supersedes it; a merge commit does not', () => {
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z')]
  assert.equal(ownerMergeGo({ owner, comments, commits: [k('2026-10-27T11:00:00Z')] }).go, false)
  assert.equal(ownerMergeGo({ owner, comments, commits: [k('2026-10-27T11:00:00Z', 2)] }).go, true)
})

test('mergeSince flags a merge commit after the ok only (#3467)', () => {
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z')]
  const after = ownerMergeGo({ owner, comments, commits: [k('2026-10-27T11:00:00Z', 2)] })
  assert.equal(after.go, true)
  assert.equal(after.mergeSince, true)
  assert.equal(ownerMergeGo({ owner, comments, commits: [k('2026-10-27T09:00:00Z', 2)] }).mergeSince, false)
})

test('a later not ok cancels an earlier ok', () => {
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z'), c('pmcp', 'not ok: wrong', '2026-10-27T10:05:00Z')]
  assert.equal(ownerMergeGo({ owner, comments, commits: [] }).go, false)
})

test('ok followed by a non-verdict change request resets to no go', () => {
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z'), c('pmcp', 'ok, but rename X', '2026-10-27T10:05:00Z')]
  assert.equal(ownerMergeGo({ owner, comments, commits: [] }).go, false)
})

test('a commit touching only writeups/ui-proposals now voids an approval (no capture exemption, #3351)', () => {
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z')]
  const cap = { ...k('2026-10-27T11:00:00Z'), files: ['writeups/ui-proposals/2832-a.png'] }
  const mixed = { ...k('2026-10-27T11:00:00Z'), files: ['writeups/ui-proposals/2832-a.png', 'scripts/x.mjs'] }
  assert.equal(ownerMergeGo({ owner, comments, commits: [cap] }).go, false)
  assert.equal(ownerMergeGo({ owner, comments, commits: [mixed] }).go, false)
})

test('a claude[bot] CI-fix commit with the marker keeps the ok; unmarked or other committers void it', () => {
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z')]
  const fix = (msg, login) => ({ ...k('2026-10-27T11:00:00Z'), committer: { login }, commit: { message: msg, committer: { name: login, date: '2026-10-27T11:00:00Z' } } })
  const body = 'fix(root): fold record-decision (#3054)\n\nCI-Fix: true\n'
  assert.equal(ownerMergeGo({ owner, comments, commits: [fix(body, 'claude[bot]')] }).go, true)
  assert.equal(ownerMergeGo({ owner, comments, commits: [fix('fix(root): x', 'claude[bot]')] }).go, false)
  assert.equal(ownerMergeGo({ owner, comments, commits: [fix(body, 'nuxt-harness[bot]')] }).go, false)
  assert.equal(ownerMergeGo({ owner, comments, commits: [fix(body, 'claude')] }).go, false)
  // login alone is not enough: only the committer NAME counts
  const loginOnly = { ...fix(body, 'x'), committer: { login: 'claude[bot]' } }
  assert.equal(ownerMergeGo({ owner, comments, commits: [loginOnly] }).go, false)
})

test('real CI-fix commit e2b04d2b8 (made by the fix-bot, unmarked) still voids the ok; the same commit made by commit-ci-fix.sh keeps it', async () => {
  // Message of e2b04d2b8 inlined: CI clones are shallow, so the sha is not fetchable.
  const cn = 'claude[bot]'
  const msg = 'fix(root): fold record-decision into on-comment.yml so the single-listener guard passes (#3054)\n\n👤 For humans\nCI was failing because the new "copy owner decisions into the ticket" step was its own\ncomment-listening workflow, and the repo allows only one.\n\n🤖 For agents\n- Moved the `record-decision` job into on-comment.yml as an unrouted job (#2893)\n'
  const rest = msg.split('\n')
  const date = '2026-10-27T11:00:00Z'
  const real = { ...k(date), committer: { login: cn }, commit: { message: rest.join('\n'), committer: { name: cn, date } } }
  const comments = [c('pmcp', 'ok', '2026-10-27T10:00:00Z')]
  assert.equal(ownerMergeGo({ owner, comments, commits: [real] }).go, false) // no marker -> not trusted
  const stamped = { ...real, commit: { ...real.commit, message: `${real.commit.message.trim()}\n\nCI-Fix: true\n` } }
  assert.equal(ownerMergeGo({ owner, comments, commits: [stamped] }).go, true)
})

test('ok -> CI fix -> worker revision -> waits for a fresh ok', () => {
  const fix = { ...k('2026-10-27T11:00:00Z'), committer: { login: 'claude[bot]' }, commit: { message: 'fix: x\n\nCI-Fix: true\n', committer: { name: 'claude[bot]', date: '2026-10-27T11:00:00Z' } } }
  const revision = k('2026-10-27T12:00:00Z')
  const ok1 = c('pmcp', 'ok', '2026-10-27T10:00:00Z')
  assert.equal(ownerMergeGo({ owner, comments: [ok1], commits: [fix] }).go, true)
  assert.equal(ownerMergeGo({ owner, comments: [ok1], commits: [fix, revision] }).go, false)
  assert.equal(ownerMergeGo({ owner, comments: [ok1, c('pmcp', 'ok', '2026-10-27T13:00:00Z')], commits: [fix, revision] }).go, true)
})

// covers: T1 — the #4654 replay: oks at 09:40/09:42, merge f98fdae keeps it, one-parent 634a55d voids it (#4815)
test('a voided ok says code revised, the approval time and the first voiding commit; a CI-fix commit keeps it', () => {
  const comments = [c('pmcp', 'ok', '2026-12-01T09:40:00Z'), c('pmcp', 'ok', '2026-12-01T09:42:15Z')]
  const merge = { sha: 'f98fdae0', ...k('2026-12-01T09:54:52Z', 2) }
  const revision = { sha: '634a55d0abc', parents: [{}], commit: { message: 'fix: revision', committer: { name: 'x', date: '2026-12-01T09:55:32Z' } } }
  const later = { sha: 'bbbbbbb0', parents: [{}], commit: { message: 'fix: more', committer: { name: 'x', date: '2026-12-01T10:30:00Z' } } }
  const got = ownerMergeGo({ owner, comments, commits: [merge, revision, later] })
  assert.equal(got.go, false)
  assert.equal(got.code, 'revised')
  assert.equal(got.approvedAt, '2026-12-01T09:42:15Z')
  assert.equal(got.commit, '634a55d0abc')
  assert.equal(got.reason, 'a commit landed after the approval — needs a fresh ok')
  const ciFix = { ...revision, commit: { message: 'fix: x\n\nCI-Fix: true\n', committer: { name: 'claude[bot]', date: '2026-12-01T09:55:32Z' } } }
  const kept = ownerMergeGo({ owner, comments, commits: [merge, ciFix] })
  assert.equal(kept.go, true)
  assert.equal(kept.code, undefined)
})

// covers: T5 (#5109) — every go / ignore reason gets plain words; unknown text passes through.
test('T5 plainGoReason maps the 3 go reasons and the 7 ignore reasons, passes unknown text through', () => {
  const cases = {
    'no owner approval': "I couldn't find your `ok` on this PR yet (GitHub may not list it yet) — send `ok` again in a minute",
    'owner replied not ok (or asked for a change) after the last approval': 'a later reply of yours asks for a change, so this PR waits for a fresh `ok`',
    'a commit landed after the approval — needs a fresh ok': 'a commit landed after your `ok` — send `ok` again to approve the new code',
    'comment is from a bot': 'the comment came from a bot',
    'not from the owner': 'the comment is not from the owner',
    'not an approval': "the comment isn't an approval",
    'PR is not open': 'this PR is closed',
    'base is not main': "this PR doesn't merge into main",
    'head is not an epic/* branch': "this PR isn't an epic PR",
    'PR is a draft (approve-draft-pr releases it first)': 'this PR is still a draft',
  }
  for (const [reason, plain] of Object.entries(cases)) assert.equal(plainGoReason(reason), plain, reason)
  assert.equal(plainGoReason('something new'), 'something new')
})

test('T5 the real go reasons from ownerMergeGo all have plain words', () => {
  const none = ownerMergeGo({ owner, comments: [], commits: [] })
  const notOk = ownerMergeGo({ owner, comments: [c('pmcp', 'ok', '2026-10-27T10:00:00Z'), c('pmcp', 'not ok', '2026-10-27T11:00:00Z')], commits: [] })
  const revised = ownerMergeGo({ owner, comments: [c('pmcp', 'ok', '2026-10-27T10:00:00Z')], commits: [k('2026-10-27T11:00:00Z')] })
  for (const r of [none, notOk, revised]) {
    assert.equal(r.go, false)
    assert.notEqual(plainGoReason(r.reason), r.reason, r.reason)
  }
})
