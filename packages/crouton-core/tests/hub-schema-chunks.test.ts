// @vitest-environment node
//
// The rule (#5597): NuxtHub copies only `schema.mjs` into
// node_modules/@nuxthub/db, so a split schema crashed the app. crouton-core
// copies the other chunks and fails loudly if a `./` import is still missing.
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { copyHubSchemaChunks } from '../modules/hub-schema-chunks'

const dirs: string[] = []
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'hub-chunks-'))
  dirs.push(d)
  return d
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('copyHubSchemaChunks', () => {
  // covers: T1
  it('copies every schema chunk except schema.mjs, and skips non-.mjs files', async () => {
    const src = tempDir()
    const dest = join(tempDir(), 'node_modules/@nuxthub/db')
    writeFileSync(join(src, 'schema.mjs'), 'import { a } from "./schema-abc.mjs"\nexport { a }\n')
    writeFileSync(join(src, 'schema-abc.mjs'), 'import { b } from \'./chunk-def.mjs\'\nexport const a = b\n')
    writeFileSync(join(src, 'chunk-def.mjs'), 'export const b = 1\n')
    writeFileSync(join(src, 'schema.d.mts'), 'export declare const a: number\n')

    const copied = await copyHubSchemaChunks(src, dest)

    expect(copied).toEqual(['chunk-def.mjs', 'schema-abc.mjs'])
    expect(readdirSync(dest).sort()).toEqual(['chunk-def.mjs', 'schema-abc.mjs'])
    expect(existsSync(join(dest, 'schema.d.mts'))).toBe(false)
  })

  // covers: T2
  it('does nothing for an unsplit schema or a missing source folder', async () => {
    const src = tempDir()
    const dest = join(tempDir(), 'db')
    writeFileSync(join(src, 'schema.mjs'), 'export const a = 1\n')

    await expect(copyHubSchemaChunks(src, dest)).resolves.toEqual([])
    expect(existsSync(dest)).toBe(false)

    const missingDest = join(tempDir(), 'db')
    await expect(copyHubSchemaChunks(join(src, 'nope'), missingDest)).resolves.toEqual([])
    expect(existsSync(missingDest)).toBe(false)
  })

  // covers: T3
  it('fails naming the file when a ./ import is still missing', async () => {
    const src = tempDir()
    const dest = join(tempDir(), 'db')
    writeFileSync(join(src, 'schema.mjs'), 'import { a } from "./schema-missing.mjs"\nexport { a }\n')

    await expect(copyHubSchemaChunks(src, dest)).rejects.toThrow(/schema-missing\.mjs/)
  })
})
