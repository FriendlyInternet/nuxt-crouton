/** #3881 — `/fresh-branch` sets an epic's stale branch aside. node --test scripts/fresh-epic-branch.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideFreshBranch, collectBranches, branchesFromRefs, summarizeAhead, renderReport, decisionsBody, runFreshBranch } from './fresh-epic-branch.mjs'

const line = b => `Body.\n\n<!-- pipeline: epic=9 depth=1 epic_branch=${b} -->`
const err404 = () => Object.assign(new Error('Not Found'), { status: 404 })

/**
 * A fake GitHub that records every call. `refs` is the set of refs that exist (`heads/<name>`);
 * createRef adds one, deleteRef removes one. `createError` makes createRef throw; `deleteError` /
 * `rollbackError` make deleteRef throw for the old branch / the archive copy; `deleteNoop` makes the
 * delete of the old branch answer without removing it. `shas` maps a ref to its commit sha.
 */
function world({ number = 9, epic = {}, subs = {}, perm = 'admin', prsBase = [], prsHead = [], refs = ['heads/epic/9-x'], shas = {}, compare = { ahead_by: 0, commits: [] }, createError = null, deleteError = null, rollbackError = null, deleteNoop = false, compareError = null } = {}) {
  const calls = []
  const comments = []
  const live = new Set(refs)
  const shaOf = {}
  const rec = (name, fn) => async (args) => { calls.push({ name, args }); return fn(args) }
  const pullsList = rec('pulls.list', a => ({ data: a.base ? prsBase : prsHead }))
  const github = {
    rest: {
      issues: {
        get: rec('issues.get', () => ({ data: { number, state: 'open', body: line('epic/9-x'), ...epic } })),
        createComment: rec('issues.createComment', a => { comments.push(a.body); return { data: {} } }),
        update: rec('issues.update', () => ({ data: {} })),
      },
      repos: {
        getCollaboratorPermissionLevel: rec('repos.getCollaboratorPermissionLevel', () => ({ data: { permission: perm } })),
        compareCommitsWithBasehead: rec('repos.compareCommitsWithBasehead', () => { if (compareError) throw new Error(compareError); return { data: compare } }),
      },
      pulls: { list: pullsList },
      git: {
        getRef: rec('git.getRef', ({ ref }) => {
          if (!live.has(ref)) throw err404()
          return { data: { ref: `refs/${ref}`, object: { sha: shaOf[ref] || shas[ref] || 'abc1234' } } }
        }),
        createRef: rec('git.createRef', ({ ref, sha }) => {
          if (createError) throw createError
          const short = ref.replace(/^refs\//, '')
          live.add(short)
          shaOf[short] = sha
          return { data: { ref } }
        }),
        updateRef: rec('git.updateRef', () => ({})),
        deleteRef: rec('git.deleteRef', ({ ref }) => {
          const isArchive = ref.startsWith('heads/archive/')
          if (!isArchive && deleteError) throw deleteError
          if (isArchive && rollbackError) throw rollbackError
          if (!isArchive && deleteNoop) return {}
          live.delete(ref)
          return {}
        }),
        listMatchingRefs: rec('git.listMatchingRefs', ({ ref }) => ({
          data: [...live].filter(r => r.startsWith(ref)).map(r => ({ ref: `refs/${r}`, object: { sha: shas[r] || 'abc1234' } })),
        })),
      },
    },
    paginate: async (route, args) => {
      if (typeof route === 'function') return (await route(args)).data
      calls.push({ name: 'sub_issues', args })
      return subs[args.issue_number] || []
    },
    request: async (route, args) => { calls.push({ name: 'request', route, args }); return { status: 201 } },
  }
  const log = []
  const core = { info: m => log.push(m), warning: m => log.push(m), setFailed: m => log.push(`FAILED ${m}`) }
  const context = { payload: { issue: { number }, comment: { user: { login: 'owner' } } }, repo: { owner: 'o', repo: 'r' }, serverUrl: 'https://github.com', runId: 1 }
  const run = () => runFreshBranch({ github, context, core, now: () => new Date('2026-11-13T12:00:00Z') })
  return { run, calls, comments, log, live }
}

/** The move writes (copy + delete); any `request` call (the old rename endpoint) counts too. */
const renames = w => w.calls.filter(c => ['request', 'git.createRef', 'git.deleteRef'].includes(c.name))
const creates = w => w.calls.filter(c => c.name === 'git.createRef')
const deletes = w => w.calls.filter(c => c.name === 'git.deleteRef')
const writes = w => w.calls.filter(c => ['issues.update', 'git.updateRef'].includes(c.name))
/** Exactly one copy of `branch` to archive/ at `sha` and one delete of `branch`, no rename request. */
function assertMoved(w, branch, sha = 'abc1234') {
  assert.equal(w.calls.filter(c => c.name === 'request').length, 0)
  const c = creates(w)
  assert.equal(c.length, 1)
  assert.equal(c[0].args.ref, `refs/heads/archive/${branch}`)
  assert.equal(c[0].args.sha, sha)
  const d = deletes(w)
  assert.equal(d.length, 1)
  assert.equal(d[0].args.ref, `heads/${branch}`)
  assert.ok(w.live.has(`heads/archive/${branch}`))
  assert.ok(!w.live.has(`heads/${branch}`))
}
const err403 = () => Object.assign(new Error('Resource not accessible by integration'), { status: 403 })
const TREE_SUBS = {
  9: [{ number: 10, state: 'open', body: line('epic/9-x') }, { number: 11, state: 'open', body: line('epic/9-x') }],
  10: [{ number: 12, state: 'open', body: line('epic/9-x') }],
}

test('(2) epic + children + grandchild on one branch → one copy to archive/ + one delete, nothing else written', async () => {
  const w = world({ subs: TREE_SUBS })
  await w.run()
  assertMoved(w, 'epic/9-x')
  assert.deepEqual(writes(w), [])
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /archive\/epic\/9-x/)
  // the grandchild was read (the tree walk goes past one level)
  assert.ok(w.calls.some(c => c.name === 'sub_issues' && c.args.issue_number === 10))
})

test('(3a) two different branch names in the tree → refused, both named, no rename', async () => {
  const w = world({ subs: { 9: [{ number: 10, state: 'open', body: line('epic/9-x') }, { number: 11, state: 'open', body: line('epic/9-y') }] } })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.match(w.comments[0], /epic\/9-x/)
  assert.match(w.comments[0], /epic\/9-y/)
  assert.match(w.comments[0], /not set aside/)
})

test('(3b) no pipeline line anywhere → refused', async () => {
  const w = world({ epic: { body: 'just prose' }, refs: [], subs: { 9: [{ number: 10, state: 'open', body: 'no line' }] } })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.match(w.comments[0], /epic_branch=/)
})

test('(3c) closed epic → ignored, no comment, no rename', async () => {
  const w = world({ epic: { state: 'closed' }, subs: TREE_SUBS })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.equal(w.comments.length, 0)
  assert.match(w.log.join('\n'), /epic is closed/)
})

test('(3d) no push access → ignored, no comment, no rename', async () => {
  const w = world({ perm: 'read', subs: TREE_SUBS })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.equal(w.comments.length, 0)
  assert.match(w.log.join('\n'), /no push access \(perm=read\)/)
})

test('(4a) an open PR based on the branch → refused and listed', async () => {
  const w = world({ subs: TREE_SUBS, prsBase: [{ number: 41, title: 'child work', html_url: 'u' }] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.match(w.comments[0], /#41/)
  const base = w.calls.find(c => c.name === 'pulls.list' && c.args.base)
  assert.equal(base.args.base, 'epic/9-x')
})

test('(4b) an open PR from the branch into main → refused and listed', async () => {
  const w = world({ subs: TREE_SUBS, prsHead: [{ number: 50, title: 'epic → main', html_url: 'u' }] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.match(w.comments[0], /#50/)
  const head = w.calls.find(c => c.name === 'pulls.list' && c.args.head)
  assert.equal(head.args.head, 'o:epic/9-x')
})

test('(4c) archive/<branch> already exists → refused', async () => {
  const w = world({ subs: TREE_SUBS, refs: ['heads/epic/9-x', 'heads/archive/epic/9-x'] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.match(w.comments[0], /`archive\/epic\/9-x` already exists/)
})

test('(5) the report lists 20 non-merge subjects plus a count; merge commits are left out', () => {
  const commits = [
    ...Array.from({ length: 25 }, (_, i) => ({ sha: `a${i}`.padEnd(40, '0'), parents: [{}], commit: { message: `feat: work ${i}\n\nbody` } })),
    ...Array.from({ length: 3 }, (_, i) => ({ sha: `m${i}`.padEnd(40, '0'), parents: [{}, {}], commit: { message: `Merge branch main ${i}` } })),
  ]
  const ahead = summarizeAhead({ ahead_by: 28, commits, html_url: 'https://github.com/o/r/compare/main...epic/9-x' })
  assert.equal(ahead.subjects.length, 20)
  assert.equal(ahead.more, 5)
  const body = renderReport({ outcome: 'renamed', branch: 'epic/9-x', archive: 'archive/epic/9-x', ahead })
  assert.match(body, /feat: work 0\b/)
  assert.match(body, /feat: work 19\b/)
  assert.doesNotMatch(body, /feat: work 20\b/)
  assert.match(body, /and 5 more/)
  assert.doesNotMatch(body, /Merge branch main/)
  assert.match(body, /compare\/main\.\.\.epic\/9-x/)
})

test('(6a) copy + delete both answer and are confirmed → success comment', async () => {
  const w = world({ subs: TREE_SUBS })
  await w.run()
  assertMoved(w, 'epic/9-x')
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /🔀 \*\*Fresh branch\*\*/)
  assert.match(w.comments[0], /`archive\/epic\/9-x`/)
  assert.match(w.comments[0], /Undo/)
  assert.ok(!w.log.some(m => m.startsWith('FAILED')))
})

test('a refused delete (e.g. 403) → the copy is removed again, failure comment, no success', async () => {
  const w = world({ subs: TREE_SUBS, deleteError: err403() })
  await w.run()
  assert.match(w.comments[0], /not set aside/)
  assert.match(w.comments[0], /403/)
  assert.doesNotMatch(w.comments[0], /Fresh branch/)
})

test('a ## Decisions log on the epic gets one dated line; an epic without one is never edited', async () => {
  const w = world({ epic: { body: line('epic/9-x') + '\n\n## Decisions\n- 2026-11-01 — earlier' }, subs: TREE_SUBS })
  await w.run()
  const up = w.calls.filter(c => c.name === 'issues.update')
  assert.equal(up.length, 1)
  assert.match(up[0].args.body, /- 2026-11-01 — earlier\n- 2026-11-13 — `\/fresh-branch`: `epic\/9-x` set aside as `archive\/epic\/9-x`/)
  assert.equal(decisionsBody('no heading', { branch: 'b', archive: 'a', date: 'd' }), null)
})

test('collectBranches skips closed sub-issues and stops at 5 levels', () => {
  const deep = (n) => n === 0 ? { body: line('epic/9-deep'), state: 'open', children: [] } : { body: '', state: 'open', children: [deep(n - 1)] }
  assert.deepEqual(collectBranches({ body: '', children: [{ body: line('epic/9-old'), state: 'closed' }, { body: line('epic/9-x'), state: 'open' }] }), ['epic/9-x'])
  assert.deepEqual(collectBranches({ body: '', children: [deep(4)] }), ['epic/9-deep']) // level 5
  assert.deepEqual(collectBranches({ body: '', children: [deep(5)] }), []) // level 6
})

test('decideFreshBranch: the pure order of checks', () => {
  assert.equal(decideFreshBranch({ state: 'closed', perm: 'admin', branches: ['b'] }).action, 'ignore')
  assert.equal(decideFreshBranch({ perm: 'read', branches: ['b'] }).action, 'ignore')
  assert.equal(decideFreshBranch({ perm: 'write', branches: [] }).action, 'refuse')
  assert.deepEqual(decideFreshBranch({ perm: 'write', branches: ['epic/9-x'], epic: 9 }), { action: 'rename', branch: 'epic/9-x', archive: 'archive/epic/9-x' })
})

test('a full tree on epic/9-something moves to archive/epic/9-something', async () => {
  const b = 'epic/9-something'
  const w = world({ epic: { body: line(b) }, refs: [`heads/${b}`], shas: { [`heads/${b}`]: 'def5678' }, subs: { 9: [{ number: 10, state: 'open', body: line(b) }], 10: [{ number: 12, state: 'open', body: line(b) }] } })
  await w.run()
  assertMoved(w, b, 'def5678')
})

// covers: T1
test('(T1) epic #9 whose own line names epic_branch=main → refused naming main, no rename request', async () => {
  const w = world({ epic: { body: line('main') }, refs: ['heads/main'] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /`main` is not this epic's branch/)
  assert.match(w.comments[0], /nothing was moved/)
})

// covers: T2
test('(T2) epic_branch=epic/99-other and epic/90-x on epic #9 → both refused (the dash is part of the prefix)', async () => {
  for (const b of ['epic/99-other', 'epic/90-x']) {
    const w = world({ epic: { body: line(b) }, refs: [`heads/${b}`] })
    await w.run()
    assert.equal(renames(w).length, 0, b)
    assert.equal(w.comments.length, 1, b)
    assert.match(w.comments[0], /not set aside/, b)
    assert.ok(w.comments[0].includes(`\`${b}\` is not this epic's branch`), b)
  }
})

// covers: T3
test('(T3) the compare with main fails → refused, no rename, run marked failed', async () => {
  const w = world({ subs: TREE_SUBS, compareError: 'boom 500' })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.deepEqual(writes(w), [])
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /boom 500/)
  assert.match(w.comments[0], /nothing was moved/)
  assert.doesNotMatch(w.comments[0], /renamed/i)
  assert.ok(w.log.some(m => m.startsWith('FAILED')))
})

// covers: T4
test('(T4) a child epic carrying its parent\'s branch → refused, pointed at the parent', async () => {
  const w = world({ epic: { body: 'Child epic.\n\n<!-- pipeline: epic=5 depth=1 epic_branch=epic/5-x -->' }, refs: ['heads/epic/5-x'] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /#5/)
  assert.match(w.comments[0], /\*\*You:\*\* comment `\/fresh-branch` on #5 instead/)
  assert.doesNotMatch(w.comments[0], /fix that/)
})

// covers: T5
test('(T5) decideFreshBranch: the epic check sits after the branch-count checks and before the open-PR check', () => {
  assert.match(decideFreshBranch({ perm: 'write', epic: 9, branches: ['epic/9-x', 'epic/5-x'] }).reason, /more than one branch/)
  const pr = decideFreshBranch({ perm: 'write', epic: 9, branches: ['epic/5-x'], openPrs: [{ number: 1 }] })
  assert.equal(pr.action, 'refuse')
  assert.match(pr.reason, /not this epic's branch/)
  assert.equal(decideFreshBranch({ perm: 'write', branches: ['epic/9-x'] }).action, 'refuse')
})

// #5214 — find the branch by name when no open ticket names it; move by copy + delete.
const CLOSED_ONLY = { 4604: [{ number: 4640, state: 'closed', body: 'Step.\n\n<!-- pipeline: epic=4604 depth=1 epic_branch=epic/4604-x -->' }] }

// covers: T6
test('(T6) no open ticket names a branch, one epic/4604-x ref exists → decision rename, and the run moves it', async () => {
  assert.deepEqual(
    decideFreshBranch({ perm: 'write', epic: 4604, byName: true, branches: ['epic/4604-x'] }),
    { action: 'rename', branch: 'epic/4604-x', archive: 'archive/epic/4604-x' },
  )
  const w = world({ number: 4604, epic: { body: 'Epic prose, no line.' }, subs: CLOSED_ONLY, refs: ['heads/epic/4604-x', 'heads/main'] })
  await w.run()
  const lookup = w.calls.find(c => c.name === 'git.listMatchingRefs')
  assert.equal(lookup.args.ref, 'heads/epic/4604-')
  assertMoved(w, 'epic/4604-x')
  assert.match(w.comments[0], /Fresh branch/)
})

// covers: T7
test('(T7) no open ticket, two epic/4604-… refs → refused naming both, nothing moved', async () => {
  const w = world({ number: 4604, epic: { body: 'Epic prose.' }, subs: CLOSED_ONLY, refs: ['heads/epic/4604-x', 'heads/epic/4604-y'] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /not set aside/)
  assert.match(w.comments[0], /`epic\/4604-x`/)
  assert.match(w.comments[0], /`epic\/4604-y`/)
  assert.match(w.comments[0], /more than one branch is named `epic\/4604-…`/)
})

// covers: T8
test('(T8) no open ticket and no epic/4604-… ref → refused, says no branch by that name exists', async () => {
  const w = world({ number: 4604, epic: { body: 'Epic prose.' }, subs: CLOSED_ONLY, refs: ['heads/epic/46040-y'] })
  await w.run()
  assert.equal(renames(w).length, 0)
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /no branch named `epic\/4604-…` exists/)
})

// covers: T9
test('(T9) branchesFromRefs keeps only epic/<epic>- names (the dash keeps 46040 out of 4604)', () => {
  assert.deepEqual(branchesFromRefs([{ ref: 'refs/heads/epic/46040-y' }, { ref: 'refs/heads/epic/4604-x' }], 4604), ['epic/4604-x'])
  assert.deepEqual(branchesFromRefs([{ ref: 'refs/heads/epic/4604-b' }, { ref: 'refs/heads/epic/4604-a' }, { ref: 'refs/heads/epic/4604-a' }], 4604), ['epic/4604-a', 'epic/4604-b'])
  assert.deepEqual(branchesFromRefs([], 4604), [])
})

// covers: T10
test('(T10) move: create ok, delete ok → archive at the old sha, old name gone, success reply with the new Undo line', async () => {
  const w = world({ subs: TREE_SUBS, shas: { 'heads/epic/9-x': 'feed123' } })
  await w.run()
  assertMoved(w, 'epic/9-x', 'feed123')
  assert.match(w.comments[0], /was copied to `archive\/epic\/9-x` and removed/)
  assert.match(w.comments[0], /Undo = create `epic\/9-x` again at the last commit of `archive\/epic\/9-x`/)
  assert.ok(!w.log.some(m => m.startsWith('FAILED')))
})

// covers: T11
test('(T11) move: create ok, delete refused 403 → copy removed again, old ref kept, reply says nothing moved, run FAILED', async () => {
  const w = world({ subs: TREE_SUBS, deleteError: err403() })
  await w.run()
  const d = deletes(w).map(c => c.args.ref)
  assert.deepEqual(d, ['heads/epic/9-x', 'heads/archive/epic/9-x'])
  assert.ok(w.live.has('heads/epic/9-x'))
  assert.ok(!w.live.has('heads/archive/epic/9-x'))
  assert.match(w.comments[0], /nothing moved/)
  assert.match(w.comments[0], /Resource not accessible by integration/)
  assert.doesNotMatch(w.comments[0], /Fresh branch/)
  assert.ok(w.log.some(m => m.startsWith('FAILED')))
})

// covers: T12
test('(T12) move: create refused (422 or 403) → no delete at all, refusal quoting GitHub', async () => {
  for (const e of [Object.assign(new Error('Reference already exists'), { status: 422 }), err403()]) {
    const w = world({ subs: TREE_SUBS, createError: e })
    await w.run()
    assert.equal(creates(w).length, 1)
    assert.equal(deletes(w).length, 0)
    assert.ok(w.live.has('heads/epic/9-x'))
    assert.match(w.comments[0], /not set aside/)
    assert.ok(w.comments[0].includes(e.message))
    assert.match(w.comments[0], /nothing was moved/)
    assert.ok(w.log.some(m => m.startsWith('FAILED')))
  }
})

// covers: T13
test('(T13) move: delete refused and the rollback refused too → reply says both names exist, run FAILED', async () => {
  const w = world({ subs: TREE_SUBS, deleteError: err403(), rollbackError: Object.assign(new Error('Server Error'), { status: 500 }) })
  await w.run()
  assert.match(w.comments[0], /Both names now exist/)
  assert.match(w.comments[0], /`epic\/9-x`/)
  assert.match(w.comments[0], /\*\*You:\*\* delete `archive\/epic\/9-x`/)
  assert.doesNotMatch(w.comments[0], /Fresh branch/)
  assert.ok(w.log.some(m => m.startsWith('FAILED')))
})

// covers: T14
test('(T14) delete answers but the old name is still there on the one confirm → failure, never "copied"/"Fresh branch"', async () => {
  const w = world({ subs: TREE_SUBS, deleteNoop: true })
  await w.run()
  assert.equal(w.comments.length, 1)
  assert.match(w.comments[0], /not set aside/)
  assert.match(w.comments[0], /still there/)
  assert.doesNotMatch(w.comments[0], /copied/)
  assert.doesNotMatch(w.comments[0], /Fresh branch/)
  // one confirm read of each name, no polling
  assert.equal(w.calls.filter(c => c.name === 'git.getRef' && c.args.ref === 'heads/epic/9-x').length, 2) // sha read + confirm
  assert.ok(w.log.some(m => m.startsWith('FAILED')))
})

// covers: T15
test('(T15) epic #4604 with its only step ticket closed → copies the --v1- branch to archive/ and deletes it', async () => {
  const b = 'epic/4604--v1-one-filter-button-for-lists-count-popove'
  const w = world({
    number: 4604,
    epic: { body: 'One filter button for lists.\n\n## Decisions\n- 2026-12-01 — earlier' },
    subs: { 4604: [{ number: 4640, state: 'closed', body: `Step.\n\n<!-- pipeline: epic=4604 depth=1 epic_branch=${b} -->` }] },
    refs: [`heads/${b}`, 'heads/main'],
    shas: { [`heads/${b}`]: 'ecb7232' },
  })
  await w.run()
  assertMoved(w, b, 'ecb7232')
  assert.ok(creates(w)[0].args.ref === `refs/heads/archive/${b}`)
  assert.match(w.comments[0], /Fresh branch/)
})
