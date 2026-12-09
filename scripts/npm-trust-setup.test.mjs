// #3395 — the one-time npm setup helpers and the npm lookups release.yml's should-publish uses.
//   node --test scripts/npm-trust-setup.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npmVersionOk, placeholderManifest, trustArgs, pendingChangesets, missingOnNpm, alreadyTrusted } from './npm-trust-setup.mjs'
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

test('alreadyTrusted needs both this repo and release.yml', () => {
  assert.equal(alreadyTrusted('github  FriendlyInternet/nuxt-crouton  release.yml'), true)
  assert.equal(alreadyTrusted('github  FriendlyInternet/nuxt-crouton  ci.yml'), false)
  assert.equal(alreadyTrusted(''), false)
})
