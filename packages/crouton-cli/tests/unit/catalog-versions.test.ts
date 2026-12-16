// #5316 — a standalone scaffold writes the framework ranges shipped in
// lib/catalog-versions.json. This fails when that file drifts from the repo catalog.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CATALOG_DEPS, parseCatalog, readCatalogVersions } from '../../lib/catalog-versions.ts'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')

describe('catalog-versions (#5316)', () => {
  it('lib/catalog-versions.json equals the pnpm-workspace.yaml catalog — rerun `pnpm --filter @fyit/crouton-cli catalog-versions`', () => {
    const catalog = parseCatalog(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8'))
    const expected = Object.fromEntries(CATALOG_DEPS.map(name => [name, catalog[name]]))
    expect(readCatalogVersions()).toEqual(expected)
  })

  it('parseCatalog reads only the flat catalog: block (quoted keys, comments, stops at the next top-level key)', () => {
    const yaml = [
      'packages:',
      '  - \'packages/*\'',
      '# comment',
      'catalog:',
      '  nuxt: ^4.7.0',
      '  \'@libsql/client\': ^0.17.4 # trailing',
      '',
      '  # indented comment',
      '  "vue": \'^3.5.46\'',
      'overrides:',
      '  nuxt: 1.0.0'
    ].join('\n')
    expect(parseCatalog(yaml)).toEqual({ 'nuxt': '^4.7.0', '@libsql/client': '^0.17.4', 'vue': '^3.5.46' })
  })
})
