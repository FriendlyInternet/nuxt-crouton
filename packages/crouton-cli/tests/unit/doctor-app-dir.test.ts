import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { doctor } from '../../lib/doctor.ts'

// #1357 — the dependency check read the packages an app extends from
// process.cwd() instead of the appDir doctor was given. It only worked when the
// caller happened to be inside the app (crouton init's leaked chdir), so
// `crouton doctor apps/x` from the repo root — and init once it stopped leaking
// the chdir — silently checked nothing.
describe('doctor(appDir) from another cwd (#1357)', () => {
  let root: string

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-doctor-')))
    const app = join(root, 'apps/demo')
    mkdirSync(app, { recursive: true })
    writeFileSync(join(app, 'crouton.config.js'), 'export default { collections: [] }\n')
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { '@fyit/crouton-core': '*' } }))
    writeFileSync(join(app, 'nuxt.config.ts'), 'export default defineNuxtConfig({ extends: [\'@fyit/crouton-core\', \'@fyit/crouton-bookings\'] })\n')
    // the caller stays where it is (inside this repo, so the module registry
    // finds the package manifests) — NOT inside the app
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('flags an extended package missing from the app\'s dependencies', async () => {
    const result = await doctor(join(root, 'apps/demo'))
    const bookings = result.checks.find(c => /crouton-bookings/.test(`${c.name} ${c.message}`))
    expect(bookings, JSON.stringify(result.checks, null, 2)).toBeDefined()
    expect(bookings!.status).not.toBe('pass')
  })
})

// #5466 — the stubs check only ran for the old `cloudflare-pages` preset, so a
// Workers-era app (aliases pointing at `server/utils/_cf-stubs`) with missing
// stubs went unreported. It now keys on the `_cf-stubs` mention itself.
describe('doctor CF stubs check (#5466)', () => {
  let app: string

  function makeApp(nuxtConfig: string) {
    writeFileSync(join(app, 'nuxt.config.ts'), nuxtConfig)
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'demo', dependencies: {} }))
    mkdirSync(join(app, 'server/db'), { recursive: true })
    writeFileSync(join(app, 'server/db/schema.ts'), 'export {}\n')
  }

  const stubsConfig = [
    'import { resolve } from \'node:path\'',
    'const cfStubs = resolve(__dirname, \'server/utils/_cf-stubs\')',
    'export default defineNuxtConfig({ nitro: { alias: { \'cloudflare:workers\': cfStubs } } })',
    ''
  ].join('\n')

  beforeEach(() => {
    app = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-doctor-stubs-')))
  })

  afterEach(() => {
    rmSync(app, { recursive: true, force: true })
  })

  // covers: T1
  it('fails when nuxt.config.ts references _cf-stubs but the stubs are missing', async () => {
    makeApp(stubsConfig)
    const result = await doctor(app)
    const check = result.checks.find(c => c.name === 'cf-stubs')
    expect(check, JSON.stringify(result.checks, null, 2)).toBeDefined()
    expect(check!.status).toBe('fail')
    expect(check!.message).toContain('CF stubs missing: index.ts, client.ts')
  })

  // covers: T2
  it('passes when the referenced stubs exist', async () => {
    makeApp(stubsConfig)
    mkdirSync(join(app, 'server/utils/_cf-stubs'), { recursive: true })
    writeFileSync(join(app, 'server/utils/_cf-stubs/index.ts'), 'export {}\n')
    writeFileSync(join(app, 'server/utils/_cf-stubs/client.ts'), 'export {}\n')
    const result = await doctor(app)
    const check = result.checks.find(c => c.name === 'cf-stubs')
    expect(check, JSON.stringify(result.checks, null, 2)).toBeDefined()
    expect(check!.status).toBe('pass')
    expect(check!.message).toBe('CF stubs present')
  })

  // covers: T3
  it('prints a pass line when nuxt.config.ts does not reference _cf-stubs', async () => {
    makeApp('export default defineNuxtConfig({})\n')
    writeFileSync(join(app, 'wrangler.jsonc'), '{ "name": "demo" }\n')
    const result = await doctor(app)
    const stubs = result.checks.filter(c => c.name === 'cf-stubs')
    expect(stubs, JSON.stringify(result.checks, null, 2)).toHaveLength(1)
    expect(stubs[0]!.status).toBe('pass')
    expect(stubs[0]!.message).toBe('No CF stubs referenced — none needed')
  })
})
