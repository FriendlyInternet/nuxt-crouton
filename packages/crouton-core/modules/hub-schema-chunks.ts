import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineNuxtModule } from '@nuxt/kit'

/**
 * Copies the schema chunks NuxtHub leaves behind (#5597).
 *
 * `@nuxthub/core` builds the database schema into `<buildDir>/hub/db`. The
 * bundler can split it into `schema.mjs` + `schema-<hash>.mjs`, but NuxtHub
 * copies only `schema.mjs` into `node_modules/@nuxthub/db`
 * (`dist/module.mjs` L412 in 0.10.17, inside `app:templatesGenerated`). The
 * copied `schema.mjs` then imports a file that is not there, and the app
 * fails with `ERR_MODULE_NOT_FOUND … schema-<hash>.mjs` — at the first start
 * after `crouton generate`, and in the server of a clean `nuxt build`.
 *
 * This module copies every other `.mjs` from `<buildDir>/hub/db` next to it,
 * then fails loudly, naming the file, if any `./` import is still missing.
 *
 * Known limit: NuxtHub's dev watcher (`dist/module.mjs` L395) re-copies only
 * `schema.mjs` after a schema change; restarting `nuxt dev` fixes it.
 *
 * Delete this module once `@nuxthub/core` copies all files from `hub/db`.
 * Earlier workarounds for the same fault: #4081, #5101.
 */

const RELATIVE_IMPORT_RE = /(?:from|import)\s*\(?\s*["']\.\/([^"']+)["']/g

function relativeImports(source: string): string[] {
  return [...source.matchAll(RELATIVE_IMPORT_RE)].map(m => m[1]!)
}

async function copyChunks(srcDir: string, destDir: string, chunks: string[]): Promise<void> {
  if (!chunks.length) return
  await mkdir(destDir, { recursive: true })
  await Promise.all(chunks.map(name => copyFile(join(srcDir, name), join(destDir, name))))
}

async function assertImportsPresent(srcDir: string, destDir: string, file: string): Promise<void> {
  const source = await readFile(join(srcDir, file), 'utf8')
  const missing = relativeImports(source).find(name => !existsSync(join(destDir, name)))
  if (missing) {
    throw new Error(`[crouton-core] @nuxthub/db: ${file} imports ./${missing}, which is missing from ${destDir} (#5597)`)
  }
}

export async function copyHubSchemaChunks(srcDir: string, destDir: string): Promise<string[]> {
  if (!existsSync(srcDir)) return []

  const files = await readdir(srcDir)
  const chunks = files.filter(name => name.endsWith('.mjs') && name !== 'schema.mjs').sort()
  await copyChunks(srcDir, destDir, chunks)

  const toCheck = files.includes('schema.mjs') ? ['schema.mjs', ...chunks] : chunks
  for (const file of toCheck) {
    await assertImportsPresent(srcDir, destDir, file)
  }

  return chunks
}

export default defineNuxtModule({
  meta: { name: 'crouton-hub-schema-chunks' },
  setup(_, nuxt) {
    // Registered inside modules:done so it runs AFTER NuxtHub's own
    // app:templatesGenerated hook (which writes hub/db and copies schema.mjs).
    nuxt.hook('modules:done', () => {
      nuxt.hook('app:templatesGenerated', async () => {
        await copyHubSchemaChunks(
          join(nuxt.options.buildDir, 'hub/db'),
          join(nuxt.options.rootDir, 'node_modules/@nuxthub/db')
        )
      })
    })
  }
})
