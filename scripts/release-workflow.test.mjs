/** #3395 — text checks that the release wiring keeps its safety rules. node --test scripts/release-workflow.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
// comment lines dropped: the rules are about what runs, and the comments explain them in the same words
const yml = read('.github/workflows/release.yml').split('\n').filter(l => !/^\s*#/.test(l)).join('\n')
// one job's text: from `  <name>:` to the next top-level job (or the end)
const job = (name) => {
  const start = yml.indexOf(`\n  ${name}:\n`)
  assert.ok(start > 0, `job ${name} exists`)
  const rest = yml.slice(start + 1)
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}

test('runs on push to main and on a dispatch with a dry_run boolean, one non-cancelling group', () => {
  assert.match(yml, /push:\n\s+branches: \[main\]/)
  assert.match(yml, /workflow_dispatch:\n\s+inputs:\n\s+dry_run:[\s\S]*?type: boolean\n\s+default: false/)
  assert.match(yml, /concurrency:\n\s+group: release\n\s+cancel-in-progress: false/)
})

test('a real publish is locked to main: the guard step fails loudly, the publish if: names refs/heads/main', () => {
  const g = job('guard')
  assert.match(g, /::error::A real publish only runs from main/)
  assert.match(g, /exit 1/)
  assert.match(g, /"\$\{\{ inputs\.dry_run \}\}" != "true"/)
  assert.match(g, /\$GITHUB_REF" != "refs\/heads\/main"/)
  assert.match(job('publish'), /if: needs\.should-publish\.outputs\.publish == 'true' && \(inputs\.dry_run \|\| github\.ref == 'refs\/heads\/main'\)/)
  for (const j of ['version', 'should-publish']) assert.match(job(j), /needs: guard/)
})

// covers: T1
test('a real publish runs in the npm-publish environment; a dry run uses none (#5066)', () => {
  assert.ok(job('publish').includes("\n    environment: ${{ !inputs.dry_run && 'npm-publish' || '' }}\n"), 'publish job carries the exact environment line')
})

test('publish needs the clean room and never overrides it with always()', () => {
  const p = job('publish')
  assert.match(p, /needs: \[should-publish, clean-room\]/)
  // no job-level if: overrides a failed/skipped need (the repo's Save GitHub call count step may use always())
  assert.deepEqual(yml.split('\n').filter(l => /^ {4}if:/.test(l) && /always\(\)/.test(l)), [])
  const publishStep = p.slice(p.indexOf('- name: Publish every public package'), p.indexOf('- name: Explain a failed publish'))
  assert.doesNotMatch(publishStep, /always\(\)|continue-on-error/)
  assert.match(job('clean-room'), /uses: \.\/\.github\/workflows\/clean-room\.yml/)
  assert.match(job('clean-room'), /if: needs\.should-publish\.outputs\.publish == 'true'/)
})

test('should-publish checks every public package (publicPackages), not one hard-coded name', () => {
  const s = job('should-publish')
  assert.match(s, /publicPackages\('\.'\)/)
  assert.match(s, /missingOnNpm\(publicPackages\('\.'\), \{ withVersion: true \}\)/)
  assert.match(s, /pendingChangesets/)
  assert.doesNotMatch(s, /@fyit\/crouton-core/)
})

// covers: T1
test('changesets/action: pinned, App token via github-token, version, no publish input', () => {
  const v = job('version')
  assert.match(v, /uses: changesets\/action@a45c4d594aa4e2c509dc14a9f2b3b67ba3780d0d # v1\.9\.0/)
  assert.match(v, /github-token: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  assert.match(v, /\n\s+version: pnpm release:version/)
  assert.doesNotMatch(v, /publish-script:|\n\s+publish:/)
  assert.match(v, /createGithubReleases: false/)
  const scripts = JSON.parse(read('package.json')).scripts
  assert.match(scripts['release:version'], /^changeset version && pnpm install --lockfile-only$/)
})

test('the version job checks out with the App token, not the default token', () => {
  const v = job('version')
  assert.match(v, /actions\/checkout@[^\n]+\n\s+with:\n\s+token: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  assert.ok(v.indexOf('create-github-app-token') < v.indexOf('actions/checkout'))
})

test('publish uses trusted publishing: id-token, npm >= 11.5.1, provenance, no stored token', () => {
  const p = job('publish')
  assert.match(p, /id-token: write/)
  assert.match(p, /contents: write/)
  assert.match(p, /npm i -g npm@\^11\.5\.1/)
  assert.match(p, /NPM_CONFIG_PROVENANCE: 'true'/)
  assert.match(p, /pnpm publish -r --access public --no-git-checks/)
  assert.match(p, /pnpm install --frozen-lockfile\n/, 'install with scripts on so prepack builds run')
  assert.doesNotMatch(yml, /NPM_TOKEN|NODE_AUTH_TOKEN|_authToken/)
  assert.match(p, /RELEASING\.md/)
})

test('the tag step does not run on a dry run', () => {
  assert.match(job('publish'), /- name: Tag the release\n\s+if: \$\{\{ !inputs\.dry_run \}\}[\s\S]*pnpm changeset tag && git push origin --tags/)
})

test('the automerge workflow treats changeset-release/main as a main leaf and never starts the resolver for it', () => {
  const a = read('.github/workflows/automerge-epic-subpr.yml')
  assert.match(a, /const leafToMain = pr\.base\.ref === 'main' && \(pr\.head\.ref\.startsWith\('work-'\) \|\| pr\.head\.ref === 'changeset-release\/main'\)/)
  assert.match(a, /if \(\(epicToMain \|\| leafToMain\) && state === 'dirty' && pr\.head\.ref !== 'changeset-release\/main'\)/)
})

// covers: T2
test('the merge evaluator wraps ownerMergeGo in carryReleaseOk so a rebuild with the same release keeps the ok (#5127)', () => {
  const a = read('.github/workflows/automerge-epic-subpr.yml')
  assert.match(a, /const go = await carryReleaseOk\(\{[^\n]*commits: prCommits[^\n]*comments: prComments[^\n]*go: ownerMergeGo\(/)
})

test('the old hand publish path is gone; clean-room.yml names its caller', () => {
  const scripts = JSON.parse(read('package.json')).scripts
  for (const k of ['publish:packages', 'publish:packages:dry', 'publish:packages:skip-build', 'release']) assert.equal(scripts[k], undefined, k)
  assert.equal(scripts.changeset, 'changeset')
  assert.equal(scripts.version, 'changeset version')
  assert.equal(existsSync(new URL('./publish-packages.sh', import.meta.url)), false)
  assert.match(read('.github/workflows/clean-room.yml'), /Called by release\.yml before every publish \(#3395\)\./)
})
