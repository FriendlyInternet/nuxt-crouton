// #4709 — a fresh standalone app (nothing installed) defers its migration
// instead of crashing in the duplicate-table check, which jiti-imports the
// app's own schema (it imports @fyit/crouton-auth, not installed yet).
// The skip is narrow: once every layer resolves, a real clash still throws.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const origCwd = process.cwd()
const tmpDirs: string[] = []
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })
afterEach(() => {
  process.chdir(origCwd)
  vi.restoreAllMocks()
})

describe('generateMigrations with unresolved layers (#4709)', () => {
  it('T5 — a standalone scaffold with no node_modules defers without throwing', async () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-unresolved-')))
    tmpDirs.push(tmp)
    process.chdir(tmp)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.resetModules()
    const { clearManifestCache } = await import('../../lib/utils/manifest-loader.ts')
    clearManifestCache()
    const { scaffoldApp } = await import('../../lib/scaffold-app.ts')
    const { appDir } = await scaffoldApp('my-app', { cwd: tmp })
    const { generateMigrations } = await import('../../lib/utils/generate-migrations.ts')
    const result = await generateMigrations(join(tmp, appDir))
    expect(result).toMatchObject({ generated: false, reason: 'deferred', cause: 'unresolved-layers' })
  })

  it('T6 — with every layer resolved, a real duplicate table still throws', async () => {
    // Under the package (not os.tmpdir()) so drizzle-orm resolves by walk-up.
    const app = mkdtempSync(join(__dirname, '.tmp-dup-resolved-'))
    tmpDirs.push(app)
    writeFileSync(join(app, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n')
    mkdirSync(join(app, 'server', 'db', 'schema'), { recursive: true })
    const def = (name: string) => `import { sqliteTable, text } from 'drizzle-orm/sqlite-core'\nexport const ${name} = sqliteTable('widgets', { id: text('id').primaryKey() })\n`
    writeFileSync(join(app, 'server', 'db', 'schema', 'a.ts'), def('a'))
    writeFileSync(join(app, 'server', 'db', 'schema', 'b.ts'), def('b'))
    const { prepareSchemaForMigration, DuplicateTableError } = await import('../../lib/utils/generate-migrations.ts')
    const { resolveSchemaGraph } = await import('../../lib/utils/schema-sources.ts')
    expect(resolveSchemaGraph(app).unresolved).toEqual([])
    await expect(prepareSchemaForMigration(app)).rejects.toBeInstanceOf(DuplicateTableError)
  })
})
