/**
 * #5474 — a field may not share a name with a renamed tree column.
 *
 * Before: `hierarchy: { parentField: 'parent' }` plus a user field `parent` generated
 * happily — the DB schema dropped the user field, types.ts listed `parent` twice and
 * the form showed the tree picker in its place. Now the generator stops before it
 * writes anything, naming the field and the hierarchy setting.
 *
 * Subprocess-driven (real `crouton config`), `noDb`.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve, join } from 'node:path'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { linkCore } from '../helpers/link-core.ts'

const exec = promisify(execFile)
const CLI_PATH = resolve(__dirname, '../../bin/crouton-generate.js')

function runCLI(args: string[], cwd: string) {
  return exec('node', [CLI_PATH, ...args], {
    cwd,
    timeout: 90_000,
    env: { ...process.env, NODE_ENV: 'test', FORCE_COLOR: '0' }
  }).then(
    ({ stdout, stderr }) => ({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 }),
    (err: any) => ({
      stdout: (err.stdout as string) ?? '',
      stderr: (err.stderr as string) ?? '',
      exitCode: typeof err.code === 'number' ? err.code : 1
    })
  )
}

const PKG = JSON.stringify({
  name: 'hierarchy-name-clash-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`
const cfg = (extra: string) => `export default {
  collections: [{ name: 'widgets', fieldsFile: './schema.json', ${extra} }],
  dialect: 'sqlite',
  flags: { noDb: true },
  targets: [{ layer: 'shop', collections: ['widgets'] }]
}
`

const SCHEMA_FILE = 'layers/shop/collections/widgets/server/database/schema.ts'

let dir: string

async function generateWith(extra: string, schema: Record<string, unknown>) {
  await writeFile(join(dir, 'schema.json'), JSON.stringify(schema))
  await writeFile(join(dir, 'crouton.config.js'), cfg(extra))
  return runCLI(['config'], dir)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-hierarchy-clash-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const title = { type: 'string', meta: { required: true } }

describe('crouton config — field names vs renamed tree columns (#5474)', () => {
  // covers: T1
  it('refuses a field named like a renamed parent column', async () => {
    const res = await generateWith(
      `hierarchy: { enabled: true, parentField: 'parent' }`,
      { title, parent: { type: 'string', meta: { label: 'Parent note' } } }
    )
    const out = res.stdout + res.stderr
    expect(res.exitCode, out).not.toBe(0)
    expect(out).toContain('"parent"')
    expect(out).toContain('hierarchy.parentField')
    expect(existsSync(join(dir, 'layers'))).toBe(false)
  }, 120_000)

  // covers: T2
  it('refuses a field named like a renamed path column', async () => {
    const res = await generateWith(
      `hierarchy: { enabled: true, pathField: 'route' }`,
      { title, route: { type: 'string' } }
    )
    const out = res.stdout + res.stderr
    expect(res.exitCode, out).not.toBe(0)
    expect(out).toContain('"route"')
    expect(out).toContain('hierarchy.pathField')
    expect(existsSync(join(dir, 'layers'))).toBe(false)
  }, 120_000)

  it('still generates a tree with a renamed column when no field clashes', async () => {
    const res = await generateWith(
      `hierarchy: { enabled: true, parentField: 'parent' }`,
      { title }
    )
    const out = res.stdout + res.stderr
    expect(res.exitCode, out).toBe(0)
    const schema = await readFile(join(dir, SCHEMA_FILE), 'utf8')
    expect(schema).toContain(`parent: text('parent')`)
  }, 120_000)
})
