// @vitest-environment node
/**
 * The public collection endpoints must pick up the app's query registry under
 * unimport 7 (#4845). The repo pins unimport 4.1.1, which hides the bug, so this
 * test loads the real 7.x through the `unimport-7` alias and runs it on the raw
 * endpoint source exactly as Nitro would.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createUnimport } from 'unimport-7'

const require = createRequire(import.meta.url)
const unimportVersion: string = require('unimport-7/package.json').version

const ENDPOINTS = [
  '../server/api/public/[team]/[collection].get.ts',
  '../server/api/public/[team]/[collection]/[itemId].get.ts'
]

const IMPORT_RE = /import \{ queryRegistry \} from/

describe('public endpoints under unimport 7', () => {
  // covers: T2
  it('really runs unimport 7, not the pinned 4.1.1', () => {
    expect(unimportVersion.startsWith('7.')).toBe(true)
  })

  for (const rel of ENDPOINTS) {
    const source = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

    // covers: T2
    it(`${rel}: gets import { queryRegistry } when the app has a registry`, async () => {
      const ctx = createUnimport({
        imports: [{ name: 'queryRegistry', from: '/app/server/utils/crouton-query-registry' }]
      })
      const { code } = await ctx.injectImports(source)
      expect(code).toMatch(IMPORT_RE)
    })

    // covers: T2
    it(`${rel}: gets no registry import when the app has none`, async () => {
      const ctx = createUnimport({ imports: [] })
      const { code } = await ctx.injectImports(source)
      expect(code).not.toMatch(IMPORT_RE)
      expect(source).not.toMatch(/from ['"][^'"]*crouton-query-registry['"]/)
    })
  }
})
