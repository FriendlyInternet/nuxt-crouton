/**
 * Contract for scripts/deploy-detect.mjs — the #1499 fix. Proves the detect decision:
 *   • never launders a failed diff into a silent empty result (fail loud / fall back),
 *   • prefers the merge's first-parent diff on push-to-main,
 *   • reproduces the watchPath matching of the old bash `[[ $f == $pat ]]` exactly, and
 *   • a crouton-sales-only merge always puts the consuming app (fanfare) in the matrix.
 *
 *   node --test scripts/deploy-detect.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  watchPathToRegExp, fileMatchesAny, computeMatrix, resolveChangedFiles, DetectError, ZERO_SHA,
  deriveWatchPaths, loadApps
} from './deploy-detect.mjs'

// A stand-in for the injected git: declared-resolvable refs + canned diffs.
//
// `diffs` keys are the literal ref expression, so a test can give DIFFERENT answers for
// `a..b` and `a...b` (#2087). The old fake had only `diff(a, b)` keyed `a..b`, so two-dot
// and three-dot were indistinguishable to it — every test passed against the wrong diff
// form because the fake shared the code's assumption. `isResolvable` covers `a...b` too,
// which is how the merge-base guard is exercised.
const fakeGit = ({ resolvable = [], diffs = {}, mergeBase = true, ancestor = true }) => ({
  isResolvable: ref => resolvable.includes(ref),
  diff: (a, b) => diffs[`${a}..${b}`] || [],
  diffFrom: (a, b) => diffs[`${a}...${b}`] || [],
  // Its own knob, because it is its own git question (`git merge-base`). The first cut of
  // this fix expressed it as isResolvable('a...b'); the fake said yes, real git says no —
  // a range is not a commit — and the guard threw on every PR (#2087).
  hasMergeBase: () => mergeBase,
  // `git merge-base --is-ancestor before after` — false for a force-push / rewritten history.
  isAncestor: () => ancestor
})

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
// Was `push prefers the first-parent diff (HEAD~1..HEAD)` — that pinned #2396. HEAD~1..HEAD
// is only the net change when the push is ONE merge commit. A rebase merge (the repo's
// no-squash policy) pushes N commits; HEAD~1..HEAD then sees only the last one, so apps that
// only an earlier commit touched were silently not deployed.
test('#2396: push diffs the WHOLE push (before..after), not just the last commit', () => {
  const git = fakeGit({
    resolvable: ['base1', 'HEAD~1'],
    diffs: {
      'base1..head1': ['packages/crouton-bookings/a.vue', 'packages/crouton-sales/b.vue'],
      'HEAD~1..HEAD': ['packages/crouton-sales/b.vue']
    }
  })
  const r = resolveChangedFiles({ event: 'push', baseSha: 'base1', headSha: 'head1', git })
  assert.equal(r.source, 'push:before..after')
  assert.deepEqual(r.files, ['packages/crouton-bookings/a.vue', 'packages/crouton-sales/b.vue'])
})

test('#2396 end to end: a rebase merge whose LAST commit misses velo still deploys velo', () => {
  const { files } = resolveChangedFiles({
    event: 'push', baseSha: 'base1', headSha: 'head1',
    git: fakeGit({
      resolvable: ['base1', 'HEAD~1'],
      diffs: { 'base1..head1': ['packages/crouton-bookings/a.vue', 'packages/crouton-sales/b.vue'], 'HEAD~1..HEAD': ['packages/crouton-sales/b.vue'] }
    })
  })
  assert.deepEqual(names(computeMatrix({ event: 'push', changedFiles: files, apps: APPS })).sort(), ['fanfare', 'velo'])
})

test('push falls back to the first-parent diff when before is not an ancestor (force-push)', () => {
  const git = fakeGit({ resolvable: ['base1', 'HEAD~1'], ancestor: false, diffs: { 'HEAD~1..HEAD': ['apps/velo/x.vue'] } })
  const r = resolveChangedFiles({ event: 'push', baseSha: 'base1', headSha: 'head1', git })
  assert.equal(r.source, 'push:first-parent')
  assert.deepEqual(r.files, ['apps/velo/x.vue'])
})

test('push falls back to the first-parent diff when before is the all-zero sha', () => {
  const git = fakeGit({ resolvable: ['HEAD~1'], diffs: { 'HEAD~1..HEAD': ['apps/velo/x.vue'] } })
  const r = resolveChangedFiles({ event: 'push', baseSha: ZERO_SHA, headSha: 'head1', git })
  assert.equal(r.source, 'push:first-parent')
})

test('push throws (does NOT return empty) when no base resolves — the #1499 silent-skip guard', () => {
  const git = fakeGit({ resolvable: [] }) // neither HEAD~1 nor the before-sha resolve
  assert.throws(() => resolveChangedFiles({ event: 'push', baseSha: 'ghost', headSha: 'head', git }), DetectError)
})

test('push with the all-zero before-sha and no HEAD~1 throws rather than emitting empty', () => {
  const git = fakeGit({ resolvable: [] })
  assert.throws(() => resolveChangedFiles({ event: 'push', baseSha: ZERO_SHA, headSha: 'head', git }), DetectError)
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

test('#2087: the push path is untouched — still first-parent two-dot', () => {
  const r = resolveChangedFiles({
    event: 'push', baseSha: 'BEFORE', headSha: 'HEAD',
    git: fakeGit({ resolvable: ['HEAD~1'], diffs: { 'HEAD~1..HEAD': ['apps/velo/x.ts'] } }),
  })
  assert.equal(r.source, 'push:first-parent')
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
