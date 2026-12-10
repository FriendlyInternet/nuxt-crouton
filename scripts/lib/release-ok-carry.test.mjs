/** #5127 — the owner's ok on the Version Packages PR survives a rebuild when the release is unchanged. node --test scripts/lib/release-ok-carry.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sameRelease, approvedHead, carryReleaseOk } from './release-ok-carry.mjs'

const fixture = JSON.parse(readFileSync(new URL('./__fixtures__/release-force-pushes-5111.json', import.meta.url), 'utf8'))
const EV = fixture.nodes
const HEAD = fixture.headRefOid
const APPROVED = '27e2d4d762d537c384052fd032550d6071849597'

const files = (over = {}) => [
  { filename: 'packages/a/CHANGELOG.md', status: 'modified', patch: '@@ +1.2.0' },
  { filename: 'packages/a/package.json', status: 'modified', patch: '-1.1.0\n+1.2.0' },
  { filename: 'pnpm-lock.yaml', status: 'modified', patch: over.lock ?? 'lock-a' },
]

// covers: T1
test('sameRelease: identical lists → true', () => {
  assert.equal(sameRelease(files(), files()), true)
})

// covers: T1
test('sameRelease: only the pnpm-lock.yaml patch differs → true', () => {
  assert.equal(sameRelease(files(), files({ lock: 'lock-b' })), true)
})

// covers: T1
test('sameRelease: a changelog patch differs → false', () => {
  const b = files(); b[0] = { ...b[0], patch: '@@ +1.3.0' }
  assert.equal(sameRelease(files(), b), false)
})

// covers: T1
test('sameRelease: an extra file → false', () => {
  assert.equal(sameRelease(files(), [...files(), { filename: 'x.md', status: 'added', patch: '+x' }]), false)
})

// covers: T1
test('sameRelease: a file without a patch → false', () => {
  const a = files(); delete a[1].patch
  const b = files(); delete b[1].patch
  assert.equal(sameRelease(a, b), false)
})

// covers: T1
test('approvedHead on the #5111 fixture: ok at 11:00 → the head before the 11:30 rebuild', () => {
  assert.equal(approvedHead(EV, '2026-12-10T11:00:00Z'), APPROVED)
  assert.equal(APPROVED, EV[1].afterCommit.oid)
})

// covers: T1
test('approvedHead: ok before the first event → that event\'s beforeCommit', () => {
  assert.equal(approvedHead(EV, '2026-12-10T10:00:00Z'), '5288b204e5dcc31d24432b7bb3511d5c3d883e81')
})

// covers: T1
test('approvedHead: ok after the last event → the current head', () => {
  assert.equal(approvedHead(EV, '2026-12-10T12:00:00Z'), HEAD)
})

// covers: T1
test('approvedHead: no events → null', () => {
  assert.equal(approvedHead([], '2026-12-10T11:00:00Z'), null)
})

// covers: T1
test('approvedHead: the chosen event has beforeCommit null → null', () => {
  assert.equal(approvedHead([{ createdAt: '2026-12-10T11:30:00Z', beforeCommit: null, afterCommit: { oid: 'x' } }], '2026-12-10T11:00:00Z'), null)
})

// ── carryReleaseOk with a stub github ──────────────────────────────────────
const REVISED = { go: false, code: 'revised', reason: 'a commit landed after the approval — needs a fresh ok', approvedAt: '2026-12-10T11:00:00Z', commit: HEAD }
const ONE = [{ sha: HEAD, parents: [{}] }]

function stub({ pages = [EV], filesBySha = {}, throwOn = null } = {}) {
  const calls = { graphql: 0, getCommit: 0, createComment: 0, bodies: [] }
  const github = {
    async graphql(_q, { after }) {
      calls.graphql++
      const i = after ? Number(after) : 0
      return { repository: { pullRequest: { timelineItems: { pageInfo: { hasNextPage: i + 1 < pages.length, endCursor: String(i + 1) }, nodes: pages[i] } } } }
    },
    rest: {
      repos: {
        async getCommit({ ref, per_page, page }) {
          calls.getCommit++
          if (throwOn === 'getCommit') throw new Error('boom')
          const all = filesBySha[ref] || []
          return { data: { files: all.slice((page - 1) * per_page, page * per_page) } }
        },
      },
      issues: { async createComment({ body }) { calls.createComment++; calls.bodies.push(body); return {} } },
    },
  }
  return { github, calls }
}
const base = (github, over = {}) => ({ github, owner: 'o', repo: 'r', pull_number: 5111, headRef: 'changeset-release/main', headSha: HEAD, commits: ONE, comments: [], go: REVISED, ...over })

// covers: T1
test('carryReleaseOk: a non-release head → the same go, no API calls', async () => {
  const { github, calls } = stub()
  const out = await carryReleaseOk(base(github, { headRef: 'work-1' }))
  assert.equal(out, REVISED)
  assert.equal(calls.graphql + calls.getCommit + calls.createComment, 0)
})

// covers: T1
test('carryReleaseOk: release head + revised but two commits → unchanged, no reads', async () => {
  const { github, calls } = stub()
  const out = await carryReleaseOk(base(github, { commits: [...ONE, { sha: 'b', parents: [{}] }] }))
  assert.equal(out, REVISED)
  assert.equal(calls.graphql, 0)
  assert.equal(calls.getCommit, 0)
})

// covers: T1
test('carryReleaseOk: one commit + same release → carried, one note', async () => {
  const { github, calls } = stub({ filesBySha: { [APPROVED]: files(), [HEAD]: files({ lock: 'lock-b' }) } })
  const out = await carryReleaseOk(base(github))
  assert.equal(out.go, true)
  assert.equal(out.carried, true)
  assert.equal(out.code, undefined)
  assert.equal(calls.createComment, 1)
  assert.ok(calls.bodies[0].startsWith('<!-- pipeline-note -->\n<!-- ok-carried:2026-12-10T11:00:00Z:' + HEAD + ' -->'))
  assert.ok(!calls.bodies[0].includes('@'), 'no @mention')
})

// covers: T1
test('carryReleaseOk: a different release → unchanged', async () => {
  const b = files(); b[1] = { ...b[1], patch: '-1.1.0\n+1.3.0' }
  const { github, calls } = stub({ filesBySha: { [APPROVED]: files(), [HEAD]: b } })
  assert.equal(await carryReleaseOk(base(github)), REVISED)
  assert.equal(calls.createComment, 0)
})

// covers: T1
test('carryReleaseOk: events over two pages, approved head on page 2 → carried', async () => {
  const { github, calls } = stub({ pages: [[EV[0]], [EV[1], EV[2]]], filesBySha: { [APPROVED]: files(), [HEAD]: files() } })
  const out = await carryReleaseOk(base(github))
  assert.equal(out.carried, true)
  assert.equal(calls.graphql, 2)
})

// covers: T1
test('carryReleaseOk: getCommit throws → unchanged', async () => {
  const { github } = stub({ throwOn: 'getCommit' })
  assert.equal(await carryReleaseOk(base(github)), REVISED)
})

// covers: T1
test('carryReleaseOk: ok before the first rebuild (one event after it) + files match → carried', async () => {
  const before = 'aaaa000000000000000000000000000000000000'
  const ev = [{ createdAt: '2026-12-10T11:30:37Z', beforeCommit: { oid: before }, afterCommit: { oid: HEAD } }]
  const { github } = stub({ pages: [ev], filesBySha: { [before]: files(), [HEAD]: files() } })
  assert.equal((await carryReleaseOk(base(github))).carried, true)
})

// covers: T1
test('carryReleaseOk: no events + files match → unchanged', async () => {
  const { github } = stub({ pages: [[]], filesBySha: { [APPROVED]: files(), [HEAD]: files() } })
  assert.equal(await carryReleaseOk(base(github)), REVISED)
})

// covers: T1
test('carryReleaseOk: approved head equals the current head → unchanged', async () => {
  // ok at 12:00 is after the last rebuild, so the approved head is the current head
  const go = { ...REVISED, approvedAt: '2026-12-10T12:00:00Z' }
  const { github, calls } = stub({ filesBySha: { [HEAD]: files() } })
  assert.equal(await carryReleaseOk(base(github, { go })), go)
  assert.equal(calls.getCommit, 0)
})

// covers: T1
test('carryReleaseOk: 150 files over two pages are read in full; a difference only in file #120 → unchanged', async () => {
  const many = (tweak) => Array.from({ length: 150 }, (_, i) => ({ filename: `f${i}.md`, status: 'modified', patch: tweak && i === 119 ? 'changed' : `p${i}` }))
  const same = stub({ filesBySha: { [APPROVED]: many(), [HEAD]: many() } })
  assert.equal((await carryReleaseOk(base(same.github))).carried, true)
  assert.equal(same.calls.getCommit, 4, '2 pages per commit')
  const diff = stub({ filesBySha: { [APPROVED]: many(), [HEAD]: many(true) } })
  assert.equal(await carryReleaseOk(base(diff.github)), REVISED)
})

// covers: T1
test('carryReleaseOk: the ok-carried marker is already on the PR → carried, no second note', async () => {
  const { github, calls } = stub({ filesBySha: { [APPROVED]: files(), [HEAD]: files() } })
  const comments = [{ body: `<!-- pipeline-note -->\n<!-- ok-carried:2026-12-10T11:00:00Z:${HEAD} -->\nold` }]
  assert.equal((await carryReleaseOk(base(github, { comments }))).carried, true)
  assert.equal(calls.createComment, 0)
})
