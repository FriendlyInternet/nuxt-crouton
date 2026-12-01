// The shipped module registry, used as the base package list outside the
// crouton monorepo (#4709). Regenerate with `pnpm --filter @fyit/crouton-cli snapshot`.
// A file read (not a JSON import) behaves the same under jiti, vitest and tsc.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function readRegistrySnapshot(): Record<string, any> {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./registry-snapshot.json', import.meta.url)), 'utf8'))
}
