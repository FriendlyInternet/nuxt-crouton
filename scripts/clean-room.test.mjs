// Tests for scripts/clean-room.mjs (#3394) — the pure helpers behind the clean-room job.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildScript, compareIntegrities, lockIntegrities, parseCommands, tarballIntegrity } from './clean-room.mjs'

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@fyit/crouton-core':
        specifier: ^0.1.0
        version: 0.1.0(vue@3.5.0)

packages:

  '@babel/core@7.26.0':
    resolution: {integrity: sha512-babel==}
    engines: {node: '>=6.9.0'}

  '@fyit/crouton-auth@0.1.0':
    resolution: {integrity: sha512-AUTH+/==, tarball: http://localhost:4873/@fyit/crouton-auth/-/crouton-auth-0.1.0.tgz}

  '@fyit/crouton-core@0.1.0':
    resolution: {integrity: sha512-CORE==}
    peerDependencies:
      vue: ^3.5.0

  vue@3.5.0:
    resolution: {integrity: sha512-vue==}

snapshots:

  '@fyit/crouton-ghost@0.1.0':
    resolution: {integrity: sha512-GHOST==}
`

// covers: T1
test('tarballIntegrity gives the sha512 string pnpm writes into a lockfile', () => {
  // sha512('hello') in base64, precomputed
  assert.equal(
    tarballIntegrity(Buffer.from('hello')),
    'sha512-m3HSJL1i83hdltRq0+o9czGb+8KJDKra4t/3JRlnPKcjI8PZm6XBHXx6zG4UuMXaDEZjR1wuXDre9G9zvN7AQw==',
  )
})

// covers: T2
test('lockIntegrities pulls every @fyit entry from the packages section and ignores the rest', () => {
  const m = lockIntegrities(LOCK)
  assert.deepEqual([...m], [
    ['@fyit/crouton-auth@0.1.0', 'sha512-AUTH+/=='],
    ['@fyit/crouton-core@0.1.0', 'sha512-CORE=='],
  ])
  assert.equal(lockIntegrities('lockfileVersion: \'9.0\'\n\npackages:\n\n  vue@3.5.0:\n    resolution: {integrity: sha512-vue==}\n').size, 0)
  assert.equal(lockIntegrities('').size, 0)
})

// covers: T3
test('compareIntegrities: ok per match, names mismatch and unknown packages, zero entries is a problem', () => {
  const manifest = [
    { name: '@fyit/crouton-auth', version: '0.1.0', integrity: 'sha512-AUTH+/==' },
    { name: '@fyit/crouton-core', version: '0.1.0', integrity: 'sha512-OTHER==' },
  ]
  const lock = new Map([
    ['@fyit/crouton-auth@0.1.0', 'sha512-AUTH+/=='],
    ['@fyit/crouton-core@0.1.0', 'sha512-CORE=='],
    ['@fyit/crouton-pages@0.1.0', 'sha512-PAGES=='],
  ])
  const r = compareIntegrities(lock, manifest)
  assert.deepEqual(r.ok, ['@fyit/crouton-auth 0.1.0 — local ✓'])
  assert.equal(r.problems.length, 2)
  assert.match(r.problems[0], /^@fyit\/crouton-core 0\.1\.0 — integrity/)
  assert.match(r.problems[1], /^@fyit\/crouton-pages 0\.1\.0 — not in the packed manifest/)

  const empty = compareIntegrities(new Map(), manifest)
  assert.deepEqual(empty.ok, [])
  assert.equal(empty.problems.length, 1)
  assert.match(empty.problems[0], /no @fyit/)
})

// covers: T4
test('parseCommands drops comments and blanks, keeps order; the shipped command file is init/cd/install', () => {
  assert.deepEqual(parseCommands('# c\n\n  a b \n#x\nc\n'), ['a b', 'c'])
  const shipped = parseCommands(readFileSync(new URL('./clean-room/commands.txt', import.meta.url), 'utf8'))
  assert.deepEqual(shipped, ['npx -y @fyit/crouton-cli init my-site --site', 'cd my-site', 'pnpm install'])
  assert.ok(!shipped.some(c => /pnpm dev/.test(c)))
})

test('buildScript runs every command under set -euo pipefail and records the final folder', () => {
  const s = buildScript(['cd my-site', 'echo "it\'s"'], '/tmp/x dir')
  assert.match(s, /^#!\/usr\/bin\/env bash\nset -euo pipefail\ntrap /)
  assert.ok(s.includes(`CR_LINE=1; CR_CMD='cd my-site'\n`))
  assert.ok(s.includes(`CR_LINE=2; CR_CMD='echo "it'\\''s"'\n`))
  assert.ok(s.indexOf('cd my-site') < s.indexOf('pwd >'))
  assert.ok(s.trimEnd().endsWith(`pwd > '/tmp/x dir'`))
})
