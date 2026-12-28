/**
 * Source check: server code reads `import.meta.<name>` only in its plain form (#5929).
 *
 * Nitro's dev bundle replaces only the literal text `import.meta.<name>` (e.g.
 * `import.meta.dev` → `true`). Anything indirect — a cast like
 * `(import.meta as { dev?: boolean }).dev`, `import.meta['dev']`,
 * `import.meta?.dev` or `const m = import.meta` — is compiled to a runtime read of
 * `globalThis._importMeta_`, which has no `dev` key. That silently turned
 * collab's local (in-memory) mode off on every `nuxt dev` server until #5929.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const pkgRoot = resolve(__dirname, '..')
const serverDir = join(pkgRoot, 'server')

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...tsFiles(full))
    else if (full.endsWith('.ts')) out.push(full)
  }
  return out
}

describe('server import.meta reads (#5929)', () => {
  // covers: T1
  it('no file under server/ reads import.meta indirectly', () => {
    const files = tsFiles(serverDir)
    expect(files.length).toBeGreaterThan(0)
    const hits: string[] = []
    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/import\.meta(?!\.\w)/.test(line)) hits.push(`${relative(pkgRoot, file)}:${i + 1}`)
      })
    }
    expect(hits).toEqual([])
  })
})
