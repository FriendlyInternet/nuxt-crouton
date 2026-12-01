// Regenerates lib/registry-snapshot.json from the monorepo's crouton.manifest.ts files.
// Run: pnpm --filter @fyit/crouton-cli snapshot
// Outside the monorepo `loadModules()` starts from this snapshot (#4709);
// tests/unit/registry-snapshot.test.ts fails when it drifts from the manifests.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { discoverManifests, getModuleRegistryMap } from '../lib/utils/manifest-loader.ts'

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
const map = getModuleRegistryMap(await discoverManifests(repoRoot))
writeFileSync(fileURLToPath(new URL('../lib/registry-snapshot.json', import.meta.url)), `${JSON.stringify(map, null, 2)}\n`)
console.log(`wrote registry-snapshot.json (${Object.keys(map).length} entries)`)
