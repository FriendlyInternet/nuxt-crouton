// #5792 — inside this repo, an app scaffolded into apps/<x> or pocs/<x> deploys through
// scripts/deploy-order.mjs (migrate first when the db exists). Everywhere else the scaffold
// keeps today's build → deploy → sync → migrate strings.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { scaffoldApp } from '../../lib/scaffold-app.ts'
// The same check scripts/deploy-order.test.mjs (T9/T14) runs on committed apps (plain .mjs, no types)
import { migratesOutsideWrapper } from '../../../../scripts/deploy-order.mjs'
import { parseJsonc } from '../../../../scripts/lib/wrangler-d1.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const cliDir = resolve(here, '..', '..')
const repoRoot = resolve(cliDir, '..', '..')

const tmpDirs: string[] = []
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })

const find = (files: Array<{ path: string, content: string }>, p: string) => files.find(f => f.path === p)?.content
const scriptsOf = (files: Array<{ path: string, content: string }>) => JSON.parse(find(files, 'package.json')!).scripts as Record<string, string>
const migrateArg = (body: string) => body.match(/--migrate "([^"]*)"/)?.[1]
const count = (s: string, needle: string) => s.split(needle).length - 1

// Today's strings, written out in full (the scaffold outside this repo keeps them).
const oldDeploy = (n: string) => `NITRO_PRESET=cloudflare_module nuxt build && npx wrangler --cwd .output deploy && node scripts/sync-wrangler-ids.mjs && npx wrangler d1 migrations apply ${n}-db --remote`
const oldStaging = (n: string) => `NUXT_PUBLIC_CROUTON_REVIEW=true NITRO_PRESET=cloudflare_module nuxt build && node scripts/inject-wrangler-env.mjs && npx wrangler deploy --config .output/server/wrangler.json --env staging && node scripts/sync-wrangler-ids.mjs && node scripts/inject-wrangler-env.mjs && npx wrangler d1 migrations apply ${n}-staging-db --env staging --remote`

const IN_REPO_CASES = [
  { label: 'apps/demo', outDir: undefined, site: false },
  { label: 'apps/demo --site', outDir: undefined, site: true },
  { label: 'pocs/demo', outDir: 'pocs/demo', site: false },
  { label: 'pocs/demo --site', outDir: 'pocs/demo', site: true }
]

describe('scaffoldApp deploy order inside this repo (#5792)', () => {
  // covers: T1
  it.each(IN_REPO_CASES)('T1 — $label: no migrate outside --migrate, deploy-order.mjs called once', async ({ outDir, site }) => {
    const result = await scaffoldApp('demo', { dryRun: true, cwd: repoRoot, outDir, site })
    const scripts = scriptsOf(result.files)
    for (const key of ['cf:deploy', 'cf:staging']) {
      expect(scripts[key]).toBeTypeOf('string')
      expect(migratesOutsideWrapper(scripts[key])).toBe(false)
      expect(count(scripts[key], 'deploy-order.mjs')).toBe(1)
    }
  })

  // covers: T2
  it.each(IN_REPO_CASES)('T2 — $label: --migrate names the wrangler.jsonc databases', async ({ outDir, site }) => {
    const result = await scaffoldApp('demo', { dryRun: true, cwd: repoRoot, outDir, site })
    const scripts = scriptsOf(result.files)
    const wrangler = parseJsonc(find(result.files, 'wrangler.jsonc')!)
    const prodDb = wrangler.d1_databases[0].database_name
    const stagingDb = wrangler.env.staging.d1_databases[0].database_name
    expect(prodDb).toBe('demo-db')
    expect(stagingDb).toBe('demo-staging-db')
    expect(migrateArg(scripts['cf:deploy'])).toBe(`npx wrangler d1 migrations apply ${prodDb} --remote`)
    expect(migrateArg(scripts['cf:staging'])).toBe(`npx wrangler d1 migrations apply ${stagingDb} --env staging --remote`)
  })

  // covers: T3
  it.each(IN_REPO_CASES)('T3 — $label: ../../scripts/deploy-order.mjs resolves to the repo script', async ({ outDir, site }) => {
    const result = await scaffoldApp('demo', { dryRun: true, cwd: repoRoot, outDir, site })
    const scripts = scriptsOf(result.files)
    const target = resolve(repoRoot, 'scripts', 'deploy-order.mjs')
    for (const key of ['cf:deploy', 'cf:staging']) {
      const rel = scripts[key].match(/node (\S*deploy-order\.mjs)/)?.[1]
      expect(rel).toBe('../../scripts/deploy-order.mjs')
      expect(resolve(repoRoot, result.appDir, rel!)).toBe(target)
    }
    expect(existsSync(target)).toBe(true)
  })

  // covers: T4
  it('T4 — cf:staging: review flag, inject-env before deploy-order.mjs and inside --resync', async () => {
    const result = await scaffoldApp('demo', { dryRun: true, cwd: repoRoot, outDir: 'pocs/demo' })
    const staging = scriptsOf(result.files)['cf:staging']
    expect(staging.startsWith('NUXT_PUBLIC_CROUTON_REVIEW=true ')).toBe(true)
    const before = staging.slice(0, staging.indexOf('deploy-order.mjs'))
    expect(before).toContain('node scripts/inject-wrangler-env.mjs')
    expect(staging.match(/--resync "([^"]*)"/)?.[1]).toContain('node scripts/inject-wrangler-env.mjs')
  })
})

describe('scaffoldApp keeps today\'s deploy strings elsewhere (#5792)', () => {
  // covers: T5
  it('T5 — outside the repo (cf: true): today\'s strings', async () => {
    const d = mkdtempSync(join(tmpdir(), 'crouton-deploy-order-'))
    tmpDirs.push(d)
    const result = await scaffoldApp('demo', { dryRun: true, cwd: d, cf: true })
    const scripts = scriptsOf(result.files)
    expect(scripts['cf:deploy']).toBe(oldDeploy('demo'))
    expect(scripts['cf:staging']).toBe(oldStaging('demo'))
  })

  // covers: T5
  it('T5 — outside the repo without Cloudflare: neither command exists', async () => {
    const d = mkdtempSync(join(tmpdir(), 'crouton-deploy-order-'))
    tmpDirs.push(d)
    const scripts = scriptsOf((await scaffoldApp('demo', { dryRun: true, cwd: d })).files)
    expect(scripts['cf:deploy']).toBeUndefined()
    expect(scripts['cf:staging']).toBeUndefined()
  })

  // covers: T5
  it('T5 — inside the repo at custom/dir: today\'s strings', async () => {
    const scripts = scriptsOf((await scaffoldApp('demo', { dryRun: true, cwd: repoRoot, outDir: 'custom/dir' })).files)
    expect(scripts['cf:deploy']).toBe(oldDeploy('demo'))
    expect(scripts['cf:staging']).toBe(oldStaging('demo'))
  })

  // covers: T6
  it('T6 — the folder is decided from where the app lands, not from outDir\'s text', async () => {
    const sub = scriptsOf((await scaffoldApp('order-sub', { dryRun: true, cwd: join(repoRoot, 'pocs'), outDir: 'order-sub' })).files)
    for (const key of ['cf:deploy', 'cf:staging']) {
      expect(migratesOutsideWrapper(sub[key])).toBe(false)
      expect(sub[key]).toContain('node ../../scripts/deploy-order.mjs')
    }
    const nested = scriptsOf((await scaffoldApp('order-sub', { dryRun: true, cwd: cliDir, outDir: 'pocs/order-sub' })).files)
    expect(nested['cf:deploy']).toBe(oldDeploy('order-sub'))
    expect(nested['cf:staging']).toBe(oldStaging('order-sub'))
  })
})
