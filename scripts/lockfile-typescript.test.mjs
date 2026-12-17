// Regression guard for #5328: TypeScript 7 must stay out of the install.
// fallow-type-aware pulled in typescript@7.0.2, and a warm `pnpm install`
// then moved thousands of lockfile lines (and peers) onto TS 7.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
const lockfile = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')

// covers: T1
test('root package.json overrides typescript repo-wide to the catalog', () => {
  const overrides = pkg.pnpm?.overrides ?? {}
  assert.equal(overrides.typescript, 'catalog:')
  assert.ok(!('vue>typescript' in overrides), 'the vue-only override is superseded by the repo-wide one')
})

// covers: T1
test('fallow-type-aware is an ignored optional dependency', () => {
  assert.ok(
    (pkg.pnpm?.ignoredOptionalDependencies ?? []).includes('fallow-type-aware'),
    'pnpm.ignoredOptionalDependencies must list fallow-type-aware'
  )
})

// covers: T1
test('the lockfile resolves exactly one TypeScript, matching the catalog major', () => {
  const catalogMatch = workspace.match(/^\s+typescript:\s*['"]?\^?(\d+)\./m)
  assert.ok(catalogMatch, 'pnpm-workspace.yaml catalog must declare typescript')
  const catalogMajor = catalogMatch[1]

  const versions = new Set(
    [...lockfile.matchAll(/^ {2}typescript@([^:\s]+):/gm)].map(m => m[1])
  )
  assert.equal(versions.size, 1, `expected one typescript version, found: ${[...versions].join(', ')}`)
  const [version] = versions
  assert.ok(!version.startsWith('7.'), `typescript ${version} must not be 7.x`)
  assert.equal(version.split('.')[0], catalogMajor, `typescript ${version} must match catalog major ${catalogMajor}`)
})

// covers: T1
test('the lockfile has no fallow-type-aware package entry', () => {
  assert.doesNotMatch(lockfile, /^ {2}fallow-type-aware@/m)
})
