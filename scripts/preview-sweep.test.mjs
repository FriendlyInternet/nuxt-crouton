import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewPr, previewBucketPr, planSweep, runSweep, BUCKET_CALL_CAP } from './preview-sweep.mjs'

test('previewPr reads the PR number from preview names only', () => {
  assert.equal(previewPr('velo-pr4137'), 4137)
  assert.equal(previewPr('velo-pr4137-collab'), 4137)
  assert.equal(previewPr('velo-pr4137-db'), 4137)
  assert.equal(previewPr('velo-pr4137-collab-db'), 4137)
  assert.equal(previewPr('crouton-builder-pr2300-kv'), 2300)
  // never a real app's resource
  for (const n of ['velo', 'velo-staging', 'velo-db', 'velo-staging-db', 'kassa-kv', 'pr12', 'velo-pr12x', 'velo-pr-db', 'velo-pr12-db-backup', 'express-prod-db'])
    assert.equal(previewPr(n), null, n)
})

const found = {
  workers: ['velo', 'velo-staging', 'velo-pr10', 'velo-pr11', 'velo-pr11-collab'],
  d1: ['velo-db', 'velo-pr10-db', 'velo-pr11-db', 'velo-pr11-collab-db'],
  kv: [{ title: 'velo-kv', id: 'a' }, { title: 'velo-pr10-kv', id: 'b' }, { title: 'velo-pr11-kv', id: 'c' }],
}

test('planSweep deletes previews of PRs that are no longer open, and nothing else', () => {
  const plan = planSweep({ ...found, openPrs: [10] })
  assert.deepEqual(plan.workers, ['velo-pr11', 'velo-pr11-collab'])
  assert.deepEqual(plan.d1, ['velo-pr11-db', 'velo-pr11-collab-db'])
  assert.deepEqual(plan.kv, [{ title: 'velo-pr11-kv', id: 'c' }])
})

// PRs #3177, #3610, #3613, #3767: closed while in conflict, so GitHub never started their own
// "on PR close" run. Any later PR close must clean them up — the sweep does not look at which PR closed.
test('planSweep picks up a PR whose own close event never fired', () => {
  const plan = planSweep({ workers: ['kassa-pr3767'], d1: ['kassa-pr3767-db'], kv: [], openPrs: [4212] })
  assert.deepEqual(plan.workers, ['kassa-pr3767'])
  assert.deepEqual(plan.d1, ['kassa-pr3767-db'])
})

const world = ({ open = [10], failDelete = [], stays = [] } = {}) => {
  let state = structuredClone(found)
  const deleted = []
  const del = kind => async (x) => {
    const name = x.title ?? x
    if (failDelete.includes(name)) throw new Error('boom')
    deleted.push(name)
    if (stays.includes(name)) return
    state[kind] = state[kind].filter(y => (y.title ?? y) !== name)
  }
  const io = {
    listOpenPrs: async () => open,
    listWorkers: async () => state.workers,
    listD1: async () => state.d1,
    listKv: async () => state.kv,
    deleteWorker: del('workers'), deleteD1: del('d1'), deleteKv: del('kv'),
    listR2: async () => [],
    listR2Objects: async () => [],
    deleteR2Objects: async () => {},
    deleteR2Bucket: async () => {},
  }
  const log = []
  return { io, deleted, log, logger: { info: m => log.push(m), error: m => log.push(`ERR ${m}`) } }
}

test('runSweep deletes the plan and reports ok when nothing is left', async () => {
  const w = world()
  const r = await runSweep(w.io, w.logger)
  assert.equal(r.ok, true)
  assert.deepEqual(w.deleted.sort(), ['velo-pr11', 'velo-pr11-collab', 'velo-pr11-collab-db', 'velo-pr11-db', 'velo-pr11-kv'])
  assert.deepEqual(r.left, [])
})

// The old step printed "✓ d1 <name>" from `… | tail -1 && echo ✓`: tail always succeeds, so a
// failed delete read as done. The sweep looks again instead of trusting any exit code.
test('runSweep is not ok and names what is still there when a delete fails or does nothing', async () => {
  const w = world({ failDelete: ['velo-pr11-db'], stays: ['velo-pr11-kv'] })
  const r = await runSweep(w.io, w.logger)
  assert.equal(r.ok, false)
  assert.deepEqual(r.left.sort(), ['velo-pr11-db', 'velo-pr11-kv'])
  assert.ok(w.log.some(m => m.startsWith('ERR') && m.includes('velo-pr11-db')))
})

test('runSweep deletes nothing when the open PR list cannot be read', async () => {
  const w = world()
  w.io.listOpenPrs = async () => { throw new Error('rate limited') }
  await assert.rejects(runSweep(w.io, w.logger), /rate limited/)
  assert.deepEqual(w.deleted, [])
})

// ── file buckets (#5920) ────────────────────────────────────────────────────────────────────────

// A fake R2: buckets map to pages of keys. Every bucket call is recorded in order.
const r2World = ({ buckets = {}, open = [], failEmpty = [], failDelete = [], stays = [], neverEmpty = [] } = {}) => {
  const pages = structuredClone(buckets)
  const calls = []
  const w = world({ open })
  w.calls = calls
  Object.assign(w.io, {
    listWorkers: async () => [], listD1: async () => [], listKv: async () => [],
    listR2: async () => Object.keys(pages),
    listR2Objects: async (b) => {
      calls.push(['list', b])
      if (neverEmpty.includes(b)) return ['k']
      return pages[b]?.[0] ?? []
    },
    deleteR2Objects: async (b, keys) => {
      calls.push(['objects', b, keys])
      if (failEmpty.includes(b)) throw new Error('success:false: bulk delete refused')
      if (!neverEmpty.includes(b)) pages[b].shift()
    },
    deleteR2Bucket: async (b) => {
      calls.push(['bucket', b])
      if (failDelete.includes(b)) throw new Error('boom')
      if (!stays.includes(b)) delete pages[b]
    },
  })
  return w
}

test('T1 — only <app>-pr<N>-blob of a closed PR is planned and deleted', async () => {
  assert.equal(previewBucketPr('velo-pr11-blob'), 11)
  for (const n of ['velo-blob', 'velo-staging-blob', 'velo-pr11-blob-backup', 'velo-pr11', 'velo-pr11-db', 'velo-pr11-kv', 'velo-pr11-collab-blob'])
    assert.equal(previewBucketPr(n), null, n)
  const names = ['velo-pr11-blob', 'velo-pr10-blob', 'velo-blob', 'velo-staging-blob', 'velo-pr11-blob-backup', 'velo-pr11', 'velo-pr11-db', 'velo-pr11-kv', 'velo-pr11-collab-blob']
  assert.deepEqual(planSweep({ r2: names, openPrs: [10] }).r2, ['velo-pr11-blob'])
  const w = r2World({ open: [10], buckets: Object.fromEntries(names.map(n => [n, []])) })
  const r = await runSweep(w.io, w.logger)
  assert.deepEqual(w.calls.filter(c => c[0] === 'bucket').map(c => c[1]), ['velo-pr11-blob'])
  assert.deepEqual(r.deleted, ['velo-pr11-blob'])
  assert.equal(r.ok, true)
})

test('T2 — a bucket is emptied page by page with keys unchanged, then deleted', async () => {
  const w = r2World({ buckets: { 'velo-pr7-blob': [['a b/c#d.png', 'x'], ['y']] } })
  const r = await runSweep(w.io, w.logger)
  assert.deepEqual(w.calls, [
    ['list', 'velo-pr7-blob'], ['objects', 'velo-pr7-blob', ['a b/c#d.png', 'x']],
    ['list', 'velo-pr7-blob'], ['objects', 'velo-pr7-blob', ['y']],
    ['list', 'velo-pr7-blob'], ['bucket', 'velo-pr7-blob'],
  ])
  assert.equal(r.ok, true)
  assert.deepEqual(r.deleted, ['velo-pr7-blob'])
})

test('T2 — a refused bulk delete leaves the bucket, is not ok and names it', async () => {
  const w = r2World({ buckets: { 'velo-pr7-blob': [['a']] }, failEmpty: ['velo-pr7-blob'] })
  const r = await runSweep(w.io, w.logger)
  assert.ok(!w.calls.some(c => c[0] === 'bucket'))
  assert.equal(r.ok, false)
  assert.deepEqual(r.left, ['velo-pr7-blob'])
  assert.ok(w.log.some(m => m.startsWith('ERR') && m.includes('emptying velo-pr7-blob failed')))
})

test('T3 — a bucket delete that fails and leaves it is named and not ok', async () => {
  const w = r2World({ buckets: { 'velo-pr7-blob': [] }, failDelete: ['velo-pr7-blob'], stays: ['velo-pr7-blob'] })
  const r = await runSweep(w.io, w.logger)
  assert.equal(r.ok, false)
  assert.deepEqual(r.left, ['velo-pr7-blob'])
  assert.ok(w.log.some(m => m.startsWith('ERR') && m.includes('velo-pr7-blob')))
})

test('T4 — bucket work stops at the call cap; the rest wait and the run is ok', async () => {
  assert.equal(BUCKET_CALL_CAP, 200)
  const buckets = {}
  for (let pr = 159; pr >= 100; pr--) buckets[`velo-pr${pr}-blob`] = [[`f${pr}`]]
  const w = r2World({ buckets })
  const r = await runSweep(w.io, w.logger)
  assert.ok(w.calls.length <= 200, String(w.calls.length))
  const expected = Array.from({ length: 50 }, (_, i) => `velo-pr${100 + i}-blob`)
  assert.deepEqual(r.deleted, expected)
  assert.equal(r.waiting.length, 10)
  assert.ok(w.log.some(m => /10 bucket\(s\) wait/.test(m)))
  assert.equal(r.ok, true)
})

test('T4 — a bucket that never runs empty stops at the cap and waits', async () => {
  const w = r2World({ buckets: { 'velo-pr7-blob': [] }, neverEmpty: ['velo-pr7-blob'] })
  const r = await runSweep(w.io, w.logger)
  assert.equal(w.calls.length, 200)
  assert.deepEqual(r.waiting, ['velo-pr7-blob'])
  assert.deepEqual(r.left, [])
  assert.equal(r.ok, true)
})

test('T5 — a failed bucket listing stops the run before anything is deleted', async () => {
  const w = world()
  w.io.listR2 = async () => { throw new Error('no bucket list') }
  await assert.rejects(runSweep(w.io, w.logger), /no bucket list/)
  assert.deepEqual(w.deleted, [])
})

test('runSweep with nothing to delete says so and is ok', async () => {
  const w = world({ open: [10, 11] })
  const r = await runSweep(w.io, w.logger)
  assert.equal(r.ok, true)
  assert.deepEqual(w.deleted, [])
  assert.ok(w.log.some(m => /nothing to delete/.test(m)))
})
