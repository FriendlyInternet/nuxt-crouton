import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runV1, v1OffSwitch, publishMergeDecision } from './v1-merge-io.mjs'

const mk = (over = {}) => {
  const calls = { graphql: [], create: [], update: [], merge: [], comments: [], labels: [], info: [] }
  const github = {
    graphql: (async (q) => { calls.graphql.push(q); if (over.graphqlError) throw over.graphqlError }),
    paginate: (async () => over.files || [{ filename: 'apps/x/a.vue' }]),
    rest: {
      pulls: { listFiles: {}, merge: (async (a) => { calls.merge.push(a) }) },
      checks: { create: (async (a) => { calls.create.push(a) }), update: (async (a) => { calls.update.push(a) }) },
      issues: { createComment: (async (a) => { calls.comments.push(a) }), addLabels: (async (a) => { calls.labels.push(a) }) },
    },
  }
  const core = { info: (msg) => { calls.info.push(msg) }, warning: () => {} }
  return { github, core, calls }
}
const pr = (o = {}) => ({ node_id: 'N', draft: false, user: { login: 'nuxt-harness[bot]' }, base: { ref: 'epic/1--v1-x' }, head: { ref: 'work-5', sha: 'abc' }, labels: [], auto_merge: null, html_url: 'u', body: '', ...o })
const base = (m, p, extra = {}) => ({ github: m.github, core: m.core, owner: 'o', repo: 'r', env: { APP_SLUG: 'app' }, pr: p, pull_number: 5,
  go: { go: false }, prComments: [], rawRuns: [], red: false, checkState: 'success', BOTS: ['nuxt-harness[bot]'], reviewState: () => ({ kind: 'pending' }), ...extra })

test('approved: writes the check and enables auto-merge', async () => {
    const m = mk()
    const { answer: a, auto } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
    assert.equal(a.code, 'merge')
    assert.equal(m.calls.create[0].conclusion, 'success')
    assert.match(m.calls.graphql[0], /enablePullRequestAutoMerge/)
    assert.equal(auto, 'armed')
  })
test('no-review: check in_progress, no auto-merge call needed to merge', async () => {
    const m = mk()
    const { answer: a } = await runV1(base(m, pr()))
    assert.equal(a.code, 'no-review')
    assert.equal(m.calls.create[0].status, 'in_progress')
    assert.equal(m.calls.merge.length, 0)
  })
test('clean status refusal + canMergeNow: merges once', async () => {
    const m = mk({ graphqlError: new Error('Pull request is in clean status') })
    const { answer: a, auto } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
    assert.equal(a.merge, true)
    assert.equal(m.calls.merge.length, 1)
    assert.equal(auto, 'merged')
  })
test('#6119 T1: unstable status refusal + answer merge + CI Gate success + nothing red: merges once', async () => {
    const m = mk({ graphqlError: new Error('Pull request is in unstable status') })
    const { answer: a, auto } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }), checkState: 'success', red: false }))
    assert.equal(a.merge, true)
    assert.equal(m.calls.merge.length, 1)
    assert.equal(auto, 'merged')
  })
// guard (ticket T2): unstable refusal never merges without a green CI Gate
test('#6119 guard: unstable status refusal with CI Gate pending, or anything red, never merges', async () => {
    for (const extra of [{ checkState: 'pending' }, { red: true }]) {
      const m = mk({ graphqlError: new Error('Pull request is in unstable status') })
      const { auto } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }), ...extra }))
      assert.equal(m.calls.merge.length, 0, JSON.stringify(extra))
      assert.deepEqual(auto, { notEnabled: 'Pull request is in unstable status' }, JSON.stringify(extra))
    }
  })
test('#5129: a non-clean refusal reports { notEnabled: <message> }; a failed clean merge reports merge-failed', async () => {
    const m = mk({ graphqlError: new Error('Auto merge is not allowed for this repository') })
    const { answer: a, auto, reviewSt } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
    assert.equal(a.merge, true)
    assert.deepEqual(auto, { notEnabled: 'Auto merge is not allowed for this repository' })
    assert.deepEqual(reviewSt, { kind: 'other' })
    assert.equal(m.calls.merge.length, 0)
    const f = mk({ graphqlError: new Error('Pull request is in clean status') })
    f.github.rest.pulls.merge = async () => { throw Object.assign(new Error('Merge conflict'), { status: 409 }) }
    const r = await runV1(base(f, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
    assert.equal(r.auto, 'merge-failed')
  })
test('#5000: workflow file + build:approved → merge answer, no hold label, no hold note', async () => {
    const m = mk({ files: [{ filename: '.github/workflows/x.yml' }] })
    const { answer: a } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
    assert.equal(a.code, 'merge')
    assert.equal(m.calls.create[0].conclusion, 'success')
    assert.equal(m.calls.labels.length, 0)
    assert.equal(m.calls.comments.length, 0)
})

// #3845: the real REST `auto_merge` shape (enabled_by + merge_method, no timestamp)
const ARMED = { enabled_by: { login: 'nuxt-harness[bot]' }, merge_method: 'merge' }

test('armed + merge answer: no graphql/merge call, logs auto-merge already armed', async () => {
  const m = mk()
  const { answer: a, auto } = await runV1(base(m, pr({ auto_merge: ARMED, labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
  assert.equal(a.code, 'merge')
  assert.equal(auto, 'none')
  assert.equal(m.calls.graphql.length, 0)
  assert.equal(m.calls.merge.length, 0)
  assert.ok(m.calls.info.some(s => /already armed \(by nuxt-harness\[bot\]\).*GitHub merges/.test(s)), m.calls.info.join('\n'))
})

test('armed + owner ok after final hold → merge answer, nothing extra', async () => {
  const m = mk()
  const { answer: a } = await runV1(base(m, pr({ auto_merge: ARMED }), { go: { go: true, approvedAt: '2026-01-02' }, reviewState: () => ({ kind: 'final', at: '2026-01-01' }) }))
  assert.equal(a.code, 'merge')
  assert.equal(a.reason, 'owner ok after final hold')
  assert.equal(m.calls.create[0].conclusion, 'success')
  assert.equal(m.calls.graphql.length, 0)
  assert.equal(m.calls.merge.length, 0)
  assert.ok(m.calls.info.some(s => /already armed/.test(s)))
})

test('armed + hold (no-review): logs waiting, no graphql', async () => {
  const m = mk()
  const { answer: a, auto } = await runV1(base(m, pr({ auto_merge: ARMED })))
  assert.equal(a.code, 'no-review')
  assert.equal(auto, 'none')
  assert.equal(m.calls.graphql.length, 0)
  assert.ok(m.calls.info.some(s => /auto-merge armed; waits on Merge decision \(no-review\)/.test(s)), m.calls.info.join('\n'))
})

test('armed with no enabled_by: logs by ?', async () => {
  const m = mk()
  await runV1(base(m, pr({ auto_merge: { merge_method: 'merge' }, labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }) }))
  assert.ok(m.calls.info.some(s => /already armed \(by \?\)/.test(s)), m.calls.info.join('\n'))
})

test('disables auto-merge', async () => {
    const m = mk()
    await v1OffSwitch({ github: m.github, core: m.core, pr: pr({ auto_merge: { x: 1 } }), pull_number: 5 })
    assert.match(m.calls.graphql[0], /disablePullRequestAutoMerge/)
})

test('owner ok before a final hold → owner-held + ok-again note once', async () => {
  const m = mk()
  const { answer: a } = await runV1(base(m, pr(), { go: { go: true, approvedAt: '2026-11-07T11:00:00Z' }, reviewState: () => ({ kind: 'final', at: '2026-11-07T12:00:53Z' }) }))
  assert.equal(a.code, 'owner-held')
  assert.equal(m.calls.create[0].output.title, 'held: waiting for your ok')
  assert.equal(m.calls.comments.length, 1)
  assert.match(m.calls.comments[0].body ?? String(m.calls.comments[0]), /build-ok-waiting:ok-again:abc/)
})

// #4880 S14: GitHub returns `conclusion: null` for a held run; the payload has none — that is still the same answer.
test('an unchanged held Merge decision is not rewritten; a different title is', async () => {
  const held = { id: 9, name: 'Merge decision', app: { slug: 'app' }, status: 'in_progress', conclusion: null, output: { title: 'held: waiting for your ok' } }
  const answer = { merge: false, code: 'owner-held', reason: 'held for the owner' }
  const m = mk()
  const same = await publishMergeDecision({ github: m.github, owner: 'o', repo: 'r', pr: pr(), rawRuns: [held], appSlug: 'app', answer })
  assert.equal(same, 'same')
  assert.equal(m.calls.update.length + m.calls.create.length, 0)
  const n = mk()
  const upd = await publishMergeDecision({ github: n.github, owner: 'o', repo: 'r', pr: pr(), rawRuns: [{ ...held, output: { title: 'waiting: no-review' } }], appSlug: 'app', answer })
  assert.equal(upd, 'updated')
  assert.equal(n.calls.update.length, 1)
})

// covers: T12 (#5634) — a running "Build review" holds the v1 answer
test('5634 T12: build:approved + running Build review → review-running, Merge decision in_progress, no merge', async () => {
  const m = mk({ graphqlError: new Error('Pull request is in clean status') })
  const running = { name: 'Build review', app: { slug: 'nuxt-harness' }, status: 'in_progress', started_at: new Date(Date.now() - 60_000).toISOString() }
  const { answer: a } = await runV1(base(m, pr({ labels: [{ name: 'build:approved' }] }), { reviewState: () => ({ kind: 'other' }), rawRuns: [running] }))
  assert.equal(a.code, 'review-running')
  assert.equal(m.calls.create[0].status, 'in_progress')
  assert.equal(m.calls.create[0].output.title, 'waiting: review-running')
  assert.equal(m.calls.merge.length, 0)
})
