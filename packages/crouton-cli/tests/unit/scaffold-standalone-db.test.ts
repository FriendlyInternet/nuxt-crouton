// #4751 — every script `init`'s summary prints exists in the app's package.json, and
// the app declares every package its own scaffolded files import — with or without --cf.
// Before: `db:generate` and drizzle.config.ts were Cloudflare-only, and server/db/schema.ts
// (`@fyit/crouton-auth`) + translations-ui.ts (`nanoid`) imported undeclared packages, hidden
// inside the repo by the root .npmrc's shamefully-hoist.
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { scaffoldApp, tmplDrizzleConfig } from '../../lib/scaffold-app.ts'

type File = { path: string, content: string }
const find = (files: File[], p: string) => files.find(f => f.path === p)?.content
const pkgOf = (files: File[]) => JSON.parse(find(files, 'package.json')!)

const origCwd = process.cwd()
const tmpDirs: string[] = []
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })

// The Cloudflare file list on main before #4751 (order matters).
const CF_FILES_BEFORE = [
  'package.json', 'tsconfig.json', 'nuxt.config.ts', 'crouton.config.js', '.crouton.json',
  '.env', '.env.example', '.gitignore', 'app/app.config.ts', 'app/assets/css/main.css',
  'server/db/schema.ts', 'server/db/translations-ui.ts', 'vitest.config.ts', 'schemas/.gitkeep',
  'wrangler.jsonc', 'deploy.config.json', 'drizzle.config.ts',
  'scripts/inject-wrangler-env.mjs', 'scripts/sync-wrangler-ids.mjs',
  'server/utils/_cf-stubs/index.ts', 'server/utils/_cf-stubs/client.ts'
]

const IMPORT_RE = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g
const isBare = (spec: string) => !/^([./~#]|node:)/.test(spec)
const packageName = (spec: string) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
const specifiers = (f: File) => [...f.content.matchAll(IMPORT_RE)].map(m => m[1]!)

/** Bare package names imported by the scaffolded .ts/.mjs files (`@scope/name` or `name`). */
function bareImports(files: File[]): Set<string> {
  const code = files.filter(f => /\.(ts|mjs)$/.test(f.path))
  return new Set(code.flatMap(specifiers).filter(isBare).map(packageName))
}

// Packages a scaffolded file may import without declaring. Starts empty; any entry needs a reason.
const UNDECLARED_OK: string[] = []

describe('every scaffold can run `pnpm db:generate` (#4751)', () => {
  afterEach(() => {
    process.chdir(origCwd)
    vi.restoreAllMocks()
  })

  // covers: T1
  it('D1 — cf: false gets the db:generate script and drizzle.config.ts', async () => {
    const { files } = await scaffoldApp('my-app', { cf: false, dryRun: true })
    expect(pkgOf(files).scripts['db:generate']).toBe('drizzle-kit generate')
    expect(find(files, 'drizzle.config.ts')).toBe(tmplDrizzleConfig())
  })

  // covers: T1
  it('D2 — cf: false + site: true gets the same', async () => {
    const { files } = await scaffoldApp('my-app', { cf: false, site: true, dryRun: true })
    expect(pkgOf(files).scripts['db:generate']).toBe('drizzle-kit generate')
    expect(find(files, 'drizzle.config.ts')).toBe(tmplDrizzleConfig())
  })

  // covers: T1
  it('D3 — cf: true keeps its file list, order and script order', async () => {
    const { files } = await scaffoldApp('my-app', { cf: true, dryRun: true })
    expect(files.map(f => f.path)).toEqual(CF_FILES_BEFORE)
    const pkg = pkgOf(files)
    expect(Object.keys(pkg.scripts)).toEqual([
      'build', 'dev', 'generate', 'preview', 'typecheck', 'test', 'postinstall',
      'cf:deploy', 'cf:staging', 'sync:ids', 'db:generate', 'db:migrate', 'db:migrate:prod',
      'db:migrate:staging', 'db:seed', 'db:seed:staging'
    ])
    expect(pkg.dependencies['@fyit/crouton-auth']).toBeDefined()
    expect(pkg.dependencies.nanoid).toBe('^5.0.0')
  })

  // covers: T1
  it('D4 — every `pnpm <script>` the init summary prints exists in the written package.json', async () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-db-generate-')))
    tmpDirs.push(tmp)
    process.chdir(tmp)
    vi.resetModules()
    const loader = await import('../../lib/utils/manifest-loader.ts')
    loader.clearManifestCache()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const consola = (await import('consola')).default
    for (const level of ['info', 'warn', 'start', 'success', 'error', 'box'] as const) {
      vi.spyOn(consola, level).mockImplementation(() => {})
    }
    const { initApp } = await import('../../lib/init-app.ts')
    await initApp('my-site', { site: true, ownerEmail: 'owner@example.com' })

    const out = log.mock.calls.map(c => c.map(String).join(' ')).join('\n')
    const printed = [...out.matchAll(/\bpnpm\s+([a-z][\w:-]*)/g)].map(m => m[1]!).filter(n => n !== 'install')
    expect(printed.length).toBeGreaterThan(0)
    expect(printed).toContain('db:generate')
    const pkg = JSON.parse(readFileSync(join(tmp, 'my-site', 'package.json'), 'utf8'))
    for (const name of printed) expect(Object.keys(pkg.scripts), `pnpm ${name}`).toContain(name)
  }, 120_000)

  for (const cf of [false, true]) {
    // covers: T1
    it(`D5 — cf: ${cf} declares every package its scaffolded files import`, async () => {
      const { files } = await scaffoldApp('my-app', { cf, dryRun: true })
      const pkg = pkgOf(files)
      const declared = new Set([...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)])
      const imports = bareImports(files)
      expect(imports.size).toBeGreaterThan(0)
      const missing = [...imports].filter(n => !declared.has(n) && !UNDECLARED_OK.includes(n))
      expect(missing).toEqual([])
    })
  }
})
