// @vitest-environment node
/**
 * The public collection endpoints must pick up the app's query registry under
 * unimport 7 (#4845). The repo pins unimport 4.1.1, which hides the bug, so this
 * test loads the real 7.x through the `unimport-7` alias and runs it on the raw
 * source exactly as Nitro would.
 *
 * The bare `queryRegistry` lookup lives in server/lib/app-query-registry.js
 * (untyped .js, so no `declare` and no TypeScript suppression comment); the list endpoint and
 * the binder-item helper (server/utils/binder-item.ts, used by the item endpoint, #5296) call it.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createUnimport } from 'unimport-7'

const require = createRequire(import.meta.url)
const unimportVersion: string = require('unimport-7/package.json').version

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const LOOKUP = '../server/lib/app-query-registry.js'
const ENDPOINTS = [
  '../server/api/public/[team]/[collection].get.ts',
  // covers: T5 — the item endpoint's registry lookup moved into the helper (#5296)
  '../server/utils/binder-item.ts'
]
const ITEM_ENDPOINT = '../server/api/public/[team]/[collection]/[itemId].get.ts'

const IMPORT_RE = /import \{ queryRegistry \} from/
const STATIC_REGISTRY_IMPORT_RE = /from ['"][^'"]*crouton-query-registry['"]/

describe('public endpoints under unimport 7', () => {
  // covers: T2
  it('really runs unimport 7, not the pinned 4.1.1', () => {
    expect(unimportVersion.startsWith('7.')).toBe(true)
  })

  const lookup = read(LOOKUP)

  // covers: T2
  it('app-query-registry.js gets import { queryRegistry } when the app has a registry', async () => {
    const ctx = createUnimport({
      imports: [{ name: 'queryRegistry', from: '/app/server/utils/crouton-query-registry' }]
    })
    const { code } = await ctx.injectImports(lookup, 'app-query-registry.js')
    expect(code).toMatch(IMPORT_RE)
  })

  // covers: T2
  it('app-query-registry.js gets no registry import when the app has none', async () => {
    const ctx = createUnimport({ imports: [] })
    const { code } = await ctx.injectImports(lookup, 'app-query-registry.js')
    expect(code).not.toMatch(IMPORT_RE)
    expect(lookup).not.toMatch(STATIC_REGISTRY_IMPORT_RE)
  })

  for (const rel of ENDPOINTS) {
    const source = read(rel)

    // covers: T2
    it(`${rel}: resolves the registry through appQueryRegistry()`, () => {
      expect(source).toMatch(/import \{ appQueryRegistry \} from ['"][./]+lib\/app-query-registry\.js['"]/)
      expect(source).toMatch(/resolveQueryRegistry\(appQueryRegistry\(\)\)/)
      expect(source).not.toMatch(/^declare\s/m)
      expect(source).not.toMatch(STATIC_REGISTRY_IMPORT_RE)
    })
  }

  // covers: T5
  it(`${ITEM_ENDPOINT}: reaches the registry through findBinderItem`, () => {
    const source = read(ITEM_ENDPOINT)
    expect(source).toMatch(/import \{ findBinderItem \} from ['"][./]+utils\/binder-item['"]/)
    expect(source).not.toMatch(/^declare\s/m)
    expect(source).not.toMatch(STATIC_REGISTRY_IMPORT_RE)
  })
})
