/**
 * #5539 — `--no-db`, `--no-translations` (the forms the guides teach) must take effect.
 *
 * citty negates `--no-x` into `x: false` itself, so options declared as `noDb` /
 * `noTranslations` were silently ignored when typed dashed. The camelCase forms
 * (`--noDb`, `--noTranslations`) stay as deprecated aliases (#5527 passes them).
 *
 * The database step is judged by the `DATABASE SETUP` line in stdout — never the exit
 * code where that step runs, because a bare temp app can't finish the migration.
 * Subprocess-driven, mirroring regenerate-preserve.test.ts.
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

const SCHEMA = JSON.stringify({
  title: { type: 'string', meta: { translatable: true } },
  price: { type: 'decimal' }
})

const PKG_JSON = JSON.stringify({
  name: 'no-flags-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})

const NUXT_CONFIG = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`

const configFile = (flags = '') => `export default {
  collections: [{ name: 'products', fieldsFile: './p.json' }],
  dialect: 'sqlite',${flags ? `\n  flags: ${flags},` : ''}
  targets: [{ layer: 'shop', collections: ['products'] }]
}
`

const SCHEMA_TS = 'layers/shop/collections/products/server/database/schema.ts'
const DB_LINE = 'DATABASE SETUP'

let dir: string

const schemaTs = () => readFile(join(dir, SCHEMA_TS), 'utf8')
const out = (r: { stdout: string, stderr: string }) => r.stdout + r.stderr
const gen = (extra: string[]) =>
  runCLI(['generate', 'shop', 'products', '--fields-file=p.json', ...extra], dir)

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-no-flags-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG_JSON)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT_CONFIG)
  await writeFile(join(dir, 'p.json'), SCHEMA)
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('generate <layer> <collection> — dashed negations (#5539)', () => {
  it('T1: --no-db skips the database step and exits 0', async () => {
    const r = await gen(['--no-db'])
    expect(r.exitCode, out(r)).toBe(0)
    expect(out(r)).not.toContain(DB_LINE)
  }, 120_000)

  it('T2: --no-translations --no-db leaves no translations column', async () => {
    const r = await gen(['--no-translations', '--no-db'])
    expect(r.exitCode, out(r)).toBe(0)
    expect(await schemaTs()).not.toMatch(/translations/)
  }, 120_000)

  it('T3: camelCase aliases still work, and with neither option the DB step runs', async () => {
    const camel = await gen(['--noDb'])
    expect(camel.exitCode, out(camel)).toBe(0)
    expect(out(camel)).not.toContain(DB_LINE)

    const camelT = await gen(['--noTranslations', '--noDb', '--force'])
    expect(camelT.exitCode, out(camelT)).toBe(0)
    expect(await schemaTs()).not.toMatch(/translations/)

    // Without --no-translations the translatable field gets its column (proves T2 means something).
    const withT = await gen(['--noDb', '--force'])
    expect(withT.exitCode, out(withT)).toBe(0)
    expect(await schemaTs()).toMatch(/translations/)

    // Neither option typed → the database step runs (exit code not judged: a bare dir can't migrate).
    const plain = await gen(['--force'])
    expect(out(plain)).toContain(DB_LINE)
  }, 240_000)
})

describe('config mode — dashed negations reach the run (#5539)', () => {
  it('T4a: generate --config … --no-db --no-translations skips the DB step and the column', async () => {
    await writeFile(join(dir, 'crouton.config.js'), configFile())
    const r = await runCLI(['generate', '--config', './crouton.config.js', '--no-db', '--no-translations'], dir)
    expect(r.exitCode, out(r)).toBe(0)
    expect(out(r)).not.toContain(DB_LINE)
    expect(await schemaTs()).not.toMatch(/translations/)
  }, 120_000)

  it('T4b: generate --no-db with the config auto-found skips the DB step', async () => {
    await writeFile(join(dir, 'crouton.config.js'), configFile())
    const r = await runCLI(['generate', '--no-db'], dir)
    expect(r.exitCode, out(r)).toBe(0)
    expect(out(r)).not.toContain(DB_LINE)
  }, 120_000)

  it('T4c: config --no-db skips the DB step', async () => {
    await writeFile(join(dir, 'crouton.config.js'), configFile())
    const r = await runCLI(['config', '--no-db'], dir)
    expect(r.exitCode, out(r)).toBe(0)
    expect(out(r)).not.toContain(DB_LINE)
  }, 120_000)

  it('T4d: flags.noDb in the config file still skips it with no option typed', async () => {
    await writeFile(join(dir, 'crouton.config.js'), configFile('{ noDb: true }'))
    const r = await runCLI(['config'], dir)
    expect(r.exitCode, out(r)).toBe(0)
    expect(out(r)).not.toContain(DB_LINE)
  }, 120_000)
})
