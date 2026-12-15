import test from 'node:test'
import assert from 'node:assert/strict'
import { chooseEpicBase } from './epic-base.mjs'

const open = (number, branch = '') => ({ number, state: 'open', branch })
const closed = (number, branch = '') => ({ number, state: 'closed', branch })

test('hand-attached child takes the open parent branch', () => {
  const r = chooseEpicBase({ block: {}, ancestors: [open(3047, 'epic/3047-x')] })
  assert.equal(r.epic_branch, 'epic/3047-x')
  assert.equal(r.source, 'parent')
  assert.equal(r.epic, 3047)
})

test('walks past a parent with no branch to the grandparent', () => {
  const r = chooseEpicBase({ ancestors: [open(2), open(1, 'epic/1-a')] })
  assert.equal(r.epic_branch, 'epic/1-a')
})

test('no ancestors → main', () => {
  const r = chooseEpicBase({})
  assert.equal(r.epic_branch, '')
  assert.equal(r.source, 'none')
})

test('decomposer-made ticket keeps its block branch', () => {
  const r = chooseEpicBase({ block: { epic: 3047, epic_branch: 'epic/3047-x' }, ancestors: [open(3047, 'epic/3047-x')] })
  assert.equal(r.epic_branch, 'epic/3047-x')
  assert.equal(r.source, 'block')
})

test('explicit block branch beats the parent', () => {
  const r = chooseEpicBase({ block: { epic_branch: 'epic/A' }, ancestors: [open(2, 'epic/B')] })
  assert.equal(r.epic_branch, 'epic/A')
})

test('base=main pins main over an open parent', () => {
  const r = chooseEpicBase({ block: { base: 'main' }, ancestors: [open(2, 'epic/B')] })
  assert.equal(r.epic_branch, '')
  assert.equal(r.source, 'block-main')
})

test('closed parent with a leftover branch is skipped', () => {
  assert.equal(chooseEpicBase({ ancestors: [closed(3460, 'epic/3460-x')] }).epic_branch, '')
  assert.equal(chooseEpicBase({ ancestors: [closed(3460, 'epic/3460-x'), open(1, 'epic/1-a')] }).epic_branch, 'epic/1-a')
})

test('parent read failure falls back to the block, and logs the error', () => {
  const a = chooseEpicBase({ block: { epic_branch: 'epic/A' }, readError: 'HTTP 500' })
  assert.equal(a.epic_branch, 'epic/A')
  const b = chooseEpicBase({ readError: 'HTTP 500' })
  assert.equal(b.epic_branch, '')
  assert.equal(b.source, 'parent-read-failed')
  assert.match(b.log, /HTTP 500/)
})

test('block with epic but no branch (#3491 shape) walks up; closed parent → main', () => {
  const r = chooseEpicBase({ block: { epic: 3460 }, ancestors: [closed(3460, 'epic/3460-x')] })
  assert.equal(r.epic_branch, '')
})

// ── walkAncestors: the code that actually follows GitHub's parent links ──
import { walkAncestors } from './epic-base.mjs'

const fakeApi = ({ parents = {}, states = {}, branches = {}, fail = {} }) => (path) => {
  let m = path.match(/issues\/(\d+)\/parent$/)
  if (m) {
    const n = Number(m[1])
    if (fail[n]) throw new Error(fail[n])
    const p = parents[n]
    if (!p) throw new Error('gh: Not Found (HTTP 404)')
    return { number: p, state: states[p] || 'open' }
  }
  m = path.match(/heads\/epic\/(\d+)-$/)
  if (m) return branches[m[1]] ? [{ ref: `refs/heads/${branches[m[1]]}` }] : []
  throw new Error('unexpected ' + path)
}

test('walker: skips a branchless parent and reaches the grandparent', async () => {
  const api = fakeApi({ parents: { 10: 2, 2: 1 }, branches: { 1: 'epic/1-a' } })
  const w = await walkAncestors(10, 'o/r', api)
  assert.equal(w.readError, '')
  assert.equal(chooseEpicBase({ ancestors: w.ancestors }).epic_branch, 'epic/1-a')
})

test('walker: closed parent is skipped to the grandparent', async () => {
  const api = fakeApi({ parents: { 10: 2, 2: 1 }, states: { 2: 'closed' }, branches: { 2: 'epic/2-x', 1: 'epic/1-a' } })
  const w = await walkAncestors(10, 'o/r', api)
  assert.equal(chooseEpicBase({ ancestors: w.ancestors }).epic_branch, 'epic/1-a')
})

test('walker: 404 means top of tree → main, no error', async () => {
  const w = await walkAncestors(10, 'o/r', fakeApi({}))
  assert.equal(w.readError, '')
  assert.deepEqual(w.ancestors, [])
})

test('walker: other read error is reported and falls back to main', async () => {
  const w = await walkAncestors(10, 'o/r', fakeApi({ fail: { 10: 'HTTP 500' } }))
  assert.match(w.readError, /500/)
  const r = chooseEpicBase({ ancestors: w.ancestors, readError: w.readError })
  assert.equal(r.source, 'parent-read-failed')
})

test('walker: empty repo is a read error, not a silent "top of tree"', async () => {
  assert.match((await walkAncestors(10, '', fakeApi({}))).readError, /repo/)
})

test('walker: stops at the 5-level depth cap', async () => {
  const parents = {}
  for (let i = 100; i < 120; i++) parents[i] = i + 1
  const w = await walkAncestors(100, 'o/r', fakeApi({ parents }))
  assert.equal(w.ancestors.length, 5)
})

// #4828: github-script's octokit is async — the walker must accept an api that returns promises.
test('walker: an api returning promises still reaches the grandparent', async () => {
  const sync = fakeApi({ parents: { 10: 2, 2: 1 }, branches: { 1: 'epic/1-a' } })
  const api = async (path) => sync(path)
  const w = await walkAncestors(10, 'o/r', api)
  assert.equal(w.readError, '')
  assert.equal(chooseEpicBase({ ancestors: w.ancestors }).epic_branch, 'epic/1-a')
})

// The real entry point: the worker runs `node scripts/epic-base.mjs <issue> < body.txt` with `gh` on PATH.
test('main: CLI walks the parent link via gh and prints epic_branch / epic / source', async () => {
  const { mkdtempSync, writeFileSync, chmodSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join, delimiter } = await import('node:path')
  const { spawnSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'epic-base-gh-'))
  const fakeGh = [
    '#!/usr/bin/env node',
    'const p = process.argv[3] || ""',
    'if (/issues\\/10\\/parent$/.test(p)) { console.log(JSON.stringify({ number: 2, state: "open" })); process.exit(0) }',
    'if (/matching-refs\\/heads\\/epic\\/2-$/.test(p)) { console.log(JSON.stringify([{ ref: "refs/heads/epic/2-x" }])); process.exit(0) }',
    'console.error("gh: Not Found (HTTP 404)"); process.exit(1)',
  ].join('\n')
  writeFileSync(join(dir, 'gh'), fakeGh)
  chmodSync(join(dir, 'gh'), 0o755)
  const script = new URL('./epic-base.mjs', import.meta.url).pathname
  const r = spawnSync(process.execPath, [script, '10'], {
    input: '', encoding: 'utf8',
    env: { ...process.env, PATH: dir + delimiter + process.env.PATH, GITHUB_REPOSITORY: 'o/r' },
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'epic_branch=epic/2-x\nepic=2\nsource=parent\n')
})

// ── #4877: splitterContext — the splitter takes GitHub's parent link instead of minting epic/<ticket>- ──
import { splitterContext } from './epic-base.mjs'
import { planToActions } from './apply-decompose-plan.mjs'
import { parsePipelineBlock } from './pipeline-context.mjs'

test('T1 #4853 case: no line, open branchless parent, leaf → parent epic, main, no new branch', () => {
  const r = splitterContext({ issue: 4853, ancestors: [open(3955)], plan: 'leaf' })
  assert.equal(r.epic, 3955)
  assert.equal(r.epic_branch, '')
  assert.equal(r.createBranch, false)
  assert.equal(r.source, 'parent-no-branch')
})

test('T2 no line, open parent with a branch, leaf → that branch', () => {
  const r = splitterContext({ issue: 20, ancestors: [open(12, 'epic/12-x')], plan: 'leaf' })
  assert.deepEqual([r.epic, r.epic_branch, r.createBranch], [12, 'epic/12-x', false])
})

test('T3 the hidden line wins; base=main pins main', () => {
  const r = splitterContext({ issue: 20, block: { epic: 12, epic_branch: 'epic/12-x' }, ancestors: [open(99, 'epic/99-y')], plan: 'split' })
  assert.deepEqual([r.epic, r.epic_branch, r.createBranch, r.source], [12, 'epic/12-x', false, 'block'])
  const m = splitterContext({ issue: 20, block: { base: 'main' }, ancestors: [open(99, 'epic/99-y')], plan: 'split' })
  assert.equal(m.epic_branch, '')
  assert.equal(m.createBranch, false)
})

test('T4 top-level split: create when no own branch, reuse when there is one', () => {
  const a = splitterContext({ issue: 9, plan: 'split' })
  assert.equal(a.epic, 9)
  assert.equal(a.createBranch, true)
  const b = splitterContext({ issue: 9, plan: 'split', ownBranch: 'epic/9-z' })
  assert.equal(b.epic_branch, 'epic/9-z')
  assert.equal(b.createBranch, false)
})

test('T5 top-level leaf with no own branch → main, no new branch', () => {
  const r = splitterContext({ issue: 9, plan: 'leaf' })
  assert.deepEqual([r.epic_branch, r.createBranch], ['', false])
  // only closed ancestors count as top level too
  const c = splitterContext({ issue: 9, ancestors: [closed(3, 'epic/3-old')], plan: 'leaf' })
  assert.deepEqual([c.epic, c.epic_branch, c.createBranch], [9, '', false])
})

test('T6 parent read failure → main, no new branch, warning names the error', () => {
  const r = splitterContext({ issue: 9, readError: 'HTTP 500', plan: 'split' })
  assert.equal(r.epic_branch, '')
  assert.equal(r.createBranch, false)
  assert.match(r.warning, /HTTP 500/)
})

test('T7 walks past a branchless parent to the grandparent branch', () => {
  const r = splitterContext({ issue: 10, ancestors: [open(8), open(7, 'epic/7-y')], plan: 'leaf' })
  assert.deepEqual([r.epic, r.epic_branch], [7, 'epic/7-y'])
})

test('T8 split under a parent with a branch: no new branch, every child carries it', () => {
  const r = splitterContext({ issue: 20, ancestors: [open(12, 'epic/12-x')], plan: 'split' })
  assert.equal(r.createBranch, false)
  const plan = { leaf: false, children: [
    { title: 'A', body: 'a', labels: [], needsSplit: false, blockedBy: [] },
    { title: 'B', body: 'b', labels: [], needsSplit: false, blockedBy: [] },
  ] }
  const acts = planToActions(plan, { target: 20, epic: r.epic, depth: 0, epic_branch: r.epic_branch, knownLabels: [] })
  const creates = acts.filter((a) => a.type === 'create')
  assert.equal(creates.length, 2)
  for (const c of creates) assert.equal(parsePipelineBlock(c.body).epic_branch, 'epic/12-x')
})

test('T9 sign-off hold under a branchless open parent gets its own branch (rule 3b)', () => {
  const r = splitterContext({ issue: 10, ancestors: [open(2)], plan: 'signoff' })
  assert.equal(r.epic, 2)
  assert.equal(r.createBranch, true)
  const reuse = splitterContext({ issue: 10, ancestors: [open(2)], plan: 'signoff', ownBranch: 'epic/10-x' })
  assert.deepEqual([reuse.epic_branch, reuse.createBranch], ['epic/10-x', false])
})

test('T9 CLI: --splitter dry run walks the parent via gh and prints one line', async () => {
  const { mkdtempSync, writeFileSync, chmodSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join, delimiter } = await import('node:path')
  const { spawnSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'epic-base-split-'))
  const fakeGh = [
    '#!/usr/bin/env node',
    'const p = process.argv[3] || ""',
    'if (/issues\\/10\\/parent$/.test(p)) { console.log(JSON.stringify({ number: 2, state: "open" })); process.exit(0) }',
    'if (/matching-refs\\/heads\\/epic\\/\\d+-$/.test(p)) { console.log("[]"); process.exit(0) }',
    'console.error("gh: Not Found (HTTP 404)"); process.exit(1)',
  ].join('\n')
  writeFileSync(join(dir, 'gh'), fakeGh)
  chmodSync(join(dir, 'gh'), 0o755)
  const script = new URL('./epic-base.mjs', import.meta.url).pathname
  const r = spawnSync(process.execPath, [script, '--splitter', '10', '--plan', 'leaf'], {
    input: '', encoding: 'utf8',
    env: { ...process.env, PATH: dir + delimiter + process.env.PATH, GITHUB_REPOSITORY: 'o/r' },
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'epic=2 epic_branch= createBranch=false source=parent-no-branch\n')
})

test('T11 the Apply step no longer creates an epic branch in bash', async () => {
  const { readFileSync } = await import('node:fs')
  const wf = readFileSync(new URL('../.github/workflows/decompose-on-issue-pidev.yml', import.meta.url), 'utf8')
  assert.ok(!wf.includes('EPIC="${EPIC:-$ISSUE}"'))
  assert.ok(!wf.includes('origin/main:refs/heads/${EPIC_BRANCH}'))
  assert.match(wf, /grep '\^EPIC_BRANCH '/)
})
