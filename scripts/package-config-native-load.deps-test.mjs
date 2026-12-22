// Every shared package nuxt.config.ts — and every module file a package config loads from
// source (packages/*/module.ts, crouton-core/modules/*.ts, crouton-pages/server-collab/module.ts)
// — must load with Node's own ESM loader (Nuxt 5 mode tries it before falling back to jiti and
// warns NUXT_B5023 / NUXT_B8023, #5477, #5512).
// Needs installed deps (workspace symlinks), so it is a *.deps-test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// requirePackageJson: only real workspace packages. Other tests run in parallel and drop
// throwaway dirs under packages/ (check-doc-claims writes packages/zz-doc-claims-fixture-<pid>
// with a nuxt.config.ts but no package.json, and deletes it mid-run) — loading those races.
function configsIn(dir, { requirePackageJson = false } = {}) {
  const abs = join(root, dir)
  if (!existsSync(abs)) return []
  return readdirSync(abs, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .filter(d => !requirePackageJson || existsSync(join(abs, d.name, 'package.json')))
    .map(d => join(abs, d.name, 'nuxt.config.ts'))
    .filter(f => existsSync(f))
}

// Loads each file in a fresh plain-Node process (cwd = its folder); returns the failures.
function nativeLoadFailures(files, prelude = '') {
  const failures = []
  for (const file of files) {
    const url = pathToFileURL(file).href
    const res = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `${prelude}await import(${JSON.stringify(url)})`,
    ], { cwd: dirname(file), encoding: 'utf8', timeout: 60_000 })
    if (res.status !== 0) {
      failures.push(`${file.slice(root.length + 1)} (exit ${res.status}):\n${(res.stderr || '').split('\n').slice(0, 6).join('\n')}`)
    }
  }
  return failures
}

// covers: T1
test('every packages/*/nuxt.config.ts and theme config loads in plain Node', () => {
  const files = [...configsIn('packages', { requirePackageJson: true }), ...configsIn('packages/crouton-themes')]
  assert.ok(files.length > 0, 'found no package nuxt.config.ts files — glob is broken')
  const failures = nativeLoadFailures(files, 'globalThis.defineNuxtConfig = c => c; ')
  assert.deepEqual(failures, [], `configs that fail under Node's loader:\n${failures.join('\n\n')}`)
})

// Module files a package nuxt.config.ts loads from source (same package.json filter as configsIn).
function moduleFiles() {
  const pkgs = join(root, 'packages')
  const topLevel = readdirSync(pkgs, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(join(pkgs, d.name, 'package.json')))
    .map(d => join(pkgs, d.name, 'module.ts'))
    .filter(f => existsSync(f))
  const coreModules = join(pkgs, 'crouton-core/modules')
  const core = existsSync(coreModules)
    ? readdirSync(coreModules).filter(f => f.endsWith('.ts')).map(f => join(coreModules, f))
    : []
  const collab = [join(pkgs, 'crouton-pages/server-collab/module.ts')].filter(f => existsSync(f))
  return [...topLevel, ...core, ...collab]
}

// covers: T1 (#5512)
test('every module file loaded from source loads in plain Node', () => {
  const files = moduleFiles()
  assert.ok(files.length > 0, 'found no module files — glob is broken')
  assert.ok(files.includes(join(root, 'packages/crouton-auth/module.ts')), 'crouton-auth/module.ts not in the list — glob is broken')
  const failures = nativeLoadFailures(files)
  assert.deepEqual(failures, [], `module files that fail under Node's loader:\n${failures.join('\n\n')}`)
})

// covers: T2
for (const spec of ['@fyit/crouton-i18n/config-utils', '@fyit/crouton-i18n/app/composables/useTranslationsUi']) {
  test(`${spec} resolves in plain Node to its .ts source`, () => {
    const res = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `console.log(import.meta.resolve(${JSON.stringify(spec)}))`,
    ], { cwd: join(root, 'packages/crouton-core'), encoding: 'utf8', timeout: 60_000 })
    assert.equal(res.status, 0, `resolve failed:\n${res.stderr}`)
    const resolved = res.stdout.trim()
    assert.match(resolved, /\.ts$/, `resolved to ${resolved}`)
    assert.ok(existsSync(fileURLToPath(resolved)), `resolved file missing: ${resolved}`)
  })
}
