// #4727 — the two critical `pnpm audit` findings sat in release tools: `tar` 6.2.1 (reached only
// through the unused `changelogithub`) and `cross-spawn` 7.0.6 (via @changesets/cli > spawndamnit).
// These cases pin the fix against the REAL root package.json, pnpm-lock.yaml and installed
// changesets CLI, so a later install that brings either back goes red.
// `pnpm audit` itself is not run here: it asks the live registry, whose advisory list changes
// daily, so it would fail unrelated PRs. Instead we check the exact versions the advisories name.
// Needs installed packages (the changeset CLI), so it runs in the "Build packages" job.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// Every resolved `name@version` key in the lockfile's packages/snapshots sections.
const resolved = (name) => {
  const re = new RegExp(`^  '?${name.replace(/[/@]/g, '\\$&')}@(\\d+\\.\\d+\\.\\d+)[^:]*'?:`, 'gm')
  return [...new Set([...lock.matchAll(re)].map((m) => m[1]))]
}
const atLeast = (v, min) => {
  const a = v.split('.').map(Number)
  const b = min.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return true
}

test('audit step 1: no tar 6.x is resolved (the critical tar advisory)', () => {
  const tars = resolved('tar')
  assert.ok(tars.length > 0, 'expected tar to be resolved somewhere in the lockfile')
  assert.deepEqual(tars.filter((v) => !atLeast(v, '7.0.0')), [], `tar versions: ${tars.join(', ')}`)
})

test('audit step 1: every cross-spawn 7.x is >= 7.1.0 (the critical cross-spawn advisory)', () => {
  const spawns = resolved('cross-spawn')
  assert.ok(spawns.length > 0, 'expected cross-spawn to be resolved somewhere in the lockfile')
  assert.deepEqual(
    spawns.filter((v) => v.startsWith('7.') && !atLeast(v, '7.1.0')),
    [],
    `cross-spawn versions: ${spawns.join(', ')}`,
  )
})

test('step 3: changelogithub is gone from package.json, the lockfile and the repo root', () => {
  assert.equal(pkg.devDependencies?.changelogithub, undefined)
  assert.equal(pkg.dependencies?.changelogithub, undefined)
  assert.equal(pkg.scripts?.changelog, undefined)
  assert.doesNotMatch(lock, /changelogithub/)
  assert.equal(existsSync(join(root, 'changelogithub.config.ts')), false)
  assert.doesNotMatch(readFileSync(join(root, '.fallowrc.json'), 'utf8'), /changelogithub/)
})

test('step 2: the changesets CLI still runs (`changeset --help`)', () => {
  const bin = join(root, 'node_modules', '.bin', 'changeset')
  assert.ok(existsSync(bin), `changeset CLI not installed at ${bin} — run pnpm install`)
  const r = spawnSync(bin, ['--help'], { cwd: root, encoding: 'utf8' })
  assert.equal(r.status, 0, `changeset --help exited ${r.status}: ${r.stderr}`)
  assert.match(r.stdout + r.stderr, /changeset/i)
})
