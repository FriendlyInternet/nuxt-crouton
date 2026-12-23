// Framework dependency ranges a scaffolded app writes (#5316). Inside the
// monorepo the scaffold writes `catalog:`; outside it writes the ranges the
// repo catalog held when this CLI shipped, from catalog-versions.json.
// Regenerate with `pnpm --filter @fyit/crouton-cli catalog-versions`;
// tests/unit/catalog-versions.test.ts fails when it drifts from pnpm-workspace.yaml.
// A file read (not a JSON import) behaves the same under jiti, vitest and tsc.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const CATALOG_DEPS = ['@libsql/client', 'drizzle-orm', 'nuxt', 'vue', 'vue-router', 'drizzle-kit', 'wrangler', 'typescript'] as const

const unquote = (s: string): string => s.trim().replace(/^(['"])(.*)\1$/, '$2')

// The indented lines after a top-level `catalog:` line, up to the next top-level line.
const CATALOG_BLOCK = /^catalog:[^\n]*\n((?:[ \t][^\n]*\n?|[ \t]*\r?\n)*)/m
const ENTRY = /^\s*('[^']+'|"[^"]+"|[^:\s#]+)\s*:\s*(.+?)(?:\s+#.*)?\s*$/

/** Read the flat `catalog:` block of a pnpm-workspace.yaml into `{ name: range }`. */
export function parseCatalog(workspaceYaml: string): Record<string, string> {
  const block = workspaceYaml.match(CATALOG_BLOCK)?.[1] ?? ''
  const entries = block.split('\n').map(line => line.match(ENTRY)).filter(m => m !== null)
  return Object.fromEntries(entries.map(m => [unquote(m[1]!), unquote(m[2]!)]))
}

export function readCatalogVersions(): Record<string, string> {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./catalog-versions.json', import.meta.url)), 'utf8'))
}
