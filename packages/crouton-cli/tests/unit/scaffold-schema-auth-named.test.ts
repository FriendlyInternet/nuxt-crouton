import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { scaffoldApp } from '../../lib/scaffold-app.ts'
import { AUTH_SCHEMA_EXPORTS, addNamedSchemaExport } from '../../lib/utils/update-schema-index.ts'

// #5101 — NuxtHub 0.10.8 writes a `__reExport` helper chunk for `export *` of a package
// the app depends on and never copies it into node_modules/@nuxthub/db, so a fresh app
// 500s. The app schema must re-export crouton-auth's tables by name instead.

const NAMESPACE_IMPORT = `import * as auth from '@fyit/crouton-auth/server/database/schema/auth'`
const STAR_FROM_AUTH = /export\s*\*\s*from\s*['"]@fyit\/crouton-auth/

async function scaffoldedSchema(): Promise<string> {
  const { files } = await scaffoldApp('demo-auth-named', { dryRun: true, outDir: '/tmp/crouton-auth-named' })
  const file = files.find(f => f.path === 'server/db/schema.ts')
  if (!file) throw new Error('scaffold produced no server/db/schema.ts')
  return file.content
}

// Value exports of crouton-auth's auth.ts, read from source: `export const X` and
// `export { a, b } from '...'` (type-only exports skipped).
const exportedName = (spec: string): string => spec.split(/\s+as\s+/).pop()!.trim()
const isValueSpec = (spec: string): boolean => spec !== '' && !spec.startsWith('type ')

function reExportNames(src: string): string[] {
  return [...src.matchAll(/^export \{([^}]+)\} from/gm)]
    .flatMap(m => m[1]!.split(',').map(s => s.trim()))
    .filter(isValueSpec)
    .map(exportedName)
}

function authSourceExports(): Set<string> {
  const src = readFileSync(resolve(__dirname, '../../../crouton-auth/server/database/schema/auth.ts'), 'utf8')
  const consts = [...src.matchAll(/^export const (\w+)/gm)].map(m => m[1]!)
  return new Set([...consts, ...reExportNames(src)])
}

let tmp: string | undefined
afterEach(async () => {
  if (tmp) await rm(tmp, { recursive: true, force: true })
  tmp = undefined
})

describe('app schema re-exports crouton-auth by name (#5101)', () => {
  // covers: T1
  it('scaffolded server/db/schema.ts uses a namespace import, not export *', async () => {
    const content = await scaffoldedSchema()
    expect(content).toContain(NAMESPACE_IMPORT)
    expect(content).not.toMatch(STAR_FROM_AUTH)
    expect(content).toContain(`export * from './translations-ui'`)
  })

  // covers: T1
  it('the schema file addNamedSchemaExport creates uses a namespace import, not export *', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'crouton-5101-'))
    const schemaPath = join(tmp, 'server/db/schema.ts')
    const result = await addNamedSchemaExport(schemaPath, 'blogPosts', '../../layers/blog/collections/posts/server/database/schema')
    expect(result.created).toBe(true)
    const content = await readFile(schemaPath, 'utf8')
    expect(content).toContain('crouton-auth/server/database/schema/auth')
    expect(content).toMatch(/import \* as auth from ['"]@fyit\/crouton-auth\/server\/database\/schema\/auth['"]/)
    expect(content).not.toMatch(STAR_FROM_AUTH)
    expect(content).toMatch(/blogPosts/)
  })

  // covers: T2
  it('AUTH_SCHEMA_EXPORTS matches the value exports of crouton-auth auth.ts', () => {
    const source = authSourceExports()
    expect(source.size).toBeGreaterThan(0)
    expect([...AUTH_SCHEMA_EXPORTS].sort()).toEqual([...source].sort())
    expect(new Set(AUTH_SCHEMA_EXPORTS).size).toBe(AUTH_SCHEMA_EXPORTS.length)
  })

  // covers: T2
  it('every auth export is re-assigned in the scaffolded schema', async () => {
    const content = await scaffoldedSchema()
    for (const name of AUTH_SCHEMA_EXPORTS) {
      expect(content).toContain(`export const ${name} = auth.${name}\n`)
    }
  })
})
