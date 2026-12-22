/**
 * #5104 — `crouton config --only X` must not shrink crouton.layout.json to the
 * one collection it regenerated. Subprocess-driven (real `crouton config`), `noDb`.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve, join } from 'node:path'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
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

const COLS = ['clients', 'projects', 'invoices']
const SCHEMA = JSON.stringify({ title: { type: 'string', meta: { required: true } } })
const PKG = JSON.stringify({
  name: 'only-layout-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-layout': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core', '@fyit/crouton-layout'] })\n`
const CONFIG = `export default {
  collections: [${COLS.map(c => `{ name: '${c}', fieldsFile: './schema.json' }`).join(', ')}],
  dialect: 'sqlite',
  flags: { noDb: true },
  targets: [{ layer: 'shop', collections: [${COLS.map(c => `'${c}'`).join(', ')}] }]
}
`

let dir: string
const layout = () => readFile(join(dir, 'crouton.layout.json'), 'utf8')

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-only-layout-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
  await writeFile(join(dir, 'schema.json'), SCHEMA)
  await writeFile(join(dir, 'crouton.config.js'), CONFIG)
  const first = await runCLI(['config'], dir)
  expect(first.exitCode, first.stdout + first.stderr).toBe(0)
  const full = await layout()
  for (const key of ['shopClients', 'shopProjects', 'shopInvoices']) expect(full, key).toContain(key)
}, 120_000)
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('config --only keeps the whole default layout (#5104)', () => {
  it('still binds every configured collection after `config --only invoices`', async () => {
    const res = await runCLI(['config', '--only', 'invoices'], dir)
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const after = await layout()
    for (const key of ['shopClients', 'shopProjects', 'shopInvoices']) expect(after, key).toContain(key)
  }, 120_000)
})
