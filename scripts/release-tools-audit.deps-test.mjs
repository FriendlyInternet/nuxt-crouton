// #4727 — the two critical `pnpm audit` findings sat in release tools: `tar` 6.2.1 and
// `cross-spawn` 7.0.6. These cases read the real pnpm-lock.yaml and check the exact versions the
// advisories name, so a later install that brings either back goes red. (`pnpm audit` itself is
// not run: its live advisory list changes daily and would fail unrelated PRs.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')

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
