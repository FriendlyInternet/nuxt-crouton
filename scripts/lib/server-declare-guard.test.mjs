import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { findTopLevelDeclares, repoServerFiles, scanRepo, ALLOWLIST } from './server-declare-guard.mjs'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

// covers: T1
test('detector flags top-level declares and skips indented ones', () => {
  const src = [
    'import { x } from "y"',
    'declare const queryRegistry: Record<string, unknown> | undefined',
    'declare function foo(): void',
    'declare global {',
    '  declare const inner: string',
    '}',
    'const declared = 1'
  ].join('\n')
  assert.deepEqual(findTopLevelDeclares(src), [
    { line: 2, kind: 'const', name: 'queryRegistry' },
    { line: 3, kind: 'function', name: 'foo' }
  ])
})

// covers: T1
test('no package server file keeps a non-allowlisted top-level declare (unimport 7 would skip its auto-import)', () => {
  assert.ok(repoServerFiles(REPO_ROOT).length > 50, 'the scan found almost no server files — it is not looking in the right place')
  const bad = scanRepo(REPO_ROOT).filter(h => !h.allowed)
  assert.equal(
    bad.length,
    0,
    `Top-level \`declare\` in server code hides the Nitro auto-import under unimport 7 (#4845). Remove it or allowlist it with a reason:\n${bad.map(h => `  ${h.file}:${h.line} ${h.name}`).join('\n')}`
  )
})

// covers: T1
test('every allowlist entry still matches a real declare', () => {
  const live = new Set(scanRepo(REPO_ROOT).map(h => `${h.file}:${h.name}`))
  const stale = Object.keys(ALLOWLIST).filter(k => !live.has(k))
  assert.deepEqual(stale, [], `Stale allowlist entries — remove them: ${stale.join(', ')}`)
})
