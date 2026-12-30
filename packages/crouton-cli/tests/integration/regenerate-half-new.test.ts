/**
 * #4439 — a regeneration WITHOUT --force must not leave a half-new set of files.
 *
 * #1260 keeps existing scaffold files and always writes missing ones. When the
 * config changed (a collection became sortable), the new `reorder.patch.ts` imports
 * `reorderSiblings…` from a kept `queries.ts` that was generated without it, so the
 * app would no longer build. Now the run stops before writing anything and asks for
 * --force. A plainly deleted file is still re-created (case 8, and the unchanged
 * regenerate-preserve.test.ts for #1260).
 *
 * Subprocess-driven (real `crouton config`), `noDb`. Agreed cases 5, 6, 8.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve, join } from 'node:path'
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises'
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
  name: 'half-new-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`
const cfg = (extra: string) => `export default {
  collections: [{ name: 'widgets', fieldsFile: './schema.json'${extra ? `, ${extra}` : ''} }],
  dialect: 'sqlite',
  flags: { noDb: true },
  targets: [{ layer: 'shop', collections: ['widgets'] }]
}
`

const BASE = 'layers/shop/collections/widgets'
const QUERIES_FILE = `${BASE}/server/database/queries.ts`
const REORDER_FILE = `${BASE}/server/api/teams/[id]/shop-widgets/reorder.patch.ts`

let dir: string

async function config(extra: string, args: string[] = []) {
  await writeFile(join(dir, 'crouton.config.js'), cfg(extra))
  return runCLI(['config', ...args], dir)
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else out[p] = await readFile(p, 'utf8')
    }
  }
  await walk(root)
  return out
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-half-new-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
  await writeFile(join(dir, 'schema.json'), SCHEMA)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('regeneration never writes a half-new set (#4439)', () => {
  it('case 5: non-sortable → sortable without --force stops and writes nothing; with --force writes all', async () => {
    const first = await config('')
    expect(first.exitCode, first.stdout + first.stderr).toBe(0)
    // Since #6046 an untouched queries.ts would simply be updated; edit it so it is
    // kept and the half-new stop is still exercised.
    const queriesBefore = await readFile(join(dir, QUERIES_FILE), 'utf8')
    await writeFile(join(dir, QUERIES_FILE), `// hand edit\n${queriesBefore}`)
    const before = await snapshot(join(dir, BASE))
    expect(queriesBefore).not.toContain('reorderSiblings')

    const res = await config('sortable: true')
    const out = res.stdout + res.stderr
    expect(res.exitCode, out).not.toBe(0)
    expect(out).toContain('reorder.patch.ts')
    expect(out).toContain('queries.ts')
    expect(out).toContain('reorderSiblingsShopWidgets')
    expect(out).toContain('--force')
    expect(existsSync(join(dir, REORDER_FILE))).toBe(false)
    expect(await snapshot(join(dir, BASE))).toEqual(before)

    const forced = await config('sortable: true', ['--force'])
    expect(forced.exitCode, forced.stdout + forced.stderr).toBe(0)
    expect(existsSync(join(dir, REORDER_FILE))).toBe(true)
    expect(await readFile(join(dir, QUERIES_FILE), 'utf8')).toContain('reorderSiblingsShopWidgets')
  }, 180_000)

  it('case 6: re-generating an unchanged non-sortable collection preserves every file', async () => {
    const first = await config('')
    expect(first.exitCode, first.stdout + first.stderr).toBe(0)
    const before = await snapshot(join(dir, BASE))

    const again = await config('')
    expect(again.exitCode, again.stdout + again.stderr).toBe(0)
    // Since #6046 unchanged files are no longer listed; nothing is updated either.
    expect(again.stdout).not.toContain('↻ updated')
    expect(await snapshot(join(dir, BASE))).toEqual(before)
  }, 180_000)

  it('case 8: sortable, delete only reorder.patch.ts → re-created without --force, no stop', async () => {
    const first = await config('sortable: true')
    expect(first.exitCode, first.stdout + first.stderr).toBe(0)
    await rm(join(dir, REORDER_FILE))

    const again = await config('sortable: true')
    const out = again.stdout + again.stderr
    expect(again.exitCode, out).toBe(0)
    expect(existsSync(join(dir, REORDER_FILE))).toBe(true)
    expect(out).not.toContain('half-new set of files')
    expect(out).not.toContain('Re-run with --force')
  }, 180_000)
})
