/**
 * #5172 — `crouton config` without --force checks every targeted collection's schema
 * field names against its kept `types.ts` BEFORE writing anything. Subprocess-driven
 * (real `crouton config`), `noDb`, mirroring config-only-layout.test.ts.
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

const SCHEMA = JSON.stringify({ title: { type: 'string', meta: { required: true } } })
const PKG = JSON.stringify({
  name: 'field-drift-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`

function config(cols: string[]): string {
  return `export default {
  collections: [${cols.map(c => `{ name: '${c}', fieldsFile: './${c}.json' }`).join(', ')}],
  dialect: 'sqlite',
  flags: { noDb: true },
  targets: [{ layer: 'shop', collections: [${cols.map(c => `'${c}'`).join(', ')}] }]
}
`
}

const col = (name: string, file: string) => join(dir, 'layers/shop/collections', name, file)
const FIRST_FILES = ['server/database/schema.ts', 'types.ts', 'app/components/_Form.vue']

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-field-drift-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
  for (const c of ['clients', 'projects', 'invoices']) await writeFile(join(dir, `${c}.json`), SCHEMA)
  await writeFile(join(dir, 'crouton.config.js'), config(['clients', 'projects']))
  const first = await runCLI(['config'], dir)
  expect(first.exitCode, first.stdout + first.stderr).toBe(0)
  expect(existsSync(col('projects', 'types.ts'))).toBe(true)
}, 120_000)
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('crouton config field-drift pre-pass (#5172)', () => {
  it('(e) files behind the generator but same field names → no stop, new collection written, kept file kept', async () => {
    const schemaPath = col('clients', 'server/database/schema.ts')
    const mutated = `// stands in for output from an older generator\n${await readFile(schemaPath, 'utf8')}`
    await writeFile(schemaPath, mutated)
    await writeFile(join(dir, 'crouton.config.js'), config(['clients', 'projects', 'invoices']))
    const res = await runCLI(['config'], dir)
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(existsSync(col('invoices', 'types.ts'))).toBe(true)
    expect(await readFile(schemaPath, 'utf8')).toBe(mutated)
  }, 120_000)

  it('(f) added field on the SECOND collection → stops before any write', async () => {
    const before = await Promise.all(FIRST_FILES.map(f => readFile(col('clients', f), 'utf8')))
    await writeFile(join(dir, 'projects.json'), JSON.stringify({ ...JSON.parse(SCHEMA), budget: { type: 'number' } }))
    await writeFile(join(dir, 'crouton.config.js'), config(['clients', 'projects', 'invoices']))
    const res = await runCLI(['config'], dir)
    const out = res.stdout + res.stderr
    expect(res.exitCode, out).not.toBe(0)
    expect(out).toContain('shop/projects')
    expect(out).toContain('added: budget')
    expect(await Promise.all(FIRST_FILES.map(f => readFile(col('clients', f), 'utf8')))).toEqual(before)
    expect(existsSync(join(dir, 'layers/shop/collections/invoices'))).toBe(false)
  }, 120_000)
})
