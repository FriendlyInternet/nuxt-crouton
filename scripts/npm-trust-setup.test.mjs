// #3395 — the one-time npm setup helpers and the npm lookups release.yml's should-publish uses.
//   node --test scripts/npm-trust-setup.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npmVersionOk, placeholderManifest, trustArgs, pendingChangesets, missingOnNpm, parseTrustList, trustState, environmentProblem, ENVIRONMENT } from './npm-trust-setup.mjs'
import { publicPackages } from './pack-check.mjs'

test('npmVersionOk: 11.15.0 or newer', () => {
  assert.equal(npmVersionOk('11.14.9'), false)
  assert.equal(npmVersionOk('10.9.2'), false)
  assert.equal(npmVersionOk('11.15.0'), true)
  assert.equal(npmVersionOk('12.2.3'), true)
  assert.equal(npmVersionOk('11.15.0\n'), true)
  assert.equal(npmVersionOk(''), false)
})

test('placeholderManifest: placeholder version, this repo, no dependencies', () => {
  const m = placeholderManifest({ name: '@fyit/crouton-layout', version: '0.1.0', dependencies: { a: '1' }, peerDependencies: { b: '1' } })
  assert.equal(m.name, '@fyit/crouton-layout')
  assert.equal(m.version, '0.0.0-placeholder')
  assert.equal(m.repository.url, 'git+https://github.com/FriendlyInternet/nuxt-crouton.git')
  assert.equal(m.dependencies, undefined)
  assert.equal(m.peerDependencies, undefined)
})

test('trustArgs: this repo, release.yml, --allow-publish', () => {
  const a = trustArgs('@fyit/crouton-core')
  assert.deepEqual(a.slice(0, 3), ['trust', 'github', '@fyit/crouton-core'])
  assert.ok(a.includes('--allow-publish'))
  assert.equal(a[a.indexOf('--file') + 1], 'release.yml')
  assert.equal(a[a.indexOf('--repo') + 1], 'FriendlyInternet/nuxt-crouton')
})

// covers: T2
test('trustArgs: only the npm-publish environment may publish (#5066)', () => {
  assert.equal(ENVIRONMENT, 'npm-publish')
  const a = trustArgs('@fyit/crouton-core')
  assert.equal(a[a.indexOf('--environment') + 1], 'npm-publish')
})

test('pendingChangesets ignores README.md and non-md files', () => {
  const root = mkdtempSync(join(tmpdir(), 'cs-'))
  assert.deepEqual(pendingChangesets(root), [])
  mkdirSync(join(root, '.changeset'))
  writeFileSync(join(root, '.changeset', 'README.md'), '')
  writeFileSync(join(root, '.changeset', 'config.json'), '{}')
  assert.deepEqual(pendingChangesets(root), [])
  writeFileSync(join(root, '.changeset', 'big-cats.md'), '---\n---\n')
  assert.deepEqual(pendingChangesets(root), ['big-cats.md'])
})

test('missingOnNpm over the real public package list: every package is checked, a partial publish is retried', () => {
  const entries = publicPackages(join(import.meta.dirname, '..'))
  assert.ok(entries.length > 1)
  const asked = []
  const first = entries[0].pkg
  // crouton-core-style partial publish: only the first package's version is on npm
  const view = (spec) => { asked.push(spec); return spec === `${first.name}@${first.version}` ? first.version : '' }
  const missing = missingOnNpm(entries, { withVersion: true, view })
  assert.equal(asked.length, entries.length)
  assert.equal(missing.length, entries.length - 1)
  assert.ok(!missing.includes(`${first.name}@${first.version}`))
  assert.deepEqual(missingOnNpm(entries, { withVersion: true, view: () => '1.0.0' }), [])
  assert.ok(missingOnNpm(entries, { view: (s) => (s.includes('@', 1) ? '' : 'x') }).length === 0, 'without withVersion only the name is asked')
})

const rec = (extra = {}) => ({ id: 'abc-1', type: 'github', file: 'release.yml', repository: 'FriendlyInternet/nuxt-crouton', ...extra })

// covers: T3
test('parseTrustList: npm --json output with zero, one and two records', () => {
  assert.deepEqual(parseTrustList(''), [])
  assert.deepEqual(parseTrustList('\n\n'), [])
  assert.deepEqual(parseTrustList(undefined), [])
  const one = `\n${JSON.stringify(rec(), null, 2)}\n\n`
  assert.deepEqual(parseTrustList(one), [rec()])
  const withPerms = rec({ id: 'abc-2', environment: 'npm-publish', permissions: ['createPackage', 'publish'] })
  const two = `\n${JSON.stringify(rec(), null, 2)}\n\n${JSON.stringify(withPerms, null, 2)}\n\n`
  const parsed = parseTrustList(two)
  assert.equal(parsed.length, 2)
  assert.deepEqual(parsed[1], withPerms)
})

// covers: T4
test('trustState: ok with the environment, replace without it, missing otherwise', () => {
  assert.deepEqual(trustState([rec({ environment: 'npm-publish' })]), { state: 'ok' })
  assert.deepEqual(trustState([rec()]), { state: 'replace', id: 'abc-1' })
  assert.deepEqual(trustState([rec({ environment: 'other' })]), { state: 'replace', id: 'abc-1' })
  assert.deepEqual(trustState([]), { state: 'missing' })
  assert.deepEqual(trustState([rec({ repository: 'someone/else' })]), { state: 'missing' })
  assert.deepEqual(trustState([rec({ file: 'ci.yml' })]), { state: 'missing' })
})

// covers: T5
test('environmentProblem: only an npm-publish environment limited to the main branch passes', () => {
  const custom = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }
  const step0 = /RELEASING\.md, One-time setup, step 0$/
  assert.match(environmentProblem(null, null), step0)
  assert.match(environmentProblem({ deployment_branch_policy: null }, null), step0)
  assert.match(environmentProblem({ deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }, null), step0)
  assert.match(environmentProblem(custom, { branch_policies: [{ name: 'main', type: 'branch' }, { name: 'dev', type: 'branch' }] }), step0)
  assert.match(environmentProblem(custom, { branch_policies: [{ name: 'master', type: 'branch' }] }), step0)
  assert.match(environmentProblem(custom, { branch_policies: [{ name: 'main', type: 'tag' }] }), step0)
  assert.match(environmentProblem(custom, { branch_policies: [] }), step0)
  assert.equal(environmentProblem(custom, { branch_policies: [{ name: 'main', type: 'branch' }] }), null)
  assert.equal(environmentProblem(custom, { branch_policies: [{ name: 'main' }] }), null)
})
