/**
 * #2429 — epic-scaffold plan→issues mapping. Pins the five facts a pipeline-ready epic needs:
 * pipeline block, Blocked-by ordering, labels, Packages-approved, branch name — and the dedup refusal.
 *
 *   node --test scripts/epic-scaffold.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseScaffoldPlan, scaffoldActions, epicBranch, slugify, renderTree, v1LabelWarning, ensureBranch, scaffoldFailureLines } from './epic-scaffold.mjs'
import { parsePipelineBlock } from './pipeline-context.mjs'
import { PlanError } from './apply-decompose-plan.mjs'

const PLAN = (over = {}) => ({
  title: 'Ship the thing',
  body: 'Goal.\n\n## 🧪 How to test\n1. Open the app\n2. Check the thing\n\nDedup-checked: searched «thing» → none',
  labels: ['pkg:crouton-core', 'initiative:maintenance'],
  children: [
    { title: 'A', body: 'first', labels: ['type:feat', 'pkg:crouton-core'] },
    { title: 'B', body: 'second', labels: ['type:feat'], blockedBy: [0] },
  ],
  ...over,
})

test('refuses an epic body without a Dedup-checked line', () => {
  assert.throws(() => parseScaffoldPlan(PLAN({ body: 'no receipt' })), PlanError)
})

test('refuses an epic body without a How to test section', () => {
  assert.throws(
    () => parseScaffoldPlan(PLAN({ body: 'Goal.\n\nDedup-checked: searched «x» → none' })),
    e => e instanceof PlanError && /How to test/.test(e.message),
  )
})

test('refuses an epic with no initiative, with two, and with label + none-line (#5818)', () => {
  const refuse = over => assert.throws(() => parseScaffoldPlan(PLAN(over)), e => e instanceof PlanError && /initiative/i.test(e.message))
  refuse({ labels: ['pkg:crouton-core'] })
  refuse({ labels: ['initiative:maintenance', 'initiative:velo-launch'] })
  refuse({ labels: ['initiative:maintenance'], body: `${PLAN().body}\nInitiative: none — trial epic` })
})

test('accepts one initiative label, or an `Initiative: none — <why>` line (#5818)', () => {
  assert.ok(parseScaffoldPlan(PLAN()).labels.includes('initiative:maintenance'))
  const p = parseScaffoldPlan(PLAN({ labels: ['pkg:crouton-core'], body: `${PLAN().body}\nInitiative: none — trial epic` }))
  assert.ok(p.labels.includes('epic'))
})

test('adds the epic label and derives the slug', () => {
  const p = parseScaffoldPlan(PLAN())
  assert.ok(p.labels.includes('epic'))
  assert.equal(p.slug, 'ship-the-thing')
  assert.equal(epicBranch(2421, p.slug), 'epic/2421-ship-the-thing')
  assert.equal(slugify('  Hello, World!! '), 'hello-world')
})

test('children get the pipeline block at depth 1; blocked child waits with dispatch recorded', () => {
  const p = parseScaffoldPlan(PLAN())
  const acts = scaffoldActions(p, { epic: 2421, knownLabels: ['type:feat', 'pkg:crouton-core'] })
  const creates = acts.filter(a => a.type === 'create')
  assert.equal(creates.length, 2)
  for (const c of creates) {
    const b = parsePipelineBlock(c.body)
    assert.equal(b.epic, 2421)
    assert.equal(b.depth, 1)
    assert.equal(b.epic_branch, 'epic/2421-ship-the-thing')
  }
  // #2776: the plan is reviewed first, so BOTH children wait and record what they will be released with.
  assert.ok(parsePipelineBlock(creates[0].body).dispatch)
  assert.ok(parsePipelineBlock(creates[1].body).dispatch)
  assert.deepEqual(acts.filter(a => a.type === 'note-blocked').map(a => a.blockedByRefs), [['child0']])
  assert.deepEqual(acts.filter(a => a.type === 'trigger-label').map(a => a.ref), [])
  assert.equal(acts.filter(a => a.type === 'link').every(a => a.parent === 2421), true)
})

test('packagesApproved is stamped on every child once', () => {
  const p = parseScaffoldPlan(PLAN({ packagesApproved: 'owner, #2108' }))
  for (const c of p.children) assert.equal(c.body.match(/Packages-approved:/g).length, 1)
})

test('unknown labels are dropped, not fatal; cycles fail loud', () => {
  const p = parseScaffoldPlan(PLAN())
  const acts = scaffoldActions(p, { epic: 1, knownLabels: ['type:feat'] })
  assert.deepEqual(acts.find(a => a.ref === 'child0' && a.type === 'create').droppedLabels, ['pkg:crouton-core'])
  assert.throws(() => parseScaffoldPlan(PLAN({ children: [
    { title: 'A', body: 'x', blockedBy: [1] }, { title: 'B', body: 'y', blockedBy: [0] },
  ] })), PlanError)
})

test('renderTree shows branch, blocks and ordering', () => {
  const p = parseScaffoldPlan(PLAN())
  const out = renderTree(p, scaffoldActions(p, { epic: 'N' }))
  assert.match(out, /epic\/N-ship-the-thing/)
  assert.match(out, /Blocked-by: child0/)
  assert.match(out, /<!-- pipeline: epic=N/)
})

test('scaffoldActions ends by requesting the ticket review, with no trigger-label yet (#2776)', () => {
  const acts = scaffoldActions(parseScaffoldPlan(PLAN()), { epic: 2421, knownLabels: ['type:feat'] })
  assert.equal(acts.some(a => a.type === 'trigger-label'), false)
  assert.deepEqual(acts.at(-1), { type: 'request-ticket-review', epic: 2421 })
})

test('a docs-only epic skips the review: one trigger-label per unblocked child', () => {
  const p = parseScaffoldPlan(PLAN())
  p.children.forEach(c => { c.labels = ['type:docs'] })
  const acts = scaffoldActions(p, { epic: 2421, knownLabels: ['type:docs'] })
  assert.deepEqual(acts.slice(acts.findIndex(a => a.type === 'trigger-label')).map(a => [a.type, a.ref]), [['trigger-label', 'child0']])
  assert.equal(acts.some(a => a.type === 'request-ticket-review'), false)
})

test('resolveMainSha reads main from the remote, not a local origin/main ref (#2708)', async () => {
  const { resolveMainSha, unknownPlanLabels } = await import('./epic-scaffold.mjs')
  const sha = 'a'.repeat(40)
  assert.equal(resolveMainSha(() => `${sha}\trefs/heads/main`), sha)
  assert.throws(() => resolveMainSha(() => ''), /cannot resolve origin main/)
  assert.deepEqual(unknownPlanLabels({ labels: ['epic', 'nope'], children: [] }, ['epic']), ['nope'])
  assert.deepEqual(unknownPlanLabels({ labels: ['x'], children: [] }, []), [])
})

test('packagesApproved {why, packages} labels every child with one pkg:* per package (#2778)', () => {
  const p = parseScaffoldPlan(PLAN({ packagesApproved: { why: 'owner, #227', packages: ['crouton-bookings', 'pkg:crouton-sales', 'crouton-assets'] } }))
  for (const c of p.children) {
    for (const l of ['pkg:crouton-bookings', 'pkg:crouton-sales', 'pkg:crouton-assets']) assert.ok(c.labels.includes(l), `${c.title} missing ${l}`)
    assert.equal(c.body.match(/Packages-approved: owner, #227/g).length, 1)
  }
  assert.equal(p.children[0].labels.filter(l => l === 'pkg:crouton-core').length, 1)
})

test('packagesApproved object without packages is refused', () => {
  assert.throws(() => parseScaffoldPlan(PLAN({ packagesApproved: { why: 'x', packages: [] } })), PlanError)
})

// A real bare repo: the fault is git's suffix matching of ls-remote patterns, which a fake can't show.
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
function bareWith(t, branches) {
  const dir = mkdtempSync(join(tmpdir(), 'ensure-branch-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const work = join(dir, 'work')
  const bare = join(dir, 'r.git')
  git(dir, ['init', '-q', '--bare', bare])
  git(dir, ['init', '-q', work])
  git(work, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'])
  const sha = git(work, ['rev-parse', 'HEAD'])
  for (const b of branches) git(work, ['push', '-q', bare, `${sha}:refs/heads/${b}`])
  return { bare, sha }
}
/** Real git for ls-remote (against the bare repo); fetch/push are only recorded. */
function recorder(bare) {
  const calls = []
  const run = (file, args) => {
    calls.push(args)
    if (args[0] === 'ls-remote') return git(process.cwd(), args.map(a => (a === 'origin' ? bare : a)))
    return ''
  }
  return { run, calls }
}

test('ensureBranch archive guard (#3881): a remote holding only archive/epic/9-x still gets epic/9-x', (t) => {
  const { bare, sha } = bareWith(t, ['archive/epic/9-x'])
  const r = recorder(bare)
  assert.equal(ensureBranch('epic/9-x', sha, r.run), true)
  const pushes = r.calls.filter(a => a[0] === 'push')
  assert.deepEqual(pushes, [['push', 'origin', `${sha}:refs/heads/epic/9-x`]])
})

test('ensureBranch: an existing epic/9-x is never duplicated (#3881)', (t) => {
  const { bare, sha } = bareWith(t, ['archive/epic/9-x', 'epic/9-x'])
  const r = recorder(bare)
  assert.equal(ensureBranch('epic/9-x', sha, r.run), false)
  assert.equal(r.calls.filter(a => a[0] === 'push').length, 0)
})

// covers: T5 — #4625: the failure message names the children already created, not a stale 0
test('scaffoldFailureLines lists the created children by number', () => {
  const lines = scaffoldFailureLines({ epic: 9, url: 'u', branch: 'epic/9-x', made: true, summary: { created: [{ number: 777 }] }, total: 1, message: 'HTTP 403' })
  assert.equal(lines[0], 'epic-scaffold: FAILED after creating epic #9 (u): HTTP 403')
  assert.equal(lines[1], '  branch epic/9-x: created')
  assert.equal(lines[2], '  children created: 1/1 (#777) — finish the rest by hand, or close #9 and re-run')
  assert.equal(scaffoldFailureLines({ epic: 9, url: 'u', branch: 'b', made: false, summary: { created: [] }, total: 2, message: 'x' })[2],
    '  children created: 0/2 — finish the rest by hand, or close #9 and re-run')
})

test('v1LabelWarning: warns on pipeline:v1, silent otherwise (#3501)', () => {
  assert.match(v1LabelWarning(['epic', 'pipeline:v1']), /pipeline:v1 is ignored/)
  assert.equal(v1LabelWarning(['epic']), '')
})
