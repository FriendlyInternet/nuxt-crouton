// #4709 — `crouton init` outside the crouton monorepo knows the full package list.
// Before: the module registry only came from discovery (monorepo packages/ or
// node_modules/@fyit), so in an empty folder `--site` failed with
// "Unknown feature(s): pages" and the default layout was dropped with a warning.
// After: outside the repo the shipped registry snapshot is the base and any
// manifest really found replaces its own entry.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const cliDir = resolve(here, '..', '..')
const cliPkg = JSON.parse(readFileSync(join(cliDir, 'package.json'), 'utf8'))
const caret = `^${cliPkg.version}`

const origCwd = process.cwd()
const tmpDirs: string[] = []
function emptyTmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-standalone-registry-')))
  tmpDirs.push(d)
  return d
}
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })

async function freshModules() {
  vi.resetModules()
  const loader = await import('../../lib/utils/manifest-loader.ts')
  loader.clearManifestCache()
  return loader
}

const find = (files: Array<{ path: string, content: string }>, p: string) => files.find(f => f.path === p)?.content ?? ''

describe('standalone registry (#4709)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    process.chdir(origCwd)
    vi.restoreAllMocks()
    vi.doUnmock('../../lib/scaffold-app.ts')
  })

  it('T1 — outside the repo, --site scaffolds with crouton-pages at ^<cli version>', async () => {
    const tmp = emptyTmp()
    process.chdir(tmp)
    await freshModules()
    const { scaffoldApp } = await import('../../lib/scaffold-app.ts')
    const result = await scaffoldApp('my-site', { site: true, dryRun: true, cwd: tmp })
    expect(find(result.files, 'nuxt.config.ts')).toContain('@fyit/crouton-pages')
    const raw = find(result.files, 'package.json')
    expect(raw).not.toContain('workspace:')
    const pkg = JSON.parse(raw)
    expect({ ...pkg.dependencies, ...pkg.devDependencies }['@fyit/crouton-pages']).toBe(caret)
    // guards: ticket T5 (#5770) — Claude's page tools are an in-repo addition only.
    const nuxt = find(result.files, 'nuxt.config.ts')
    for (const name of ['@fyit/crouton-collab', '@fyit/crouton-mcp-toolkit']) {
      expect(nuxt).not.toContain(name)
      expect(raw).not.toContain(name)
    }
    expect(nuxt).not.toContain('croutonMcpToolkit')
    expect(nuxt).not.toContain('mcpOAuth')
  })

  // guards: ticket T5 (#5770)
  it('T5 — outside the repo, --site --cf keeps nodejs_compat only and no collab/smoke in deploy.config.json', async () => {
    const tmp = emptyTmp()
    process.chdir(tmp)
    await freshModules()
    const { scaffoldApp } = await import('../../lib/scaffold-app.ts')
    const result = await scaffoldApp('my-site', { site: true, cf: true, dryRun: true, cwd: tmp })
    const flags = find(result.files, 'wrangler.jsonc').match(/"compatibility_flags":\s*(\[[^\]]*\])/)
    expect(flags).not.toBeNull()
    expect(JSON.parse(flags![1]!)).toEqual(['nodejs_compat'])
    const deploy = JSON.parse(find(result.files, 'deploy.config.json'))
    expect(deploy).not.toHaveProperty('collab')
    expect(deploy).not.toHaveProperty('smoke')
  })

  it('T2 — outside the repo, features editor + assets land in extends and deps', async () => {
    const tmp = emptyTmp()
    process.chdir(tmp)
    await freshModules()
    const { scaffoldApp } = await import('../../lib/scaffold-app.ts')
    const result = await scaffoldApp('my-app', { features: ['editor', 'assets'], dryRun: true, cwd: tmp })
    const config = find(result.files, 'nuxt.config.ts')
    expect(config).toContain('@fyit/crouton-editor')
    expect(config).toContain('@fyit/crouton-assets')
    const pkg = JSON.parse(find(result.files, 'package.json'))
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }
    expect(deps['@fyit/crouton-editor']).toBe(caret)
    expect(deps['@fyit/crouton-assets']).toBe(caret)
  })

  it('T3 — an unknown feature still throws, and the Available list is not empty', async () => {
    const tmp = emptyTmp()
    process.chdir(tmp)
    await freshModules()
    const { scaffoldApp } = await import('../../lib/scaffold-app.ts')
    let message = ''
    try {
      await scaffoldApp('my-app', { features: ['nope'], dryRun: true, cwd: tmp })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('Unknown feature(s): nope')
    const available = message.split('Available:')[1] ?? ''
    expect(available.trim()).not.toBe('')
    expect(available).toContain('pages')
  })

  it('T4 — outside the repo, init keeps the default layout and does not warn', async () => {
    const tmp = emptyTmp()
    process.chdir(tmp)
    await freshModules()
    vi.doMock('../../lib/scaffold-app.ts', () => ({
      scaffoldApp: vi.fn(async () => ({ files: [], appDir: 'demo', cf: false }))
    }))
    const consola = (await import('consola')).default
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {})
    const { initApp } = await import('../../lib/init-app.ts')
    const { scaffoldApp } = await import('../../lib/scaffold-app.ts')
    await initApp('demo', { dryRun: true })
    const warnings = warn.mock.calls.map(c => String(c[0]))
    expect(warnings.some(w => w.includes('crouton-layout not found'))).toBe(false)
    const features = (vi.mocked(scaffoldApp).mock.calls[0]?.[1] as { features: string[] }).features
    expect(features).toContain('layout')
  })

  it('T9 — a manifest under node_modules/@fyit replaces its own snapshot entry', async () => {
    const tmp = emptyTmp()
    const fake = join(tmp, 'node_modules', '@fyit', 'crouton-layout')
    mkdirSync(fake, { recursive: true })
    writeFileSync(join(fake, 'crouton.manifest.ts'), "export default { id: 'crouton-layout', description: 'fake', category: 'core' }\n")
    process.chdir(tmp)
    await freshModules()
    const { loadModules } = await import('../../lib/module-registry.ts')
    const modules = await loadModules()
    expect(modules.pages).toBeDefined()
    expect(modules.editor).toBeDefined()
    expect(modules.layout?.description).toBe('fake')
  })

  it('T9 — a user\'s own pnpm workspace still gets the snapshot', async () => {
    const tmp = emptyTmp()
    writeFileSync(join(tmp, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    mkdirSync(join(tmp, 'packages', 'something'), { recursive: true })
    process.chdir(tmp)
    await freshModules()
    const { loadModules } = await import('../../lib/module-registry.ts')
    const modules = await loadModules()
    expect(modules.pages).toBeDefined()
    expect(modules.editor).toBeDefined()
  })
})
