// pages-storage.test.mjs — every deployed app that extends @fyit/crouton-pages needs
// a BLOB R2 bucket at top level and under env.staging, or the page editor's image
// upload (core's /api/upload-image) returns 500 "R2 binding \"BLOB\" not found" (#5650).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseJsonc } from './lib/wrangler-d1.mjs'

const PAGES_RE = /['"]@fyit\/crouton-pages['"]/

const hasBlob = buckets => Array.isArray(buckets) && buckets.some(b => b?.binding === 'BLOB')

/** Every `apps/*` / `pocs/*` dir under root, as `{ rel, dir }`. */
function appDirs(root) {
  return ['apps', 'pocs'].flatMap((group) => {
    const groupDir = join(root, group)
    if (!existsSync(groupDir)) return []
    return readdirSync(groupDir, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => ({ rel: `${group}/${e.name}`, dir: join(groupDir, e.name) }))
  })
}

/** A deployed app (has deploy.config.json) whose nuxt.config extends crouton-pages. */
function isDeployedPagesApp(dir) {
  if (!existsSync(join(dir, 'deploy.config.json'))) return false
  const nuxtConfig = join(dir, 'nuxt.config.ts')
  return existsSync(nuxtConfig) && PAGES_RE.test(readFileSync(nuxtConfig, 'utf8'))
}

/** Which levels of an app's wrangler.jsonc lack a BLOB bucket (a missing file lacks both). */
function missingLevels(dir) {
  const wranglerPath = join(dir, 'wrangler.jsonc')
  const w = existsSync(wranglerPath) ? parseJsonc(readFileSync(wranglerPath, 'utf8')) : {}
  const levels = []
  if (!hasBlob(w.r2_buckets)) levels.push('top-level')
  if (!hasBlob(w.env?.staging?.r2_buckets)) levels.push('env.staging')
  return levels
}

/** List `<dir>: top-level` / `<dir>: env.staging` for every pages app missing its BLOB bucket. */
export function findMissing(root) {
  return appDirs(root)
    .filter(({ dir }) => isDeployedPagesApp(dir))
    .flatMap(({ rel, dir }) => missingLevels(dir).map(level => `${rel}: ${level}`))
}

const write = (root, rel, content) => {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
}

// covers: T3
test('flags a pages app with no BLOB binding, skips non-pages and complete apps (fixture)', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-storage-'))
  try {
    const pagesNuxt = "export default defineNuxtConfig({ extends: ['@fyit/crouton-core', '@fyit/crouton-pages'] })\n"
    const bare = '{ "name": "x", "kv_namespaces": [{ "binding": "KV" }], "env": { "staging": { "kv_namespaces": [{ "binding": "KV" }] } } }'
    const full = `{
      // with buckets
      "name": "z",
      "r2_buckets": [{ "binding": "BLOB", "bucket_name": "z-blob" }],
      "env": { "staging": { "r2_buckets": [{ "binding": "BLOB", "bucket_name": "z-staging-blob" }] } }
    }`
    write(root, 'apps/x/deploy.config.json', '{}')
    write(root, 'apps/x/nuxt.config.ts', pagesNuxt)
    write(root, 'apps/x/wrangler.jsonc', bare)
    write(root, 'apps/y/deploy.config.json', '{}')
    write(root, 'apps/y/nuxt.config.ts', "export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n")
    write(root, 'apps/y/wrangler.jsonc', bare)
    write(root, 'apps/z/deploy.config.json', '{}')
    write(root, 'apps/z/nuxt.config.ts', pagesNuxt)
    write(root, 'apps/z/wrangler.jsonc', full)
    assert.deepEqual(findMissing(root), ['apps/x: top-level', 'apps/x: env.staging'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// covers: T3
test('every deployed pages app in the repo has a BLOB bucket at top level and under env.staging', () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
  const missing = findMissing(repoRoot)
  assert.deepEqual(missing, [],
    `Missing R2 BLOB binding (image uploads will 500):\n  ${missing.join('\n  ')}\n`
    + 'Add "r2_buckets": [{ "binding": "BLOB", "bucket_name": "<app>-blob" }] at top level and '
    + '"<app>-staging-blob" under env.staging in that app\'s wrangler.jsonc (#5650).')
})
