// Guard for #4669: @nuxt/icon 2.x below 2.6.0 has a css-mode bug — when an icon's name changed
// while it was still loading, it drew the wrong picture (top-bar Team tabs showed each other's
// icons). The fix is the root `pnpm.overrides["@nuxt/icon@^2"]` pin. This replaces the
// timing-based browser test from #4669 (flaky in CI, #4694) with a plain lockfile check.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Matches resolved entries under `packages:` and `snapshots:`; skips the `'@nuxt/icon@^2'` override line.
const ENTRY = /^  '@nuxt\/icon@(\d+)\.(\d+)\.(\d+)[(']/gm
const BUG = "css mode drew the wrong picture when an icon's name changed while loading; needs @nuxt/icon >= 2.6.0 (#4669)"

/** Every resolved @nuxt/icon version string in a pnpm lockfile. */
export function nuxtIconVersions(lockText) {
  return [...new Set([...lockText.matchAll(ENTRY)].map(m => `${m[1]}.${m[2]}.${m[3]}`))]
}

/** Unique resolved @nuxt/icon 2.x versions below 2.6.0 ([] = ok). 1.x is ignored. */
export function tooOldNuxtIcon(lockText) {
  return nuxtIconVersions(lockText).filter(v => {
    const [major, minor] = v.split('.').map(Number)
    return major === 2 && minor < 6
  })
}

/** True when the root package.json still pins @nuxt/icon 2.x via pnpm.overrides. */
export function hasIconOverride(pkg) {
  const v = pkg?.pnpm?.overrides?.['@nuxt/icon@^2']
  return typeof v === 'string' && v.length > 0
}

const lock = readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

// covers: T1
test('the lockfile resolves no @nuxt/icon 2.x below 2.6.0', () => {
  const bad = tooOldNuxtIcon(lock)
  assert.deepEqual(bad, [], `pnpm-lock.yaml resolves @nuxt/icon ${bad.join(', ')}: ${BUG}`)
})

// covers: T1
test('the real lockfile has at least one @nuxt/icon 2.x entry (the check is not matching nothing)', () => {
  assert.ok(nuxtIconVersions(lock).some(v => v.startsWith('2.')),
    'no @nuxt/icon 2.x entry found in pnpm-lock.yaml — the lockfile format or the regex changed')
})

// covers: T1
test('a made-up lockfile resolving 2.5.1 fails the check', () => {
  const fake = [
    'packages:',
    '',
    "  '@nuxt/icon@2.5.1':",
    '    resolution: {integrity: sha512-x}',
    '',
    'snapshots:',
    '',
    "  '@nuxt/icon@2.5.1(vue@3.5.0)':",
    '    dependencies: {}',
  ].join('\n')
  assert.deepEqual(tooOldNuxtIcon(fake), ['2.5.1'])
})

// covers: T1
test('1.x entries and the override line are ignored', () => {
  const fake = [
    'overrides:',
    "  '@nuxt/icon@^2': 2.6.3",
    '',
    'packages:',
    '',
    "  '@nuxt/icon@1.15.0':",
    '    resolution: {integrity: sha512-y}',
  ].join('\n')
  assert.deepEqual(tooOldNuxtIcon(fake), [])
  assert.deepEqual(nuxtIconVersions(fake), ['1.15.0'])
})

// covers: T1
test('the root package.json keeps the pnpm.overrides["@nuxt/icon@^2"] pin', () => {
  assert.ok(hasIconOverride(pkg), `package.json lost pnpm.overrides["@nuxt/icon@^2"]: ${BUG}`)
  assert.equal(hasIconOverride({}), false)
})
