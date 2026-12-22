/**
 * #4439 — sortable and tree collections always use the field name `order`.
 *
 * Before: `orderField` could be set in three places, and each generated file read
 * it on its own (the column was always `order`, the queries used the setting, the
 * reorder endpoint read only `hierarchy.orderField`), so a drag could save nothing.
 * Now every generated file uses `order`; `orderField: 'order'` is accepted, any
 * other value stops the generator before it writes anything.
 *
 * Subprocess-driven (real `crouton config`), `noDb`. Agreed cases 1–4.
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
  name: 'order-field-fixture',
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

const BASE = 'layers/shop/collections/widgets'
const SCHEMA_FILE = `${BASE}/server/database/schema.ts`
const QUERIES_FILE = `${BASE}/server/database/queries.ts`
const REORDER_FILE = `${BASE}/server/api/teams/[id]/shop-widgets/reorder.patch.ts`
const MOVE_FILE = `${BASE}/server/api/teams/[id]/shop-widgets/[widgetId]/move.patch.ts`
const COMPOSABLE_FILE = `${BASE}/app/composables/useShopWidgets.ts`

let dir: string

async function generateWith(extra: string) {
  await writeFile(join(dir, 'crouton.config.js'), cfg(extra))
  return runCLI(['config'], dir)
}
const read = (p: string) => readFile(join(dir, p), 'utf8')

async function allFiles(root: string): Promise<string[]> {
  const out: string[] = []
  for (const e of await readdir(root, { withFileTypes: true })) {
    const p = join(root, e.name)
    if (e.isDirectory()) out.push(...await allFiles(p))
    else out.push(p)
  }
  return out
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-order-field-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
  await writeFile(join(dir, 'schema.json'), SCHEMA)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

function expectOrderEverywhere(files: { schema: string; queries: string; reorder: string; composable: string }) {
  expect(files.schema).toContain(`order: integer('order')`)
  expect(files.queries).toContain('asc(tables.shopWidgets.order)')
  expect(files.queries).toContain('updates: { id: string; order: number }[]')
  expect(files.queries).toContain('.set({ order })')
  expect(files.reorder).toContain(`typeof update.order !== 'number'`)
  expect(files.composable).toContain(`orderField: 'order'`)
}

async function readFour() {
  return {
    schema: await read(SCHEMA_FILE),
    queries: await read(QUERIES_FILE),
    reorder: await read(REORDER_FILE),
    composable: await read(COMPOSABLE_FILE)
  }
}

describe('sortable / tree collections always use `order` (#4439)', () => {
  it('case 1: sortable: true → every file uses `order`, none mentions `position`', async () => {
    const res = await generateWith('sortable: true')
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expectOrderEverywhere(await readFour())
    for (const f of await allFiles(join(dir, BASE))) {
      expect(await readFile(f, 'utf8'), f).not.toContain('position')
    }
  }, 120_000)

  it('case 2: hierarchy: { enabled: true } → every file uses `order`, move uses body.order', async () => {
    const res = await generateWith('hierarchy: { enabled: true }')
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const schema = await read(SCHEMA_FILE)
    const queries = await read(QUERIES_FILE)
    expect(schema).toContain(`order: integer('order')`)
    expect(queries).toContain('updates: { id: string; order: number }[]')
    expect(queries).toContain('.set({ order: update.order })')
    expect(await read(REORDER_FILE)).toContain(`typeof update.order !== 'number'`)
    expect(await read(MOVE_FILE)).toContain('body.order')
    expect(await read(COMPOSABLE_FILE)).toContain(`orderField: 'order'`)
  }, 120_000)

  it(`case 3: sortable: { enabled: true, orderField: 'order' } → accepted, same output as case 1`, async () => {
    const one = await generateWith('sortable: true')
    expect(one.exitCode, one.stdout + one.stderr).toBe(0)
    const first = await readFour()
    await rm(join(dir, 'layers'), { recursive: true, force: true })
    const three = await generateWith(`sortable: { enabled: true, orderField: 'order' }`)
    expect(three.exitCode, three.stdout + three.stderr).toBe(0)
    expect(await readFour()).toEqual(first)
    expectOrderEverywhere(first)
  }, 120_000)

  for (const [label, extra] of [
    ['sortable.orderField', `sortable: { enabled: true, orderField: 'position' }`],
    ['hierarchy.orderField', `hierarchy: { enabled: true, orderField: 'position' }`],
    ['top-level orderField with sortable: true', `sortable: true, orderField: 'position'`]
  ] as const) {
    it(`case 4: ${label} = 'position' → stops with the message, writes no file`, async () => {
      const res = await generateWith(extra)
      const out = res.stdout + res.stderr
      expect(res.exitCode, out).not.toBe(0)
      expect(out).toContain('orderField "position" is not supported')
      expect(out).toContain('#4439')
      expect(existsSync(join(dir, BASE))).toBe(false)
    }, 120_000)
  }
})
