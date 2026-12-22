// Give a temp app the crouton-core it would have after an install (#5536).
// The generator refuses to run without field types, and those come from
// crouton-core's crouton.manifest.ts — so a temp app outside the repo gets a
// link to the repo's packages/crouton-core, the way pnpm would install it.
import { mkdirSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repo's packages/crouton-core. */
export const CORE_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../crouton-core')

/** Link `appDir/node_modules/@fyit/crouton-core` to the repo's crouton-core. */
export function linkCore(appDir: string): void {
  const scope = join(appDir, 'node_modules', '@fyit')
  mkdirSync(scope, { recursive: true })
  symlinkSync(CORE_DIR, join(scope, 'crouton-core'), 'dir')
}
