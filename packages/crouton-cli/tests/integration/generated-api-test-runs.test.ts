import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// #4766 — the end-to-end proof that a collection generated with `--tests` really
// passes its OWN generated API test, including the Activité rule (a successful save
// asks for one crouton:activity entry, a failed save none, a failing hook or
// before-read never fails the save). The other *.api.test.ts checks are string
// checks; this one generates and RUNS the file.
//
// The fixture lives INSIDE the repo (not tmpdir): the generated endpoints import
// zod, drizzle-orm, nanoid and nuxt/server (#5578) for real, and those resolve from
// the hoisted root node_modules (`.npmrc` shamefully-hoist). The outer suite skips
// any leftover folder via the `tests/**/.tmp-*/**` exclude in vitest.config.ts.

const exec = promisify(execFile)
const PKG_ROOT = resolve(__dirname, '../..')
const CLI_PATH = resolve(PKG_ROOT, 'bin/crouton-generate.js')

type Run = { stdout: string, stderr: string, exitCode: number }
function run(cmd: string, args: string[], cwd: string): Promise<Run> {
  return exec(cmd, args, {
    cwd,
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: 'test', FORCE_COLOR: '0', CI: 'true' }
  }).then(
    ({ stdout, stderr }) => ({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 }),
    (err: any) => ({
      stdout: (err.stdout as string) ?? '',
      stderr: (err.stderr as string) ?? '',
      exitCode: typeof err.code === 'number' ? err.code : 1
    })
  )
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(__dirname, '.tmp-api-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'api-test-fixture',
    private: true,
    type: 'module',
    dependencies: { '@fyit/crouton-core': '*' }
  }, null, 2))
  writeFileSync(join(dir, 'nuxt.config.ts'),
    'export default defineNuxtConfig({ extends: [\'@fyit/crouton-core\'] })\n')
  writeFileSync(join(dir, 'schema.json'), JSON.stringify({ title: { type: 'string', meta: { required: true } } }))
  mkdirSync(join(dir, 'server', 'db'), { recursive: true })
  writeFileSync(join(dir, 'server/db/translations-ui.ts'), 'export {}\n')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('a generated collection passes its own generated API test (#4766)', () => {
  it('generate --tests, then run the generated *.api.test.ts green', async () => {
    // The generated endpoints load these for real; check they resolve from here (ESM —
    // nuxt/server is resolved through the package's `exports` map).
    const check = await run('node', ['--input-type=module', '-e',
      'for (const m of [\'zod\',\'drizzle-orm\',\'nanoid\',\'nuxt/server\']) console.log(import.meta.resolve(m))'], dir)
    expect(check.exitCode, `the generated endpoints' imports do not resolve from the fixture folder:\n${check.stderr}`).toBe(0)
    expect(check.stdout.trim().split('\n')).toHaveLength(4)

    const gen = await run('node', [CLI_PATH, 'generate', 'shop', 'notes', '--fields-file=schema.json', '--tests'], dir)
    expect(gen.exitCode, `stderr:\n${gen.stderr}\nstdout:\n${gen.stdout}`).toBe(0)

    const col = join(dir, 'layers/shop/collections/notes')
    expect(existsSync(join(col, 'ShopNotes.api.test.ts'))).toBe(true)
    const api = join(col, 'server/api/teams/[id]/shop-notes')
    for (const f of ['index.post.ts', '[noteId].patch.ts', '[noteId].delete.ts']) {
      expect(readFileSync(join(api, f), 'utf8'), f).toContain('crouton:activity')
    }

    const config = join(dir, 'vitest.config.mjs')
    writeFileSync(config, `export default { test: { root: ${JSON.stringify(dir)}, include: ['**/*.api.test.ts'], environment: 'node' } }\n`)
    const test = await run('pnpm', ['exec', 'vitest', 'run', '--config', config, '--reporter=verbose'], PKG_ROOT)
    expect(test.exitCode, `stderr:\n${test.stderr}\nstdout:\n${test.stdout}`).toBe(0)
    expect(test.stdout).toContain('records one Activité entry')
    expect(test.stdout).toContain('a failing Activité hook never fails the save')
    expect(test.stdout).toContain('a failing before-read never fails the save')
  }, 150_000)
})
