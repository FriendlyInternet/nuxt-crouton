/**
 * Contract for scripts/deploy-detect.mjs — the #1499 fix. Proves the detect decision:
 *   • never launders a failed diff into a silent empty result (fail loud / fall back),
 *   • diffs from the last fully successful deploy on push-to-main (#5761),
 *   • reproduces the watchPath matching of the old bash `[[ $f == $pat ]]` exactly, and
 *   • a crouton-sales-only merge always puts the consuming app (fanfare) in the matrix.
 *
 *   node --test scripts/deploy-detect.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, renameSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  watchPathToRegExp, fileMatchesAny, computeMatrix, resolveChangedFiles, DetectError,
  deriveWatchPaths, loadApps, pickPushBase, realGit, detect
} from './deploy-detect.mjs'

// A stand-in for the injected git: declared-resolvable refs + canned diffs.
//
// `diffs` keys are the literal ref expression, so a test can give DIFFERENT answers for
// `a..b` and `a...b` (#2087). The old fake had only `diff(a, b)` keyed `a..b`, so two-dot
// and three-dot were indistinguishable to it — every test passed against the wrong diff
// form because the fake shared the code's assumption. `isResolvable` covers `a...b` too,
// which is how the merge-base guard is exercised.
//
// `logs` (#5761) answers `git log --first-parent --name-only a..b`, keyed `a..b` like `diffs`.
// `ancestor` is a boolean or a function (a, b) => bool, so a test can describe a commit chain.
const fakeGit = ({ resolvable = [], diffs = {}, logs = {}, mergeBase = true, ancestor = true }) => ({
  isResolvable: ref => resolvable.includes(ref),
  diff: (a, b) => diffs[`${a}..${b}`] || [],
  log: (a, b) => logs[`${a}..${b}`] || [],
  diffFrom: (a, b) => diffs[`${a}...${b}`] || [],
  // Its own knob, because it is its own git question (`git merge-base`). The first cut of
  // this fix expressed it as isResolvable('a...b'); the fake said yes, real git says no —
  // a range is not a commit — and the guard threw on every PR (#2087).
  hasMergeBase: () => mergeBase,
  // `git merge-base --is-ancestor before after` — false for a force-push / rewritten history.
  isAncestor: (a, b) => (typeof ancestor === 'function' ? ancestor(a, b) : ancestor)
})

// A linear main history: each sha is an ancestor of every later one (and of itself).
const chain = (...shas) => (a, b) => {
  const ia = shas.indexOf(a)
  const ib = shas.indexOf(b)
  return ia >= 0 && ib >= 0 && ia <= ib
}
const runOf = (id, head_sha, conclusion) => ({ id, head_sha, conclusion })

const APPS = [
  { app: 'fanfare', stagingUrl: 'https://kassa.pmcp.dev', productionUrl: 'https://kassa.friendlyinter.net', layerPackages: 'lp-f', requireWorkerSecrets: false, watchPaths: ['apps/fanfare/**', 'packages/crouton-sales/**', 'packages/crouton-core/**', 'pnpm-lock.yaml'] },
  { app: 'triage', stagingUrl: 'https://triage-preview.pmcp.dev', productionUrl: '', layerPackages: 'lp-t', requireWorkerSecrets: false, watchPaths: ['apps/triage/**', 'packages/crouton-triage/**', 'pnpm-lock.yaml'] },
  { app: 'velo', stagingUrl: 'https://velo.pmcp.dev', productionUrl: '', layerPackages: 'lp-v', requireWorkerSecrets: false, watchPaths: ['apps/velo/**', 'packages/crouton-bookings/**', 'pnpm-lock.yaml'] }
]
const names = r => r.include.map(e => e.app)

// ── watchPath matching (must match bash `[[ $f == $pat ]]` semantics) ─────────
test('`dir/**` matches nested files but not a sibling with a shared prefix', () => {
  assert.equal(fileMatchesAny('packages/crouton/x.ts', ['packages/crouton/**']), true)
  assert.equal(fileMatchesAny('packages/crouton/a/b/c.ts', ['packages/crouton/**']), true)
  // the classic over-match trap: crouton-core must NOT match packages/crouton/**
  assert.equal(fileMatchesAny('packages/crouton-core/x.ts', ['packages/crouton/**']), false)
})

test('an exact watchPath (pnpm-lock.yaml) is exact, not a prefix', () => {
  assert.equal(fileMatchesAny('pnpm-lock.yaml', ['pnpm-lock.yaml']), true)
  assert.equal(fileMatchesAny('pnpm-lock.yaml.bak', ['pnpm-lock.yaml']), false)
  assert.equal(fileMatchesAny('a/pnpm-lock.yaml', ['pnpm-lock.yaml']), false)
})

test('watchPathToRegExp is anchored', () => {
  assert.equal(watchPathToRegExp('apps/velo/**').test('xapps/velo/y'), false)
})

// ── computeMatrix: push (merge to main) ───────────────────────────────────────
test('#1477 regression: a crouton-sales-only merge deploys the consuming app (fanfare)', () => {
  const r = computeMatrix({ event: 'push', changedFiles: ['packages/crouton-sales/app/x.vue', 'packages/crouton-sales/schemas/y.json'], apps: APPS })
  assert.deepEqual(names(r), ['fanfare'])
  assert.equal(r.any, true)
  assert.equal(r.include[0].environment, 'staging') // push → staging only (#318)
  assert.equal(r.include[0].stagingUrl, 'https://kassa.pmcp.dev')
})

test('a shared-package change fans out to every consuming app', () => {
  const r = computeMatrix({ event: 'push', changedFiles: ['pnpm-lock.yaml'], apps: APPS })
  assert.deepEqual(names(r).sort(), ['fanfare', 'triage', 'velo'])
})

test('a workflow-only change matches no app → empty matrix (legitimately, any=false)', () => {
  const r = computeMatrix({ event: 'push', changedFiles: ['.github/workflows/deploy-apps.yml'], apps: APPS })
  assert.deepEqual(names(r), [])
  assert.equal(r.any, false)
})

// ── computeMatrix: pull_request (#3475 — same rule as push) ───────────────────
test('#3475: a PR fans out to consumers of a changed shared package, like a push', () => {
  const r = computeMatrix({
    event: 'pull_request',
    changedFiles: ['apps/triage/app/x.vue', 'packages/crouton-sales/y.ts'],
    apps: APPS
  })
  assert.deepEqual(names(r).sort(), ['fanfare', 'triage'])
})

test('#3475: pocs + PR + a shared UI piece picks gallery even if its watchPaths do not match', () => {
  const pocs = [{ app: 'gallery', watchPaths: ['pocs/gallery/**'] }, { app: 'pins', watchPaths: ['pocs/pins/**'] }]
  const r = computeMatrix({ event: 'pull_request', workspace: 'pocs', changedFiles: ['packages/crouton-x/app/components/Foo.vue'], apps: pocs })
  assert.deepEqual(names(r), ['gallery'])
})

test('#3475: pocs dispatch is always staging', () => {
  const r = computeMatrix({ event: 'workflow_dispatch', workspace: 'pocs', dispatchApp: 'fanfare', dispatchEnv: 'production', apps: APPS })
  assert.equal(r.include[0].environment, 'staging')
})

test('#3475: pnpm-lock.yaml PR picks every opted-in entry', () => {
  const r = computeMatrix({ event: 'pull_request', changedFiles: ['pnpm-lock.yaml'], apps: APPS })
  assert.equal(r.include.length, APPS.length)
})

test('#3475: deriveWatchPaths honours root', () => {
  assert.deepEqual(deriveWatchPaths({ app: 'x', root: 'pocs' }), ['pocs/x/**', 'pnpm-lock.yaml'])
})

// ── real repo graph (#3475) ───────────────────────────────────────────────────
const realApps = loadApps('apps')
const realPocs = loadApps('pocs')
const pick = (list, files, event = 'pull_request') =>
  names(computeMatrix({ event, workspace: list === realPocs ? 'pocs' : 'apps', changedFiles: files, apps: list })).sort()

test('#3475: a crouton-sales-only PR previews kassa and no other app', () => {
  assert.deepEqual(pick(realApps, ['packages/crouton-sales/app/x.vue']), ['kassa'])
})
test('#3475: the same PR previews only POCs that use crouton-sales', () => {
  assert.deepEqual(pick(realPocs, ['packages/crouton-sales/app/components/x.vue']), ['crouton-builder', 'gallery'])
})
test('#3475: a crouton-bookings PR previews only bookings consumers', () => {
  assert.deepEqual(pick(realApps, ['packages/crouton-bookings/x.ts']), ['velo'])
  assert.deepEqual(pick(realPocs, ['packages/crouton-bookings/x.ts']), ['booking-demo', 'crouton-builder', 'gallery'])
})
test('#3475: an apps/velo-only PR previews velo only', () => {
  assert.deepEqual(pick(realApps, ['apps/velo/app/x.vue']), ['velo'])
  assert.deepEqual(pick(realPocs, ['apps/velo/app/x.vue']), [])
})
test('#3475: a pocs/pins-only change previews pins only', () => {
  for (const ev of ['pull_request', 'push']) {
    assert.deepEqual(pick(realPocs, ['pocs/pins/app/app.vue'], ev), ['pins'])
    assert.deepEqual(pick(realApps, ['pocs/pins/app/app.vue'], ev), [])
  }
})
// ── POC push to main for a package-only change (#3734) ────────────────────────
test('#3734: a package-only push to main redeploys only the POCs that use it', () => {
  const file = ['packages/crouton-layout/app/components/Layout.vue']
  const onPush = pick(realPocs, file, 'push')
  assert.ok(onPush.includes('crouton-builder'))
  assert.ok(!onPush.includes('loop-station'))
  assert.ok(!onPush.includes('status'))
  assert.deepEqual(onPush, pick(realPocs, file, 'pull_request'))
})
test('#3734: a workflow-only push gives an empty POC matrix, not a failure', () => {
  const r = computeMatrix({ event: 'push', workspace: 'pocs', changedFiles: ['.github/workflows/deploy-app.yml'], apps: realPocs })
  assert.deepEqual(r.include, [])
  assert.equal(r.any, false)
})

// Line scanner (no YAML dep): the `- '<glob>'` items under `on.<trigger>.paths:`.
// Split into small helpers so each stays under the fallow complexity threshold.
const indentOf = l => l.length - l.trimStart().length
const isContent = l => l.trim() !== '' && !l.trim().startsWith('#')
const until = (arr, stop) => { const end = arr.findIndex(stop); return end < 0 ? arr : arr.slice(0, end) }
// Content lines of `on.<trigger>:`, ending at the next trigger / top-level key.
function triggerBlock(yaml, trigger) {
  const lines = yaml.split('\n')
  const start = lines.findIndex(l => l === `  ${trigger}:`)
  assert.ok(start >= 0, `no ${trigger}: trigger`)
  return until(lines.slice(start + 1).filter(isContent), l => indentOf(l) <= 2)
}
function triggerPaths(yaml, trigger) {
  const block = triggerBlock(yaml, trigger)
  const at = block.findIndex(l => l.trim() === 'paths:')
  if (at < 0) return []
  const items = block.slice(at + 1)
  const itemIndent = items.length ? indentOf(items[0]) : 0
  return until(items, l => indentOf(l) < itemIndent)
    .map(l => l.trim().match(/^-\s+'([^']+)'/))
    .filter(Boolean)
    .map(m => m[1])
    .sort()
}
test('#3734: deploy-pocs.yml push.paths equals pull_request.paths', () => {
  const y = readFileSync(new URL('../.github/workflows/deploy-pocs.yml', import.meta.url), 'utf8')
  const push = triggerPaths(y, 'push')
  assert.ok(push.includes('packages/**'))
  assert.deepEqual(push, triggerPaths(y, 'pull_request'))
})
test('#3734: the scanner reads deploy-apps.yml, whose triggers also match', () => {
  const y = readFileSync(new URL('../.github/workflows/deploy-apps.yml', import.meta.url), 'utf8')
  const push = triggerPaths(y, 'push')
  assert.ok(push.includes('packages/**'))
  assert.deepEqual(push, triggerPaths(y, 'pull_request'))
})

test('#3475: every POC watches its own pocs/<name>/** folder', () => {
  assert.ok(realPocs.length > 0)
  for (const p of realPocs) {
    assert.equal(p.watchPaths[0], `pocs/${p.app}/**`)
    assert.ok(!p.watchPaths.some(w => w.startsWith('apps/')))
  }
})

// ── computeMatrix: workflow_dispatch ──────────────────────────────────────────
test('dispatch honours production only for the explicit choice (#318 whitelist)', () => {
  assert.equal(computeMatrix({ event: 'workflow_dispatch', dispatchApp: 'fanfare', dispatchEnv: 'production', apps: APPS }).include[0].environment, 'production')
  assert.equal(computeMatrix({ event: 'workflow_dispatch', dispatchApp: 'fanfare', dispatchEnv: '', apps: APPS }).include[0].environment, 'staging')
  assert.equal(computeMatrix({ event: 'workflow_dispatch', dispatchApp: 'fanfare', dispatchEnv: 'prod', apps: APPS }).include[0].environment, 'staging') // typo ≠ production
})

test('dispatch for an unknown app yields an empty matrix', () => {
  assert.deepEqual(computeMatrix({ event: 'workflow_dispatch', dispatchApp: 'nope', apps: APPS }).include, [])
})

// ── resolveChangedFiles: the #1499 core (never a silent empty) ─────────────────
// Was `#2396: push diffs the WHOLE push (before..after)`. #5761 widens the range further: from
// the last fully successful push run, so every commit of a rebase merge still counts (#2396)
// AND the commits of a cancelled earlier push do too.
test('#2396: push diffs the WHOLE range since the last successful run, not just the last commit', () => {
  const git = fakeGit({
    ancestor: chain('base1', 'head1'),
    logs: { 'base1..head1': ['packages/crouton-bookings/a.vue', 'packages/crouton-sales/b.vue'] },
    diffs: { 'base1..head1': ['packages/crouton-sales/b.vue'] }
  })
  const r = resolveChangedFiles({ event: 'push', baseSha: 'ignored', headSha: 'head1', git, runs: [runOf(1, 'base1', 'success')], runId: 2 })
  assert.equal(r.source, 'push:last-success..head')
  assert.deepEqual(r.files, ['packages/crouton-bookings/a.vue', 'packages/crouton-sales/b.vue'])
})

test('#2396 end to end: a rebase merge whose LAST commit misses velo still deploys velo', () => {
  const { files } = resolveChangedFiles({
    event: 'push', headSha: 'head1', runs: [runOf(1, 'base1', 'success')], runId: 2,
    git: fakeGit({
      ancestor: chain('base1', 'head1'),
      logs: { 'base1..head1': ['packages/crouton-bookings/a.vue', 'packages/crouton-sales/b.vue'] }
    })
  })
  assert.deepEqual(names(computeMatrix({ event: 'push', changedFiles: files, apps: APPS })).sort(), ['fanfare', 'velo'])
})

// Was `push falls back to the first-parent diff when before is not an ancestor (force-push)`.
test('push skips a successful run that is not an ancestor (force-push) and uses an older one', () => {
  const git = fakeGit({
    ancestor: (a, b) => chain('old', 'head1')(a, b),
    logs: { 'old..head1': ['apps/velo/x.vue'] }
  })
  const r = resolveChangedFiles({ event: 'push', headSha: 'head1', git, runs: [runOf(2, 'rewritten', 'success'), runOf(1, 'old', 'success')], runId: 3 })
  assert.equal(r.base.head_sha, 'old')
  assert.deepEqual(r.files, ['apps/velo/x.vue'])
})

// Was `push falls back to the first-parent diff when before is the all-zero sha`.
test('push ignores the before-sha entirely (all-zero or not) and diffs from the last successful run', () => {
  const git = fakeGit({ ancestor: chain('base1', 'head1'), logs: { 'base1..head1': ['apps/velo/x.vue'] } })
  const r = resolveChangedFiles({ event: 'push', baseSha: '0'.repeat(40), headSha: 'head1', git, runs: [runOf(1, 'base1', 'success')], runId: 2 })
  assert.equal(r.source, 'push:last-success..head')
})

// Was `push throws (does NOT return empty) when no base resolves — the #1499 silent-skip guard`.
test('push with no successful run to diff from deploys every site, never an empty list', () => {
  const r = resolveChangedFiles({ event: 'push', headSha: 'head', git: fakeGit({}), runs: [runOf(1, 'x', 'failure')], runId: 2 })
  assert.equal(r.all, true)
  assert.equal(r.source, 'push:no-successful-base')
  assert.equal(computeMatrix({ event: 'push', all: true, apps: APPS }).include.length, APPS.length)
})

// Was `push with the all-zero before-sha and no HEAD~1 throws rather than emitting empty`.
test('push throws (does NOT guess) when the run list cannot be read — the #1499 silent-skip guard', () => {
  assert.throws(() => resolveChangedFiles({ event: 'push', headSha: 'head', git: fakeGit({}), runs: null, runId: 2 }), DetectError)
})

// ── #5761: a cancelled or failed push run's sites are picked up by the next one ─────
// Sites: A touches fanfare, B touches velo, C touches triage.
const FILE = { A: 'apps/fanfare/a.vue', B: 'apps/velo/b.vue', C: 'apps/triage/c.vue', D: 'packages/crouton-sales/d.ts' }
const pushEnv = (head, runId) => ({ EVENT: 'push', HEAD_SHA: head, BASE_SHA: 'before-is-ignored', GITHUB_RUN_ID: String(runId) })

for (const missed of ['cancelled', 'failure']) {
  // covers: T1
  test(`#5761 T1: A green, B ${missed}, C now → the sites of B and C deploy`, async () => {
    const git = fakeGit({ ancestor: chain('A', 'B', 'C'), logs: { 'A..C': [FILE.B, FILE.C] }, diffs: { 'A..C': [FILE.B, FILE.C] } })
    const runs = [runOf(3, 'C', null), runOf(2, 'B', missed), runOf(1, 'A', 'success')]
    const r = await detect({ env: pushEnv('C', 3), git, listRuns: async () => runs, apps: APPS })
    assert.deepEqual(names(r).sort(), ['triage', 'velo'])
    assert.ok(r.include.every(e => e.environment === 'staging'))
  })
}

// covers: T2
test('#5761 T2: two cancelled runs in a row → the next run has the sites of both', async () => {
  const git = fakeGit({ ancestor: chain('A', 'B', 'C', 'D'), logs: { 'A..D': [FILE.B, FILE.C, FILE.D] } })
  const runs = [runOf(4, 'D', null), runOf(3, 'C', 'cancelled'), runOf(2, 'B', 'cancelled'), runOf(1, 'A', 'success')]
  const r = await detect({ env: pushEnv('D', 4), git, listRuns: async () => runs, apps: APPS })
  assert.deepEqual(names(r).sort(), ['fanfare', 'triage', 'velo'])
})

// covers: T3
test('#5761 T3: the base is the closest ancestor, whatever the list order (dates are not used)', () => {
  const isAncestor = chain('A', 'B', 'C')
  for (const runs of [[runOf(1, 'A', 'success'), runOf(2, 'B', 'success')], [runOf(2, 'B', 'success'), runOf(1, 'A', 'success')]]) {
    assert.equal(pickPushBase({ runs, headSha: 'C', runId: 9, isAncestor }).head_sha, 'B')
  }
})
test('#5761 T3: a run still in progress never counts — the older base gives more sites', async () => {
  const isAncestor = chain('A', 'B', 'C')
  const runs = [runOf(3, 'C', null), runOf(2, 'B', null), runOf(1, 'A', 'success')]
  assert.equal(pickPushBase({ runs, headSha: 'C', runId: 3, isAncestor }).head_sha, 'A')
  const git = fakeGit({ ancestor: isAncestor, logs: { 'A..C': [FILE.B, FILE.C] } })
  const r = await detect({ env: pushEnv('C', 3), git, listRuns: async () => runs, apps: APPS })
  assert.deepEqual(names(r).sort(), ['triage', 'velo'])
})
test('#5761 T3: a re-run that was green before never takes itself (or its own commit) as base', () => {
  const runs = [runOf(3, 'C', 'success'), runOf(4, 'C', 'success'), runOf(2, 'B', 'success')]
  const base = pickPushBase({ runs, headSha: 'C', runId: 3, isAncestor: chain('A', 'B', 'C') })
  assert.equal(base.id, 2)
  assert.equal(pickPushBase({ runs: [runOf(3, 'C', 'success')], headSha: 'C', runId: 3, isAncestor: chain('C') }), null)
})

// covers: T4
test('#5761 T4: no successful run → every opted-in site goes to staging', async () => {
  const r = await detect({ env: pushEnv('C', 3), git: fakeGit({}), listRuns: async () => [runOf(3, 'C', null), runOf(2, 'B', 'cancelled')], apps: APPS })
  assert.deepEqual(names(r).sort(), ['fanfare', 'triage', 'velo'])
  assert.ok(r.include.every(e => e.environment === 'staging'))
  assert.equal(r.any, true)
})
test('#5761 T4: the run list cannot be read → detect throws (red run), never a guess', async () => {
  assert.throws(() => resolveChangedFiles({ event: 'push', headSha: 'C', git: fakeGit({}), runs: null }), DetectError)
  await assert.rejects(
    detect({ env: pushEnv('C', 3), git: fakeGit({}), listRuns: async () => { throw new DetectError('cannot read the deploy run list: 502') }, apps: APPS }),
    DetectError
  )
  await assert.rejects(detect({ env: pushEnv('C', 3), git: fakeGit({}), listRuns: async () => null, apps: APPS }), DetectError)
})

// covers: T5 — on a real throwaway git repository, through realGit.
function tempRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-detect-'))
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim()
  const ensureDir = path => mkdirSync(join(dir, path, '..'), { recursive: true })
  const put = (path, text) => {
    ensureDir(path)
    writeFileSync(join(dir, path), text)
  }
  const commit = (msg) => {
    git('add', '-A')
    git('commit', '-q', '-m', msg)
    return git('rev-parse', 'HEAD')
  }
  const move = (a, b) => {
    ensureDir(b)
    renameSync(join(dir, a), join(dir, b))
  }
  git('init', '-q', '-b', 'main')
  return { dir, git, put, commit, move }
}
async function matrixOnRepo(repo, base, head) {
  const r = await detect({ env: pushEnv(head, 9), git: realGit(repo.dir), listRuns: async () => [runOf(1, base, 'success')], apps: APPS })
  return names(r).sort()
}
test('#5761 T5: a change made and reverted between base and head still deploys its site', async () => {
  const repo = tempRepo()
  try {
    repo.put('apps/fanfare/a.txt', 'a\n')
    repo.put('apps/triage/t.txt', 'one\n')
    const base = repo.commit('base')
    repo.put('apps/triage/t.txt', 'two\n')
    repo.commit('change')
    repo.put('apps/triage/t.txt', 'one\n')
    repo.put('apps/fanfare/a.txt', 'b\n')
    const head = repo.commit('revert + fanfare')
    assert.deepEqual(await matrixOnRepo(repo, base, head), ['fanfare', 'triage'])
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})
test('#5761 T5: a file moved from site 1 to site 2 deploys both sites', async () => {
  const repo = tempRepo()
  try {
    repo.put('apps/fanfare/moved.txt', 'same content, long enough to be detected as a rename\n'.repeat(5))
    const base = repo.commit('base')
    repo.move('apps/fanfare/moved.txt', 'apps/velo/moved.txt')
    const head = repo.commit('move')
    assert.deepEqual(await matrixOnRepo(repo, base, head), ['fanfare', 'velo'])
  } finally {
    rmSync(repo.dir, { recursive: true, force: true })
  }
})

// covers: T6 — rule 2 on the text of deploy-app.yml: a re-started push deploy builds main.
const DEPLOY_APP = readFileSync(new URL('../.github/workflows/deploy-app.yml', import.meta.url), 'utf8')
const REF_EXPR = '${{ github.event_name == \'push\' && github.run_attempt != \'1\' && \'main\' || \'\' }}'
test('#5761 T6: the deploy job has exactly one checkout and it carries the re-run ref', () => {
  const job = DEPLOY_APP.slice(DEPLOY_APP.indexOf('\n  deploy:'))
  const lines = job.split('\n')
  const at = lines.findIndex(l => l.includes('uses: actions/checkout@'))
  assert.ok(at >= 0, 'no checkout in the deploy job')
  assert.equal(lines.filter(l => l.includes('actions/checkout@')).length, 1, 'a second checkout would undo the ref')
  assert.equal(lines[at + 1].trim(), 'with:')
  assert.equal(lines[at + 2].trim(), `ref: ${REF_EXPR}`)
})
test('#5761 T6: the ref expression is main only for a push started again', () => {
  const line = DEPLOY_APP.split('\n').find(l => l.trim().startsWith('ref: ${{'))
  const expr = line.trim().slice('ref: ${{'.length, -'}}'.length).trim()
  // GitHub expressions with text values: == / != compare strings, && / || return operands.
  const evaluate = github => new Function('github', `return (${expr.replace(/==/g, '===').replace(/!===/g, '!==')})`)(github)
  assert.equal(evaluate({ event_name: 'push', run_attempt: '1' }), '')
  assert.equal(evaluate({ event_name: 'push', run_attempt: '2' }), 'main')
  assert.equal(evaluate({ event_name: 'push', run_attempt: '10' }), 'main')
  assert.equal(evaluate({ event_name: 'pull_request', run_attempt: '2' }), '')
  assert.equal(evaluate({ event_name: 'workflow_dispatch', run_attempt: '2' }), '')
})

// covers: T7 — pull requests and manual starts are unchanged and never read the run list.
const noRuns = async () => {
  throw new Error('listRuns must not be called off push')
}
test('#5761 T7: a pull request gives today\'s matrix and never asks for the run list', async () => {
  const git = fakeGit({ resolvable: ['P'], diffs: { 'P...Q': ['packages/crouton-sales/x.ts', 'apps/triage/y.vue'] } })
  const r = await detect({ env: { EVENT: 'pull_request', BASE_SHA: 'P', HEAD_SHA: 'Q' }, git, listRuns: noRuns, apps: APPS })
  assert.deepEqual(r, computeMatrix({ event: 'pull_request', changedFiles: ['packages/crouton-sales/x.ts', 'apps/triage/y.vue'], apps: APPS }))
  assert.deepEqual(names(r).sort(), ['fanfare', 'triage'])
})
test('#5761 T7: a manual start gives today\'s matrix and never asks for the run list', async () => {
  const r = await detect({ env: { EVENT: 'workflow_dispatch', DISPATCH_APP: 'velo', DISPATCH_ENV: 'production' }, git: fakeGit({}), listRuns: noRuns, apps: APPS })
  assert.deepEqual(r, computeMatrix({ event: 'workflow_dispatch', dispatchApp: 'velo', dispatchEnv: 'production', apps: APPS }))
  assert.equal(r.include[0].environment, 'production')
})
test('#5761: an empty file list with a base on push still throws (#1499)', async () => {
  const git = fakeGit({ ancestor: chain('A', 'C') })
  await assert.rejects(detect({ env: pushEnv('C', 3), git, listRuns: async () => [runOf(1, 'A', 'success')], apps: APPS }), DetectError)
})

// Was `pull_request uses base..head`, asserting the two-dot form — the test pinned the bug
// (#2087). It passed because the old fake keyed everything as `a..b`, so it could not have
// noticed the difference it was asserting. Now it pins the merge-base diff.
test('pull_request uses base...head (merge base)', () => {
  const git = fakeGit({
    resolvable: ['prbase', 'prbase...prhead'],
    diffs: { 'prbase...prhead': ['apps/triage/x.vue'] },
  })
  const r = resolveChangedFiles({ event: 'pull_request', baseSha: 'prbase', headSha: 'prhead', git })
  assert.equal(r.source, 'pr:base...head')
  assert.deepEqual(r.files, ['apps/triage/x.vue'])
})

test('pull_request throws when the PR base sha will not resolve (no silent empty)', () => {
  const git = fakeGit({ resolvable: [] })
  assert.throws(() => resolveChangedFiles({ event: 'pull_request', baseSha: 'ghost', headSha: 'head', git }), DetectError)
})


/* ── #2087: a PR that has fallen behind its base must not inherit the base's changes ──
 *
 * THE INCIDENT. #2080 changed two files under packages/crouton-cli. `git diff BASE HEAD`
 * (two-dot) reported 21, including apps/{kassa,triage,velo}/nuxt.config.ts — files #2074 had
 * just added to main, which this branch simply didn't have yet. That scheduled all three app
 * deploys for a PR touching no app, and they failed, putting a red X on unrelated work.
 *
 * Two-dot is the symmetric difference of two TREES. "What did this PR change" is the diff
 * from the MERGE BASE — three-dot. These pin that, and the fake above is what makes them
 * capable of failing.
 */
test('#2087: a PR uses the THREE-dot diff, not two-dot', () => {
  const r = resolveChangedFiles({
    event: 'pull_request', baseSha: 'BASE', headSha: 'HEAD',
    git: fakeGit({
      resolvable: ['BASE', 'BASE...HEAD'],
      diffs: {
        // What main gained meanwhile (must NOT be attributed to this PR) …
        'BASE..HEAD': ['apps/velo/nuxt.config.ts', 'apps/kassa/package.json', 'packages/crouton-cli/lib/x.ts'],
        // … versus what the PR actually changed.
        'BASE...HEAD': ['packages/crouton-cli/lib/x.ts'],
      },
    }),
  })
  assert.deepEqual(r.files, ['packages/crouton-cli/lib/x.ts'])
  assert.equal(r.source, 'pr:base...head')
})

test('#2087 end to end: the stale-branch shape schedules NO deploys', () => {
  const { files } = resolveChangedFiles({
    event: 'pull_request', baseSha: 'BASE', headSha: 'HEAD',
    git: fakeGit({
      resolvable: ['BASE', 'BASE...HEAD'],
      diffs: {
        'BASE..HEAD': ['apps/velo/nuxt.config.ts', 'apps/triage/nuxt.config.ts', 'packages/crouton-cli/lib/x.ts'],
        'BASE...HEAD': ['packages/crouton-cli/lib/x.ts'],
      },
    }),
  })
  const { include, any } = computeMatrix({ event: 'pull_request', changedFiles: files, apps: APPS })
  assert.deepEqual(include, [], 'a crouton-cli-only PR must deploy nothing')
  assert.equal(any, false)
})

test('#2087: an unresolvable merge base FAILS rather than falling back to two-dot', () => {
  assert.throws(
    () => resolveChangedFiles({
      event: 'pull_request', baseSha: 'BASE', headSha: 'HEAD',
      git: fakeGit({ resolvable: ['BASE'], diffs: { 'BASE..HEAD': ['apps/velo/x.ts'] }, mergeBase: false }),
    }),
    DetectError,
    'silently using two-dot IS the bug — a shallow checkout must be loud',
  )
})

test('#2087: a PR that really does touch an app still deploys it', () => {
  const { files } = resolveChangedFiles({
    event: 'pull_request', baseSha: 'BASE', headSha: 'HEAD',
    git: fakeGit({ resolvable: ['BASE', 'BASE...HEAD'], diffs: { 'BASE...HEAD': ['apps/velo/app/x.vue'] } }),
  })
  const { include } = computeMatrix({ event: 'pull_request', changedFiles: files, apps: APPS })
  assert.deepEqual(include.map(i => i.app), ['velo'])
})

// Was `#2087: the push path is untouched — still first-parent two-dot`. The push path never uses
// the PR's three-dot diff: it is the first-parent log plus the two-dot diff from the base.
test('#2087: the push path never uses the three-dot diff — first-parent log + two-dot from the base', () => {
  const r = resolveChangedFiles({
    event: 'push', baseSha: 'BEFORE', headSha: 'HEAD', runs: [runOf(1, 'BASE', 'success')], runId: 2,
    git: fakeGit({
      ancestor: chain('BASE', 'HEAD'),
      logs: { 'BASE..HEAD': ['apps/velo/x.ts'] },
      diffs: { 'BASE..HEAD': ['apps/velo/x.ts'], 'BASE...HEAD': ['apps/triage/wrong.ts'] }
    }),
  })
  assert.equal(r.source, 'push:last-success..head')
  assert.deepEqual(r.files, ['apps/velo/x.ts'])
})

// ── #2397: watchPaths derived from package.json ──────────────────────────────

test('#2397: every @fyit/* dep (deps + devDeps) becomes a packages/<pkg>/** watch path', () => {
  const w = deriveWatchPaths({
    app: 'velo',
    pkg: {
      dependencies: { '@fyit/crouton-core': 'workspace:*', '@fyit/crouton-maps': 'workspace:*', nuxt: 'catalog:' },
      devDependencies: { '@fyit/crouton-cli': 'workspace:*', wrangler: 'catalog:' }
    }
  })
  assert.deepEqual(w, [
    'apps/velo/**', 'pnpm-lock.yaml',
    'packages/crouton-core/**', 'packages/crouton-maps/**', 'packages/crouton-cli/**'
  ])
})

test('#2397: explicit watchPaths are kept and deduplicated against the derived set', () => {
  const w = deriveWatchPaths({
    app: 'velo',
    pkg: { dependencies: { '@fyit/crouton-core': 'workspace:*' } },
    explicit: ['apps/velo/**', 'packages/crouton-core/**', 'packages/crouton/**', '']
  })
  assert.deepEqual(w, ['apps/velo/**', 'pnpm-lock.yaml', 'packages/crouton-core/**', 'packages/crouton/**'])
})

test('#2397: an app with no package.json still watches itself and the lockfile', () => {
  assert.deepEqual(deriveWatchPaths({ app: 'x' }), ['apps/x/**', 'pnpm-lock.yaml'])
})

test('#2397 regression: a crouton-maps change deploys velo even though deploy.config.json never listed it', () => {
  const velo = {
    app: 'velo',
    watchPaths: deriveWatchPaths({ app: 'velo', pkg: { dependencies: { '@fyit/crouton-maps': 'workspace:*' } }, explicit: ['packages/crouton-core/**'] })
  }
  const { include } = computeMatrix({ event: 'push', changedFiles: ['packages/crouton-maps/app/x.vue'], apps: [velo] })
  assert.deepEqual(include.map(i => i.app), ['velo'])
})

test('#2397: transitive @fyit deps are watched too (velo gets crouton-auth through crouton-core)', () => {
  const workspace = {
    '@fyit/crouton-core': { dependencies: { '@fyit/crouton-auth': 'workspace:*', '@fyit/crouton-i18n': 'workspace:*' } },
    '@fyit/crouton-auth': { dependencies: { '@fyit/crouton-core': 'workspace:*' } } // cycle must terminate
  }
  const w = deriveWatchPaths({
    app: 'velo',
    pkg: { dependencies: { '@fyit/crouton-core': 'workspace:*' } },
    readPkg: n => workspace[n] || null
  })
  assert.deepEqual(w, [
    'apps/velo/**', 'pnpm-lock.yaml',
    'packages/crouton-core/**', 'packages/crouton-auth/**', 'packages/crouton-i18n/**'
  ])
})

// covers: T1 — the per-app staging review opt-in (#5295) reaches the matrix entry.
test('#5295: computeMatrix carries stagingReviewTools true for an opted-in app, false otherwise', () => {
  const apps = [
    { ...APPS[2], stagingReviewTools: true },
    { ...APPS[1] }
  ]
  const r = computeMatrix({ event: 'push', changedFiles: ['pnpm-lock.yaml'], apps })
  const by = Object.fromEntries(r.include.map(e => [e.app, e.stagingReviewTools]))
  assert.deepEqual(by, { velo: true, triage: false })
  const d = computeMatrix({ event: 'workflow_dispatch', dispatchApp: 'velo', apps })
  assert.equal(d.include[0].stagingReviewTools, true)
})

// covers: T1
test('#5295: loadApps gives velo stagingReviewTools true and every other app false', () => {
  const flags = Object.fromEntries(realApps.map(a => [a.app, a.stagingReviewTools]))
  assert.equal(flags.velo, true)
  for (const [app, v] of Object.entries(flags)) if (app !== 'velo') assert.equal(v, false, app)
  for (const p of realPocs) assert.equal(p.stagingReviewTools, false, p.app)
})
