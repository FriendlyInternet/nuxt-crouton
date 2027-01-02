import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideLeafMerge, skipBeforeReads, applySharedCodeHold, decideReview, decideV1, mergeDecisionCheck, withoutMergeDecision, shouldEnableAuto, canMergeNow, isIncubatorOnly, changedPaths, gateMergeDecision, checksHeldNote, needsOwnerOk } from './pr-merge-gate.mjs'
import { readFileSync } from 'node:fs'
import { ownerMergeGo } from './owner-merge-go.mjs'

const owner = 'pmcp'
const c = (body, at) => ({ user: { login: owner, type: 'User' }, body, created_at: at })
const k = (date) => ({ parents: [{}], commit: { committer: { date } }, files: ['a.ts'] })
const goFor = (comments, commits = []) => ownerMergeGo({ owner, comments, commits })
const okGo = { go: true }
// A work-* → main PR with everything green; override one fact per case.
const leaf = (o = {}) => decideLeafMerge({
  baseRef: 'main', headRef: 'work-1', labels: [], go: okGo, red: false, ciGate: 'success', mergeableState: 'clean', ...o,
})

test('1. no owner ok + everything green → no merge, even with build:approved (the key safety case)', () => {
  assert.equal(leaf({ go: { go: false } }).merge, false)
  assert.equal(leaf({ go: { go: false }, labels: ['build:approved'] }).merge, false)
})
test('2. owner ok, CI Gate success, not red, clean, no label → merge', () => {
  // #5002: into main the ok needs a review go on the head (or a review result before it)
  assert.equal(leaf({ headReview: { kind: 'other' } }).merge, true)
})
test('3. owner ok but a check is red → no merge', () => {
  const r = leaf({ red: true })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'red')
})
test('4. owner ok but CI Gate not success → no merge', () => {
  for (const ciGate of ['pending', 'missing', 'failure']) assert.equal(leaf({ ciGate }).merge, false)
})
test('5. owner ok but blocked/dirty → no merge, reason names it', () => {
  for (const mergeableState of ['blocked', 'dirty']) {
    const r = leaf({ mergeableState })
    assert.equal(r.merge, false)
    assert.match(r.reason, new RegExp(mergeableState))
  }
})
test('6. epic-based PR needs build:approved, even with go', () => {
  const e = (labels) => decideLeafMerge({ baseRef: 'epic/1-x', headRef: 'work-1', labels, go: okGo, headReview: { kind: 'other' }, red: false, ciGate: 'success', mergeableState: 'clean' })
  assert.equal(e([]).merge, false)
  assert.equal(e(['build:approved']).merge, true)
})
// #3395: the changesets "Version Packages" PR into main — owner ok + green CI, no build review.
const release = (o = {}) => leaf({ headRef: 'changeset-release/main', files: ['packages/crouton-core/package.json', 'packages/crouton-core/CHANGELOG.md'], ...o })
test('#3395 release PR: no owner ok → hold no-ok', () => {
  const r = release({ go: { go: false } })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'no-ok')
})
test('#3395 release PR: ok + CI Gate green + no build review on the head → merge', () => {
  const r = release()
  assert.equal(r.merge, true)
  assert.equal(r.code, 'merge')
})
test('#3395 a work-* → main PR in the same state still waits for the review (ok-waiting, #5002)', () => {
  assert.equal(leaf({ files: ['packages/crouton-core/package.json'] }).code, 'ok-waiting')
})
test('#3395 release PR: ok + a red check → hold red', () => {
  const r = release({ red: true })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'red')
})
test('#3395 release PR: skipBeforeReads no longer says not-epic-base; feature/x still ineligible', () => {
  assert.deepEqual(skipBeforeReads({ baseRef: 'main', headRef: 'changeset-release/main', authorIsPipeline: true }), { skip: false })
  assert.equal(skipBeforeReads({ baseRef: 'main', headRef: 'feature/x', authorIsPipeline: true }).code, 'not-epic-base')
  assert.equal(leaf({ headRef: 'feature/x' }).code, 'ineligible')
})

test('7. non-work-* head into main is declined; epic → main is decided elsewhere (#3105)', () => {
  assert.equal(leaf({ headRef: 'feature/x' }).merge, false)
  for (const labels of [[], ['build:approved']]) for (const go of [true, false]) {
    const d = decideLeafMerge({ baseRef: 'main', headRef: 'epic/1-x', labels, go: { go }, ciGate: 'success', mergeableState: 'clean' })
    assert.equal(d.merge, false)
    assert.equal(d.code, 'ineligible')
  }
})

// Ordering lives in ownerMergeGo, fed real comment/commit fixtures.
test('ok then green and green then ok give the same go → merge', () => {
  const go = goFor([c('ok', '2026-10-28T16:00:00Z')], [k('2026-10-28T15:00:00Z')])
  assert.equal(go.go, true)
  assert.equal(leaf({ go, headReview: { kind: 'other' } }).merge, true)
})
test('ok then a later worker comment → no merge', () => {
  assert.equal(leaf({ go: goFor([c('ok', '2026-10-28T16:00:00Z'), c('**Worker:** pushed a fix', '2026-10-28T16:05:00Z')]) }).merge, false)
})
test('ok then a later non-merge commit → no merge', () => {
  assert.equal(leaf({ go: goFor([c('ok', '2026-10-28T16:00:00Z')], [k('2026-10-28T17:00:00Z')]) }).merge, false)
})
test('ok, then an owner **Worker:** comment, then the worker commit → no merge until a fresh ok', () => {
  const comments = [c('ok', '2026-10-28T16:00:00Z'), c('**Worker:** adding a case', '2026-10-28T16:05:00Z')]
  const commits = [k('2026-10-28T16:10:00Z')]
  assert.equal(leaf({ go: goFor(comments, commits) }).merge, false)
  const fresh = [...comments, c('ok', '2026-10-28T16:20:00Z')]
  assert.equal(leaf({ go: goFor(fresh, commits), headReview: { kind: 'other' } }).merge, true)
})

// ---- #3173: the owner's ok after a twice-rejected build merges a work-* → epic/* PR ----
import { reviewState, countedReviewState } from './build-review-state.mjs'
const bots = ['app[bot]']
const rv = (sha, at, final = true) => ({ user: { login: 'app[bot]', type: 'Bot' }, created_at: at,
  body: `<!-- build-review-sha:${sha} -->\n${final ? '<!-- build-review-final -->\n' : ''}<!-- build-review-verdict:no-go -->\n\n${final ? '🔴 **Build rejected twice**' : '🔴 **Build sent back**'}\n` })
const epicLeaf = (comments, headSha, o = {}, commits = []) => {
  const go = goFor(comments, commits)
  const st = reviewState({ comments, headSha, bots })
  return decideLeafMerge({ baseRef: 'epic/1-x', headRef: 'work-2', labels: [], go, ownerHold: ['final', 'needs-owner'].includes(st.kind) ? st : null, red: false, ciGate: 'success', mergeableState: 'clean', ...o })
}
test('3173: final hold, then owner ok, green → merge', () => {
  const d = epicLeaf([rv('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'aaa')
  assert.equal(d.merge, true)
})
test('3173: owner ok while a check is red → no merge', () => {
  const d = epicLeaf([rv('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'aaa', { red: true })
  assert.equal(d.merge, false)
  assert.equal(d.code, 'red')
})
test('3173: not ok, push, green, no verdict yet → no merge; fresh hold + ok → merge', () => {
  const cs = [rv('aaa', '2026-11-01T10:00:00Z'), c('not ok: change it', '2026-11-01T11:00:00Z')]
  assert.equal(epicLeaf(cs, 'bbb').merge, false)
  const cs2 = [...cs, rv('bbb', '2026-11-01T13:00:00Z'), c('ok', '2026-11-01T14:00:00Z')]
  assert.equal(epicLeaf(cs2, 'bbb').merge, true)
})
test('3173: ok BEFORE the final hold → no merge', () => {
  const d = epicLeaf([c('ok', '2026-11-01T09:00:00Z'), rv('aaa', '2026-11-01T10:00:00Z')], 'aaa')
  assert.equal(d.merge, false)
  assert.equal(d.code, 'no-review')
})
test('3173: round-1 (not final) + ok → no merge', () => {
  assert.equal(epicLeaf([rv('aaa', '2026-11-01T10:00:00Z', false), c('ok', '2026-11-01T11:00:00Z')], 'aaa').merge, false)
})
test('3173: work-* → main with owner ok, no verdict, no label → unchanged (merges)', () => {
  // #5002: still true for a PR with only pocs/ files (#3757); any other PR waits for the review (ok-waiting)
  assert.equal(leaf({ files: ['pocs/x/app.vue'] }).merge, true)
  assert.equal(leaf().code, 'ok-waiting')
  assert.equal(decideLeafMerge({ baseRef: 'main', headRef: 'work-1', labels: [], go: { go: false }, ownerHold: { at: '2026-11-01T10:00:00Z' }, red: false, ciGate: 'success', mergeableState: 'clean' }).merge, false)
})
test('3173: final hold, owner ok, then a later non-merge commit → no merge (epic path)', () => {
  const cs = [rv('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')]
  assert.equal(epicLeaf(cs, 'aaa', {}, []).merge, true)
  assert.equal(epicLeaf(cs, 'aaa', {}, [k('2026-11-01T12:00:00Z')]).merge, false)
})

// ---- #3428: the owner's ok after a needs-owner verdict merges ----
const needsOwner = (sha, at) => ({ user: { login: 'app[bot]', type: 'Bot' }, created_at: at,
  body: `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:needs-owner -->\n\n🔀 **Needs your call**\n` })
test('3428: needs-owner verdict, then owner ok, green → merge', () => {
  const d = epicLeaf([needsOwner('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'aaa')
  assert.equal(d.merge, true)
  assert.equal(d.reason, 'owner ok after needs-owner')
})
test('3428: ok BEFORE the needs-owner verdict → no merge', () => {
  const d = epicLeaf([c('ok', '2026-11-01T09:00:00Z'), needsOwner('aaa', '2026-11-01T10:00:00Z')], 'aaa')
  assert.equal(d.merge, false)
  assert.equal(d.code, 'no-review')
})
test('3428: needs-owner on an older SHA, head moved → no merge', () => {
  const d = epicLeaf([needsOwner('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'bbb')
  assert.equal(d.merge, false)
})
test('3428: needs-owner + ok but a check is red → no merge', () => {
  const d = epicLeaf([needsOwner('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'aaa', { red: true })
  assert.equal(d.code, 'red')
})
test('3428: go verdict, no build:approved label, owner ok → no merge', () => {
  const goReview = { user: { login: 'app[bot]', type: 'Bot' }, created_at: '2026-11-01T10:00:00Z',
    body: '<!-- build-review-sha:aaa -->\n<!-- build-review-verdict:go -->\n\n✅ **Build looks good**\n' }
  const d = epicLeaf([goReview, c('ok', '2026-11-01T11:00:00Z')], 'aaa')
  assert.equal(d.merge, false)
})

// #3467 — a merge commit after the owner's ok keeps the ok but waits for a build review of the new head.
// The API can't tell a clean merge from a conflict-resolving one, so both wait: the cost is one automatic review.
const km = (date) => ({ parents: [{}, {}], commit: { committer: { date } }, files: ['a.ts'] })
const SHA = '04bfeaa0aaaaaaaa'
const mergedGo = () => goFor([c('ok', '2026-11-06T09:51:19Z')], [k('2026-11-06T09:12:00Z'), km('2026-11-06T11:13:00Z')])

test('#3467 merge commit after ok, head unreviewed → head-unreviewed naming the SHA', () => {
  const go = mergedGo()
  assert.equal(go.go, true)
  assert.equal(go.mergeSince, true)
  const r = leaf({ go, headSha: SHA, headReview: { kind: 'pending' } })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'head-unreviewed')
  assert.match(r.reason, /04bfeaa0/)
})
test('#3467 same, after a go on the new head → merge with no fresh ok', () => {
  assert.equal(leaf({ go: mergedGo(), headSha: SHA, headReview: { kind: 'other' } }).merge, true)
})
test('#3467 no-go on the merged head → no merge', () => {
  const r = leaf({ go: mergedGo(), headSha: SHA, headReview: { kind: 'round1' } })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'head-unreviewed')
})
test('#3467 owner ok after a final hold on the merged head → merge', () => {
  const go = { go: true, mergeSince: true, approvedAt: '2026-11-06T12:00:00Z' }
  assert.equal(leaf({ go, headSha: SHA, headReview: { kind: 'final' }, ownerHold: { kind: 'final', at: '2026-11-06T11:30:00Z' } }).merge, true)
})
test('#3467 ok given after the merge commit → merge without a review', () => {
  const go = goFor([c('ok', '2026-11-06T12:00:00Z')], [km('2026-11-06T11:13:00Z')])
  assert.equal(go.mergeSince, false)
  // #5002: only a PR with only pocs/ files still merges without a review
  assert.equal(leaf({ go, headSha: SHA, files: ['pocs/x/a.ts'] }).merge, true)
})
test('#5002 ok given after the merge commit, not pocs-only → waits; a review result older than the ok → merge', () => {
  const go = goFor([c('ok', '2026-11-06T12:00:00Z')], [km('2026-11-06T11:13:00Z')])
  assert.equal(leaf({ go, headSha: SHA }).code, 'ok-waiting')
  assert.equal(leaf({ go, headSha: SHA, headReview: { kind: 'round1', at: '2026-11-06T11:30:00Z' } }).merge, true)
})
test('#3467 epic base: build:approved needs the head reviewed go', () => {
  const e = (headReview) => decideLeafMerge({ baseRef: 'epic/1-x', headRef: 'work-1', labels: ['build:approved'], go: okGo, headSha: SHA, headReview, red: false, ciGate: 'success', mergeableState: 'clean' })
  assert.equal(e({ kind: 'pending' }).merge, false)
  assert.equal(e({ kind: 'pending' }).code, 'head-unreviewed')
  assert.equal(e({ kind: 'other' }).merge, true)
})

test('first-run A. owner ok + first-run red → merge, reason names it', () => {
  const r = leaf({ firstRun: ['pr-comment'], headReview: { kind: 'other' } })
  assert.equal(r.merge, true)
  assert.match(r.reason, /first-run check pr-comment ignored after owner ok/)
})
test('first-run B. no owner ok → held, even for build:approved on an epic base', () => {
  const r = leaf({ firstRun: ['pr-comment'], go: { go: false } })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'first-run-no-ok')
  const e = leaf({ baseRef: 'epic/1-x', headRef: 'work-1', labels: ['build:approved'], firstRun: ['automerge'], go: { go: false } })
  assert.equal(e.merge, false)
})
test('first-run C. a real red still wins over first-run', () => {
  assert.equal(leaf({ red: true, firstRun: ['pr-comment'] }).code, 'red')
})

// ---- #3491: skipBeforeReads / applySharedCodeHold / mergeDecisionCheck ----
const pre = (o = {}) => skipBeforeReads({ draft: false, authorIsPipeline: true, baseRef: 'epic/1-x', headRef: 'work-1', ...o })
test('D3 #2051/#2054: draft sign-off PR → skip draft', () => {
  assert.deepEqual(pre({ draft: true }), { skip: true, code: 'draft' })
  assert.equal(pre({ draft: true, authorIsPipeline: false }).code, 'draft')
})
test('D4 #3423: owner-authored PR → skip not-pipeline', () => {
  assert.deepEqual(pre({ authorIsPipeline: false }), { skip: true, code: 'not-pipeline' })
  assert.equal(pre({ authorIsPipeline: undefined }).code, 'not-pipeline')
})
test('D3/D4 epic → main: the same two skips', () => {
  const o = { baseRef: 'main', headRef: 'epic/1-x' }
  assert.equal(pre({ ...o, draft: true }).code, 'draft')
  assert.equal(pre({ ...o, authorIsPipeline: false }).code, 'not-pipeline')
})
test('D3/D4 work-* → main: the same two skips', () => {
  const o = { baseRef: 'main', headRef: 'work-1' }
  assert.equal(pre({ ...o, draft: true }).code, 'draft')
  assert.equal(pre({ ...o, authorIsPipeline: false }).code, 'not-pipeline')
})
test('not-epic-base: a base that is not epic/*, and not a main leaf/epic PR, → skip not-epic-base', () => {
  assert.equal(pre({ baseRef: 'main', headRef: 'feature/x' }).code, 'not-epic-base')
  assert.equal(pre({ baseRef: 'release/1', headRef: 'work-1' }).code, 'not-epic-base')
})
test('pipeline PRs of each kind → { skip: false }', () => {
  assert.deepEqual(pre(), { skip: false })
  assert.deepEqual(pre({ baseRef: 'main', headRef: 'work-1' }), { skip: false })
  assert.deepEqual(pre({ baseRef: 'main', headRef: 'epic/1-x' }), { skip: false })
})
const mergeGate = { merge: true, code: 'merge', reason: 'reviewed' }
const sh = (o = {}) => applySharedCodeHold(mergeGate, { baseRef: 'epic/1-x', labels: [], files: ['packages/a/x.ts', 'scripts/b.mjs'], go: { go: false }, ...o })
test('D1 #339/#350: packages/ file, no build:approved, no owner ok → shared-code with the file in held', () => {
  const r = sh()
  assert.equal(r.merge, false)
  assert.equal(r.code, 'shared-code')
  assert.deepEqual(r.held, ['packages/a/x.ts'])
  assert.equal(r.hasPkgs, true)
  assert.equal(r.hasWf, false)
})
test('D1 #2777: packages/ with build:approved → gate unchanged', () => {
  assert.equal(sh({ labels: ['build:approved'] }), mergeGate)
})
test('D2 #5000: .github/workflows/ with build:approved, no owner ok → gate unchanged (was a hold under #2442)', () => {
  assert.equal(sh({ labels: ['build:approved'], files: ['.github/workflows/a.yml'] }), mergeGate)
  assert.equal(sh({ labels: ['build:approved'], files: ['packages/a.ts', '.github/workflows/a.yml'] }), mergeGate)
})
test('D2 #5000: .github/workflows/ without build:approved, no owner ok → shared-code', () => {
  const r = sh({ files: ['.github/workflows/a.yml'] })
  assert.equal(r.code, 'shared-code')
  assert.equal(r.hasWf, true)
})

// #5000: the whole merge path on a normal (non-v1) epic branch, as automerge-epic-subpr.yml runs it.
const wfLeaf = (o = {}) => decideLeafMerge({ baseRef: 'epic/12-slug', headRef: 'work-5', labels: ['build:approved'], go: { go: false },
  headReview: { kind: 'other' }, headSha: SHA, files: ['.github/workflows/a.yml'], red: false, ciGate: 'success', mergeableState: 'clean', ...o })
test('#5000: normal epic branch — workflow file + build:approved on the reviewed head merges', () => {
  const r = wfLeaf()
  assert.equal(r.merge, true)
  assert.equal(applySharedCodeHold(r, { baseRef: 'epic/12-slug', labels: ['build:approved'], files: ['.github/workflows/a.yml'], go: { go: false } }).merge, true)
})
test('#5000: normal epic branch — workflow file without build:approved holds', () => {
  assert.equal(wfLeaf({ labels: [] }).code, 'no-review')
})
test('#5000: normal epic branch — a later commit with no review holds, even with build:approved', () => {
  assert.equal(wfLeaf({ headReview: { kind: 'pending' } }).code, 'head-unreviewed')
})
test('#5000: the workflow no longer carries the dead shared-code hold note', () => {
  const yml = readFileSync(new URL('../../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(yml, /decideSharedCodeHold/)
  assert.doesNotMatch(yml, /Held for a human — this build PR changes/)
  assert.doesNotMatch(yml, /labels: \['status:needs-merge'\]/)
})
test('owner ok: any shared-code file with go.go → gate unchanged', () => {
  assert.equal(sh({ go: { go: true } }), mergeGate)
  assert.equal(sh({ go: { go: true }, files: ['.github/workflows/a.yml'], labels: ['build:approved'] }), mergeGate)
})
test('a hold gate passes through, and a main base never holds', () => {
  const g = { merge: false, code: 'no-review' }
  assert.equal(sh({}, g) && applySharedCodeHold(g, { baseRef: 'epic/1-x', files: ['packages/a/x.ts'] }), g)
  assert.equal(sh({ baseRef: 'main' }), mergeGate)
})

test('mergeDecisionCheck: approved → completed/success/approved', () => {
  const r = mergeDecisionCheck({ merge: true, code: 'merge', reason: 'reviewed' })
  assert.equal(r.status, 'completed')
  assert.equal(r.conclusion, 'success')
  assert.equal(r.output.title, 'approved')
})
test('mergeDecisionCheck: every wait → in_progress, no conclusion', () => {
  for (const code of ['no-review', 'head-unreviewed', 'shared-code', 'need-files', 'draft', 'not-v1-base']) {
    const r = mergeDecisionCheck({ merge: false, code, reason: 'why' })
    assert.equal(r.status, 'in_progress')
    assert.equal('conclusion' in r, false)
    assert.equal(r.output.title, `waiting: ${code}`)
    assert.equal(r.output.summary, 'why')
  }
  assert.equal(mergeDecisionCheck(undefined).output.title, 'waiting: unknown')
})

test('decideReview equals decideLeafMerge where preflight passes and firstRun is empty', () => {
  const gos = [{ go: false }, okGo, mergedGo(), { go: true, mergeSince: true, approvedAt: '2026-11-06T12:00:00Z' }]
  const holds = [null, { kind: 'final', at: '2026-11-06T11:30:00Z' }, { kind: 'needs-owner', at: '2026-11-06T11:30:00Z' }]
  let n = 0
  for (const baseRef of ['main', 'epic/1-x']) for (const labels of [[], ['build:approved']]) for (const go of gos)
    for (const kind of ['pending', 'other', 'round1', 'final']) for (const ownerHold of holds) {
      const x = { baseRef, labels, go, ownerHold, headSha: SHA, headReview: { kind } }
      assert.deepEqual(decideReview(x), decideLeafMerge({ ...x, headRef: 'work-1', red: false, ciGate: 'success', mergeableState: 'clean' }))
      n++
    }
  assert.equal(n, 192)
})
test('decideReview equals decideLeafMerge on the #3173/#3428 comment fixtures via reviewState', () => {
  const fixtures = [
    [[rv('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'aaa'],
    [[rv('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'bbb'],
    [[needsOwner('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'aaa'],
    [[needsOwner('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')], 'bbb'],
    [[c('ok', '2026-11-01T09:00:00Z'), needsOwner('aaa', '2026-11-01T10:00:00Z')], 'aaa'],
  ]
  for (const [comments, headSha] of fixtures) {
    const go = goFor(comments, [])
    const st = reviewState({ comments, headSha, bots })
    const x = { baseRef: 'epic/1-x', labels: [], go, ownerHold: ['final', 'needs-owner'].includes(st.kind) ? st : null, headSha, headReview: st }
    assert.deepEqual(decideReview(x), decideLeafMerge({ ...x, headRef: 'work-2', red: false, ciGate: 'success', mergeableState: 'clean' }))
  }
})

const v1 = (o) => decideV1({ draft: false, authorIsPipeline: true, baseRef: 'epic/1--v1-x', headRef: 'work-1', labels: ['build:approved'],
  go: { go: false }, headReview: { kind: 'other' }, headSha: SHA, files: ['scripts/a.mjs'], ...o })
test('v1 deadlock case: CI pending, blocked → answered from review alone', () => {
  const r = v1({ ciGate: 'pending', mergeableState: 'blocked' })
  assert.equal(r.merge, true)
  assert.equal(r.code, 'merge')
})
test('v1 deadlock case: CI pending and mergeable blocked → answered from review alone', () => {
  const r = v1({ red: false, ciGate: 'pending', mergeableState: 'blocked' })
  assert.equal(r.merge, true)
  assert.equal(r.code, 'merge')
})
test('v1 C2 #339: red + review approved → hold red', () => {
  const r = v1({ red: true })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'red')
})
test('v1 red:false → unchanged', () => assert.deepEqual(v1({ red: false }), v1({})))
test('v1 red beats not-pipeline', () => assert.equal(v1({ red: true, authorIsPipeline: false }).code, 'red'))
test('v1 red beats an owner ok', () => assert.equal(v1({ red: true, labels: [], go: { go: true } }).code, 'red'))
test('withoutMergeDecision ignores the Merge decision run', () => {
  const runs = [{ name: 'Merge decision', status: 'completed', conclusion: 'failure' }, { name: 'CI Gate', status: 'completed', conclusion: 'success' }]
  const f = withoutMergeDecision(runs)
  assert.deepEqual(f.map((r) => r.name), ['CI Gate'])
  assert.equal(f.some((r) => r.conclusion === 'failure'), false)
})
test('shouldEnableAuto', () => {
  assert.equal(shouldEnableAuto({ answer: { merge: true, code: 'merge' }, autoMergeOn: false }), true)
  assert.equal(shouldEnableAuto({ answer: { merge: false, code: 'no-review' }, autoMergeOn: false }), true)
  assert.equal(shouldEnableAuto({ answer: { merge: true, code: 'merge' }, autoMergeOn: true }), false)
  assert.equal(shouldEnableAuto({ answer: { merge: true, code: 'not-pipeline' }, autoMergeOn: false }), false)
})
test('canMergeNow', () => {
  const m = { merge: true, code: 'merge' }
  assert.equal(canMergeNow({ answer: m, ciGate: 'success', red: false }), true)
  assert.equal(canMergeNow({ answer: m, ciGate: 'pending', red: false }), false)
  assert.equal(canMergeNow({ answer: m, ciGate: 'success', red: true }), false)
  assert.equal(canMergeNow({ answer: { merge: false, code: 'no-review' }, ciGate: 'success', red: false }), false)
  assert.equal(canMergeNow({ answer: { merge: true, code: 'not-pipeline' }, ciGate: 'success', red: false }), false)
})
test('v1 draft → wait', () => {
  const r = v1({ draft: true })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'draft')
})
test('v1 owner PR → pass, not auto-merged', () => {
  const r = v1({ authorIsPipeline: false })
  assert.equal(r.merge, true)
  assert.equal(r.code, 'not-pipeline')
  assert.equal(r.autoMerge, false)
  assert.match(r.reason, /merged by hand/)
})
test('v1 B1 revision after ok → wait', () => {
  const go = goFor([c('ok', '2026-10-28T16:00:00Z')], [k('2026-10-28T17:00:00Z')])
  const r = v1({ labels: [], go })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'no-review')
})
test('v1 B2/B3 new head unreviewed → head-unreviewed naming the SHA (#3467)', () => {
  const r = v1({ headReview: { kind: 'pending' } })
  assert.equal(r.code, 'head-unreviewed')
  assert.match(r.reason, /04bfeaa0/)
})
test('v1 owner hold on an older commit doesn\'t count (:128 fixture, real reviewState)', () => {
  const cs = [needsOwner('aaa', '2026-11-01T10:00:00Z'), c('ok', '2026-11-01T11:00:00Z')]
  const run = (headSha) => {
    const st = reviewState({ comments: cs, headSha, bots })
    return v1({ labels: [], go: goFor(cs, []), headSha, ownerHold: st.kind === 'needs-owner' ? st : null })
  }
  assert.equal(run('aaa').merge, true)
  const stale = run('bbb')
  assert.equal(stale.merge, false)
  assert.equal(stale.code, 'no-review')
})
test('#5000: v1 workflow file + build:approved on the reviewed head → pass (was a shared-code wait)', () => {
  for (const files of [['.github/workflows/a.yml'], ['packages/a.ts', '.github/workflows/a.yml']]) {
    const r = v1({ files })
    assert.equal(r.merge, true)
    assert.equal(r.code, 'merge')
  }
  assert.equal(v1({ files: ['.github/workflows/a.yml'], go: { go: true } }).merge, true)
})
test('#5000: v1 workflow file without build:approved → wait; a later unreviewed commit → wait', () => {
  assert.equal(v1({ files: ['.github/workflows/a.yml'], labels: [] }).code, 'no-review')
  assert.equal(v1({ files: ['.github/workflows/a.yml'], headReview: { kind: 'pending' } }).code, 'head-unreviewed')
})
test('v1 packages-only with build:approved → pass (#2777)', () => {
  const r = v1({ files: ['packages/a/x.ts'] })
  assert.equal(r.merge, true)
  assert.equal(r.code, 'merge')
})
test('v1 missing files → need-files; a held review stays its own hold', () => {
  const r = v1({ files: undefined })
  assert.equal(r.code, 'need-files')
  assert.equal(r.needFiles, true)
  assert.equal(v1({ files: undefined, labels: [] }).code, 'no-review')
})
test('v1 non-v1 base → not-v1-base', () => {
  for (const baseRef of ['epic/1-x', 'epic/12-v1-step-1']) assert.equal(v1({ baseRef }).code, 'not-v1-base')
})

const HOLD_AT = '2026-11-07T12:00:53Z'
const held = (kind, go, o = {}) => v1({ labels: [], headReview: { kind, at: HOLD_AT }, ownerHold: { kind, at: HOLD_AT }, go, ...o })
for (const kind of ['final', 'needs-owner']) {
  test(`v1 ownerHold ${kind}, no ok → owner-held`, () => {
    const r = held(kind, { go: false })
    assert.equal(r.code, 'owner-held')
    assert.equal(r.merge, false)
    assert.match(r.reason, new RegExp(kind))
  })
}
test('v1 ownerHold final, ok after → merge', () => {
  assert.equal(held('final', { go: true, approvedAt: '2026-11-07T12:06:32Z' }).code, 'merge')
})
test('v1 no ownerHold, no build:approved → no-review', () => {
  assert.equal(v1({ labels: [], ownerHold: null }).code, 'no-review')
})
test('mergeDecisionCheck owner-held title', () => {
  const c = mergeDecisionCheck({ merge: false, code: 'owner-held', reason: 'x' })
  assert.equal(c.output.title, 'held: waiting for your ok')
  assert.equal(c.status, 'in_progress')
  assert.equal(c.conclusion, undefined)
})
// ---- #3757: a POC-only work-* → main PR merges on a build-review go, without the owner's ok ----
const HEAD3757 = 'ae8ea0fd1234567890'
const POC = ['pocs/crouton-builder/app/pages/index.vue', 'pocs/crouton-builder/package.json']
const inc = (o = {}) => leaf({ go: { go: false }, headSha: HEAD3757, headReview: { kind: 'other' }, files: POC, ...o })
test('3757-1. incubator-only: all files under pocs/crouton-builder/ + review go on head + green → merge, reason names incubator', () => {
  const r = inc()
  assert.equal(r.merge, true)
  assert.match(r.reason, /incubator-only/)
  assert.ok(r.reason.includes('ae8ea0fd'))
})
test('3757-2. incubator-only: one file outside pocs/ → no-ok hold', () => {
  for (const f of ['packages/x.ts', '.github/workflows/x.yml', 'scripts/x.mjs', 'apps/velo/x.vue', 'pnpm-lock.yaml']) {
    assert.equal(inc({ files: [...POC, f] }).code, 'no-ok', f)
  }
})
test('3757-3. incubator-only but review not go on head → hold', () => {
  for (const kind of ['round1', 'pending', 'failed']) assert.equal(inc({ headReview: { kind } }).merge, false, kind)
  const goOld = { user: { login: 'app[bot]', type: 'Bot' }, created_at: '2026-11-10T10:00:00Z',
    body: '<!-- build-review-sha:OLD -->\n<!-- build-review-verdict:go -->\n\n✅ go\n' }
  const st = reviewState({ comments: [goOld], headSha: 'NEW', bots: ['app[bot]'] })
  assert.equal(st.kind, 'pending')
  assert.equal(inc({ headSha: 'NEW', headReview: st }).merge, false)
})
test('3757-4. incubator-only + review go but a red check / CI Gate pending / first-run → hold', () => {
  assert.equal(inc({ red: true }).code, 'red')
  assert.equal(inc({ ciGate: 'pending' }).code, 'ci-pending')
  assert.equal(inc({ firstRun: ['x'] }).code, 'first-run-no-ok')
})
test('3757-5. incubator-only with ownerHold (rejected twice / needs-owner) → still waits', () => {
  for (const kind of ['final', 'needs-owner']) {
    const h = { kind, at: '2026-11-10T10:00:00Z' }
    assert.equal(inc({ headReview: h, ownerHold: h }).merge, false, kind)
  }
})
test('3757-6. draft POC-only PR → hold (the workflow draft gate runs before decideLeafMerge)', () => {
  assert.deepEqual(skipBeforeReads({ draft: true, authorIsPipeline: true, baseRef: 'main', headRef: 'work-1' }), { skip: true, code: 'draft' })
})
test('3757-7. owner ok still merges any PR', () => {
  // #5002: any PR, once the build review said go on its head; before that it waits
  const r = leaf({ go: okGo, files: ['packages/x.ts'], headReview: { kind: 'other' } })
  assert.equal(r.merge, true)
  assert.match(r.reason, /^owner ok, review go on/)
  assert.equal(leaf({ go: okGo, files: ['packages/x.ts'], headReview: { kind: 'pending' } }).code, 'ok-waiting')
})
test('3757-8. missing or empty file list never counts as incubator-only', () => {
  assert.equal(inc({ files: undefined }).code, 'no-ok')
  assert.equal(inc({ files: [] }).code, 'no-ok')
})
test('3757-9. stage is read from the model, not the folder name', () => {
  const model = { stages: { spike: { paths: ['spikes/'], deploy: 'preview' } }, unstaged: { deploy: 'none' } }
  assert.equal(isIncubatorOnly(['spikes/a.ts'], model), true)
  assert.equal(isIncubatorOnly(['pocs/a.ts'], model), false)
  assert.equal(isIncubatorOnly(['pocs/a.ts']), true)
})

test('3757-10. a rename out of packages/ into pocs/ counts the old path too → no-ok hold', () => {
  const entries = [
    { filename: 'pocs/crouton-builder/x.ts', previous_filename: 'packages/x.ts', status: 'renamed' },
    { filename: 'pocs/crouton-builder/y.vue', status: 'modified' },
  ]
  assert.deepEqual(changedPaths(entries), ['pocs/crouton-builder/x.ts', 'packages/x.ts', 'pocs/crouton-builder/y.vue'])
  assert.equal(inc({ files: changedPaths(entries) }).code, 'no-ok')
  // a rename that stays inside the incubator still merges
  assert.equal(inc({ files: changedPaths([{ filename: 'pocs/a/x.ts', previous_filename: 'pocs/b/x.ts' }]) }).merge, true)
})
test('3757-11. the workflow builds every changed-file list with changedPaths (renames keep their old path)', () => {
  const yml = readFileSync(new URL('../../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')
  const lists = yml.split('\n').filter((l) => l.includes('pulls.listFiles'))
  assert.ok(lists.length >= 2)
  for (const l of lists) {
    assert.match(l, /changedPaths\(await github\.paginate\(github\.rest\.pulls\.listFiles/)
    assert.doesNotMatch(l, /\.map\(f => f\.filename\)/)
  }
  assert.match(yml, /const \{ decideLeafMerge, withoutMergeDecision, changedPaths\b[^}]*\} = await import/)
})

test('decideLeafMerge unchanged for owner hold on a non-v1 base', () => {
  const r = decideLeafMerge({ draft: false, authorIsPipeline: true, baseRef: 'epic/12-slug', headRef: 'work-5', labels: [], go: { go: false },
    ownerHold: { kind: 'final', at: HOLD_AT }, headReview: { kind: 'final', at: HOLD_AT }, headSha: SHA, files: ['scripts/a.mjs'], ciGate: 'success', mergeableState: 'clean' })
  assert.equal(r.code, 'no-review')
})

// ── #4038: the merge-on-approval gate waits for green ──────────────────────────
const gatePr = (o = {}) => ({ number: 3942, state: 'open', merged: false, base: { ref: 'epic/3193-plan-tests-become-a-checklist-of-command' }, ...o })
const gate = (o = {}) => gateMergeDecision({ pr: gatePr(), linkReason: 'body reference', ciGate: 'success', red: [], issue: 3195, ...o })

test('#4038 T1: #3942 facts (CI Gate + Actionlint failed) → no merge, both checks named', () => {
  const d = gate({ ciGate: 'pending', red: [{ name: 'CI Gate', conclusion: 'failure' }, { name: 'Actionlint workflows', conclusion: 'failure' }] })
  assert.equal(d.merge, false)
  assert.equal(d.checks, true)
  assert.match(d.skip, /CI Gate is failure/)
  assert.match(d.skip, /Actionlint workflows is failure/)
})

test('#4038 T1: CI Gate success and nothing red → merge', () => {
  assert.deepEqual(gate(), { merge: true })
})

test('#4038 T1: CI Gate pending / missing / other with nothing red → no merge, says why', () => {
  assert.match(gate({ ciGate: 'pending' }).skip, /CI Gate is still running/)
  assert.match(gate({ ciGate: 'missing' }).skip, /CI Gate has not reported/)
  assert.match(gate({ ciGate: 'neutral' }).skip, /CI Gate is neutral/)
  for (const ciGate of ['pending', 'missing', 'neutral']) assert.equal(gate({ ciGate }).merge, false)
})

test('#4038 T1: CI Gate success but another check red → no merge naming it', () => {
  const d = gate({ red: [{ name: 'Actionlint workflows', conclusion: 'failure' }] })
  assert.equal(d.merge, false)
  assert.match(d.skip, /Actionlint workflows is failure/)
})

test('#4038 T1: base main / no link → no merge, today\'s skip text, not a check hold', () => {
  const main = gate({ pr: gatePr({ base: { ref: 'main' } }) })
  assert.equal(main.merge, false)
  assert.equal(main.skip, '#3942 — base `main` is not an `epic/*` branch')
  assert.ok(!main.checks)
  const nolink = gate({ linkReason: null })
  assert.equal(nolink.merge, false)
  assert.match(nolink.skip, /no link to this issue .*Refs #3195/)
  assert.ok(!nolink.checks)
})

test('#4038 T1: a closed or merged PR is passed over silently', () => {
  assert.deepEqual(gate({ pr: gatePr({ state: 'closed' }) }), { merge: false })
  assert.deepEqual(gate({ pr: gatePr({ merged: true }) }), { merge: false })
})

// covers: T4 (#5073)
test('checksHeldNote says nothing merged, lists the checks, never @mentions', () => {
  const b = checksHeldNote(3195, ['#3942 — CI Gate is still running'])
  assert.match(b, /<!-- pipeline-note -->/)
  assert.match(b, /pi\.dev harness/)
  assert.match(b, /Nothing merged — your `ok` on this ticket is not kept/)
  assert.doesNotMatch(b, /is kept/)
  assert.ok(b.trimEnd().endsWith('Reply `ok` → merges once the checks are green.'))
  assert.match(b, /- #3942 — CI Gate is still running/)
  assert.match(b, /Reply `ok` → merges once the checks are green/)
  assert.doesNotMatch(b, /@\w/)
})

// #6139 T1: a draft held for the owner's look never merges from an `ok` on its ticket.
const HELD_BODY = 'Closes #3195\n<!-- deploy-preview: full-watch -->'
test('#6139 T1: a held-for-look draft into epic/* never merges on a ticket ok, whatever the checks say', () => {
  for (const o of [{ ciGate: 'success' }, { ciGate: 'pending' }, { ciGate: 'success', red: [{ name: 'Lint', conclusion: 'failure' }] }]) {
    const d = gate({ pr: gatePr({ draft: true, body: HELD_BODY }), ...o })
    assert.equal(d.merge, false)
    assert.equal(d.checks, true)
    assert.equal(d.look, true)
    assert.match(d.skip, /#3942/)
    assert.match(d.skip, /merges only on an `ok` on the PR itself/)
  }
  // guards: a non-held draft, and a ready PR with the marker, keep today's rule
  assert.deepEqual(gate({ pr: gatePr({ draft: true, body: 'Closes #3195' }) }), { merge: true })
  assert.deepEqual(gate({ pr: gatePr({ draft: false, body: HELD_BODY }) }), { merge: true })
  // base main keeps today's skip, no checks
  const m = gate({ pr: gatePr({ draft: true, body: HELD_BODY, base: { ref: 'main' } }) })
  assert.equal(m.merge, false)
  assert.match(m.skip, /is not an `epic\/\*` branch/)
  assert.ok(!m.checks)
  assert.ok(!m.look)
})

test('#6139 T2: checksHeldNote with a look PR points to the PR, not the checks', () => {
  const b = checksHeldNote(6097, ['#6115 — held for you to look at; it merges only on an `ok` on the PR itself'], { look: [6115] })
  assert.doesNotMatch(b, /is kept/)
  assert.doesNotMatch(b, /@\w/)
  assert.equal((b.match(/Reply `ok`/g) || []).length, 1)
  const askLine = b.split('\n').find((l) => l.includes('Reply `ok`'))
  assert.match(askLine, /#6115/)
  assert.match(askLine, /not here/)
  assert.doesNotMatch(b, /once the checks are green/)
})

// #4164 T3: does a reviewed-go PR still wait for the owner's ok? (drives the build review's "Next" line)
const nok = (o = {}) => needsOwnerOk({ baseRef: 'main', headRef: 'work-4164', labels: ['build:approved'], headReview: { kind: 'other' }, go: { go: false }, ...o })

test('#4164 T3: work-* to main with a scripts/ file needs the owner ok', () => {
  assert.equal(nok({ files: ['scripts/x.mjs'] }), true)
})

test('#4164 T3: an incubator-only work-* to main PR merges on the review go alone', () => {
  assert.equal(nok({ files: ['pocs/gallery/app/pages/index.vue'] }), false)
})

test('#4164 T3: an epic PR with apps/** + build:approved merges by itself', () => {
  assert.equal(nok({ baseRef: 'epic/1-x', files: ['apps/velo/app/pages/index.vue'] }), false)
})

test('#5000: an epic PR touching .github/workflows/ with build:approved merges by itself (no "reply ok")', () => {
  assert.equal(nok({ baseRef: 'epic/1-x', files: ['.github/workflows/x.yml'] }), false)
  assert.equal(nok({ baseRef: 'epic/1--v1-x', files: ['.github/workflows/x.yml', 'packages/a.ts'] }), false)
})
test('#5000: a work-* to main PR touching .github/workflows/ still needs the owner ok', () => {
  assert.equal(nok({ files: ['.github/workflows/x.yml'] }), true)
})

test('#4164 T3: a packages/-only epic PR with build:approved merges by itself', () => {
  assert.equal(nok({ baseRef: 'epic/1-x', files: ['packages/crouton-core/app/utils/x.ts'] }), false)
})

// covers: T1 (#5002) — an early `ok` on a work PR into main waits for the build review. Built like the workflow:
// ownerMergeGo + reviewState(head) + countedReviewState(commits) over real comment/commit fixtures.
const sc = (sha, date) => ({ sha, parents: [{}], commit: { message: 'feat: x', committer: { name: 'nuxt-harness[bot]', date } } })
const sfix = (sha, date) => ({ sha, parents: [{}], commit: { message: 'fix: ci\n\nCI-Fix: true', committer: { name: 'claude[bot]', date } } })
const smerge = (sha, date) => ({ sha, parents: [{}, {}], commit: { message: 'Merge main', committer: { name: 'x', date } } })
const rbot = (body, at) => ({ user: { login: 'app[bot]', type: 'Bot' }, body, created_at: at })
const rgo = (sha, at) => rbot(`<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:go -->\n✅ go`, at)
const rnogo = (sha, at) => rbot(`<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:no-go -->\n🔴 **Build sent back**`, at)
const rowner = (sha, at) => rbot(`<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:needs-owner -->\nquestion`, at)
const rfail = (sha, at) => rbot(`<!-- build-review-failed-sha:${sha} -->\nfailed`, at)
const main5002 = (comments, commits, files = ['scripts/x.mjs']) => {
  const headSha = commits.at(-1).sha
  const go = goFor(comments, commits)
  const headReview = reviewState({ comments, headSha, bots })
  const countedReview = countedReviewState({ comments, commits, bots })
  const ownerHold = ['final', 'needs-owner'].includes(headReview.kind) ? headReview : null
  return leaf({ go, headSha, headReview, countedReview, ownerHold, files })
}
const A = [sc('aaa', '2026-12-09T09:00:00Z')]
test('#5002 T1: ok with no review waits (ok-waiting); a go on the head then merges with no new ok', () => {
  const ok = c('ok', '2026-12-09T10:00:00Z')
  const w = main5002([ok], A)
  assert.equal(w.merge, false)
  assert.equal(w.code, 'ok-waiting')
  assert.equal(w.review, 'pending')
  assert.equal(main5002([ok, rgo('aaa', '2026-12-09T11:00:00Z')], A).merge, true)
})
test('#5002 T1: a no-go after the ok waits; an ok after a no-go merges', () => {
  const w = main5002([c('ok', '2026-12-09T10:00:00Z'), rnogo('aaa', '2026-12-09T11:00:00Z')], A)
  assert.equal(w.code, 'ok-waiting')
  assert.equal(w.review, 'round1')
  assert.equal(main5002([rnogo('aaa', '2026-12-09T10:00:00Z'), c('ok', '2026-12-09T11:00:00Z')], A).merge, true)
})
test('#5002 T1: an ok after "could not run" merges; "could not run" after an early ok waits, then a new ok merges', () => {
  assert.equal(main5002([rfail('aaa', '2026-12-09T10:00:00Z'), c('ok', '2026-12-09T11:00:00Z')], A).merge, true)
  const early = [c('ok', '2026-12-09T10:00:00Z'), rfail('aaa', '2026-12-09T11:00:00Z')]
  const w = main5002(early, A)
  assert.equal(w.code, 'ok-waiting')
  assert.equal(w.review, 'failed')
  assert.equal(main5002([...early, c('ok', '2026-12-09T12:00:00Z')], A).merge, true)
})
test('#5002 T1: a needs-owner question after an early ok waits', () => {
  const w = main5002([c('ok', '2026-12-09T10:00:00Z'), rowner('aaa', '2026-12-09T11:00:00Z')], A)
  assert.equal(w.code, 'ok-waiting')
  assert.equal(w.review, 'needs-owner')
})
test('#5002 T1: an early ok on a PR with only pocs/ files merges at once', () => {
  assert.equal(main5002([c('ok', '2026-12-09T10:00:00Z')], A, ['pocs/x/app.vue']).merge, true)
})
test('#5002 T1: ok after a review, then a fix-bot commit → merge (the counted commit is the reviewed one)', () => {
  const comments = [rgo('aaa', '2026-12-09T10:00:00Z'), c('ok', '2026-12-09T11:00:00Z')]
  assert.equal(main5002(comments, [...A, sfix('bbb', '2026-12-09T12:00:00Z')]).merge, true)
})
test('#5002 T1: ok after a review, then a merge commit → waits for a go on the head (head-unreviewed, #3467)', () => {
  const comments = [rgo('aaa', '2026-12-09T10:00:00Z'), c('ok', '2026-12-09T11:00:00Z')]
  const commits = [...A, smerge('ccc', '2026-12-09T12:00:00Z')]
  assert.equal(main5002(comments, commits).code, 'head-unreviewed')
  assert.equal(main5002([...comments, rgo('ccc', '2026-12-09T13:00:00Z')], commits).merge, true)
})
test('#5002 T1: ok after a review, then a worker commit → waits for a fresh ok (no-ok)', () => {
  const comments = [rgo('aaa', '2026-12-09T10:00:00Z'), c('ok', '2026-12-09T11:00:00Z')]
  const r = main5002(comments, [...A, sc('bbb', '2026-12-09T12:00:00Z')])
  assert.equal(r.merge, false)
  assert.equal(r.code, 'no-ok')
})

test('#4164 T3: a standing owner ok (no later commit) means nothing more is needed', () => {
  const go = goFor([c('ok', '2026-12-02T10:00:00Z')], [k('2026-12-02T09:00:00Z')])
  assert.equal(go.go, true)
  assert.equal(nok({ files: ['scripts/x.mjs'], go }), false)
})

// #5002: the automerge job imports main's scripts, so the workflow must run on the old ones too.
test('#5002: automerge guards the new exports while main lacks them', () => {
  const yml = readFileSync(new URL('../../.github/workflows/automerge-epic-subpr.yml', import.meta.url), 'utf8')
  assert.match(yml, /countedReview: leafToMain && pr\.head\.ref\.startsWith\('work-'\) && typeof countedReviewState === 'function' \? countedReviewState\(/)
  assert.match(yml, /typeof mayNeedReview === 'function' \? !mayNeedReview\(\{ pr, checks \}\) : !needsReview\(\{ pr, checks, comments: \[\] \}\)\) return/)
  assert.match(yml, /const note = typeof okWaitingNote === 'function' \? okWaitingNote\(\{ gate, go, reviewSt, headSha: pr\.head\.sha, comments: prComments \}\) : null/)   // #5129
  assert.equal((yml.match(/fallback while main's scripts don't have it yet \(the job checks out the default branch\); remove once on main/g) || []).length, 4)
  assert.match(yml, /reviewRunning: typeof isReviewRunning === 'function' \? isReviewRunning\(checkRuns\) : false/)   // #5634
})

// ---- #5634: a running build review of the head holds a merge ----
import { isReviewRunning } from './pr-merge-gate.mjs'

test('5634 T6: owner ok + go on head + CI green + review running → hold review-running (main, epic, v1)', () => {
  const toMain = (o = {}) => leaf({ headRef: 'work-7', headSha: '7dad23dd00', headReview: { kind: 'other' }, files: ['scripts/x.mjs'], ...o })
  const toEpic = (o = {}) => leaf({ baseRef: 'epic/9-x', headRef: 'work-7', labels: ['build:approved'], headReview: { kind: 'other' }, files: ['scripts/x.mjs'], ...o })
  for (const f of [toMain, toEpic]) {
    const r = f({ reviewRunning: true })
    assert.equal(r.merge, false)
    assert.equal(r.code, 'review-running')
    assert.equal(f().merge, true)
  }
  assert.match(toMain({ reviewRunning: true }).reason, /7dad23dd is still running/)
  const v = v1({ headRef: 'work-7', reviewRunning: true })
  assert.equal(v.merge, false)
  assert.equal(v.code, 'review-running')
  assert.equal(v1({ headRef: 'work-7' }).merge, true)
})

test('5634 T6: pocs-only into main with ok merges while a review runs; without ok it holds', () => {
  const poc = (o) => leaf({ headRef: 'work-7', files: ['pocs/x/app/pages/index.vue'], reviewRunning: true, ...o })
  assert.equal(poc({}).merge, true)
  const r = poc({ go: { go: false }, headReview: { kind: 'other' } })
  assert.equal(r.merge, false)
  assert.equal(r.code, 'review-running')
})

test('5634 T6: an earlier hold keeps its code; a non-work head is not held', () => {
  assert.equal(leaf({ go: { go: false }, files: ['scripts/x.mjs'], reviewRunning: true }).code, 'no-ok')
  assert.equal(leaf({ red: true, reviewRunning: true }).code, 'red')
  assert.equal(leaf({ ciGate: 'pending', reviewRunning: true }).code, 'ci-pending')
  assert.equal(leaf({ baseRef: 'epic/9-x', labels: ['build:approved'], headReview: { kind: 'pending' }, reviewRunning: true }).code, 'head-unreviewed')
  assert.equal(leaf({ headRef: 'changeset-release/main', files: ['packages/a/package.json'], reviewRunning: true }).merge, true)
})

test('5634 T7: replays #5581 — go 20:53:05, review still running at 20:53:33 → hold; then no-go → no merge', () => {
  const sha = '7dad23dd1111'
  const goVerdict = { user: { login: 'app[bot]', type: 'Bot' }, created_at: '2026-12-10T20:53:05Z', body: `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:go -->\n\n✅ go` }
  const noGo = { user: { login: 'app[bot]', type: 'Bot' }, created_at: '2026-12-10T20:54:02Z', body: `<!-- build-review-sha:${sha} -->\n<!-- build-review-verdict:no-go -->\n\n🔴 **Build sent back**` }
  const okC = c('ok', '2026-12-10T20:40:00Z')
  const go = goFor([okC], [k('2026-12-10T20:30:00Z')])
  assert.equal(go.go, true)
  const at = (comments) => ({ comments, headReview: reviewState({ comments, headSha: sha, bots }) })
  const running = [{ name: 'Build review', app: { slug: 'nuxt-harness' }, status: 'in_progress', started_at: '2026-12-10T20:52:40Z' }]
  const s1 = at([okC, goVerdict])
  assert.equal(s1.headReview.kind, 'other')
  const r1 = leaf({ headRef: 'work-7', headSha: sha, go, headReview: s1.headReview, files: ['scripts/x.mjs'], reviewRunning: isReviewRunning(running, Date.parse('2026-12-10T20:53:33Z')) })
  assert.equal(r1.merge, false)
  assert.equal(r1.code, 'review-running')
  const done = [{ ...running[0], status: 'completed', conclusion: 'success', completed_at: '2026-12-10T20:54:03Z' }]
  const s2 = at([okC, goVerdict, noGo])
  const r2 = leaf({ headRef: 'work-7', headSha: sha, go, headReview: s2.headReview, files: ['scripts/x.mjs'], reviewRunning: isReviewRunning(done, Date.parse('2026-12-10T20:54:10Z')) })
  assert.equal(r2.merge, false)
})
