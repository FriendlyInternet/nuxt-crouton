/**
 * Filesystem helpers for the CLI.
 *
 * Kept local on purpose (#4950): `npx @fyit/crouton-cli` installs only the CLI, so a runtime
 * import of another `@fyit/*` package (e.g. crouton-core) throws outside the monorepo.
 */

import fsp from 'node:fs/promises'

/**
 * Check if a file or directory exists at the given path.
 */
export async function fileExists(path: string): Promise<boolean> {
  try {
    await fsp.access(path)
    return true
  } catch {
    return false
  }
}
