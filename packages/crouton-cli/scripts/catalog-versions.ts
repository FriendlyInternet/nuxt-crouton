// Regenerates lib/catalog-versions.json from the repo catalog in pnpm-workspace.yaml.
// Run: pnpm --filter @fyit/crouton-cli catalog-versions
// A standalone scaffold writes these ranges for its framework deps (#5316);
// tests/unit/catalog-versions.test.ts fails when it drifts from the catalog.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CATALOG_DEPS, parseCatalog } from '../lib/catalog-versions.ts'

const catalog = parseCatalog(readFileSync(fileURLToPath(new URL('../../../pnpm-workspace.yaml', import.meta.url)), 'utf8'))
const picked: Record<string, string> = {}
for (const name of CATALOG_DEPS) {
  const range = catalog[name]
  if (!range) throw new Error(`pnpm-workspace.yaml catalog has no entry for ${name}`)
  picked[name] = range
}
writeFileSync(fileURLToPath(new URL('../lib/catalog-versions.json', import.meta.url)), `${JSON.stringify(picked, null, 2)}\n`)
console.log(`wrote catalog-versions.json (${Object.keys(picked).length} entries)`)
