/**
 * #6046 — a plain `crouton config` (no --force) updates the generated files nobody
 * edited since they were generated and keeps the ones someone changed.
 *
 * The record (`.crouton-generated.json`, #6035) holds each written file's sha256. On a
 * re-run: on disk equal to the record → untouched → `↻ updated`; differs → kept as
 * edited; no entry → kept without a record; no/unreadable record → every file kept
 * (`⏭ preserved`, as before). `crouton generate`, `--force` and the field-name stop keep
 * today's behaviour. Two import guards stop an update that would not build.
 *
 * Subprocess-driven (real CLI), mirroring regenerate-half-new.test.ts.
 * `pretendOlderGeneration` simulates "the template changed since this file was
 * generated": it writes other content and records that content's sha256.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { mkdtemp, mkdir, rm, writeFile, readFile, readdir } from 'node:fs/promises'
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

const SCHEMA = { title: { type: 'string', meta: { required: true } } }
const PKG = JSON.stringify({
  name: 'update-untouched-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`
const cfg = (extra: string, flags: string) => `export default {
  collections: [{ name: 'widgets', fieldsFile: './schema.json'${extra ? `, ${extra}` : ''} }],
  dialect: 'sqlite',
  flags: { ${flags} },
  targets: [{ layer: 'shop', collections: ['widgets'] }]
}
`

const BASE = 'layers/shop/collections/widgets'
const API = `${BASE}/server/api/teams/[id]/shop-widgets`
const QUERIES = `${BASE}/server/database/queries.ts`
const SCHEMA_TS = `${BASE}/server/database/schema.ts`
const FORM = `${BASE}/app/components/_Form.vue`
const LIST = `${BASE}/app/components/List.vue`
const LIST_GET = `${API}/index.get.ts`
const POST = `${API}/index.post.ts`
const REORDER = `${API}/reorder.patch.ts`
const SEED = `${BASE}/seed.json`
const RECORD = '.crouton-generated.json'

let dir: string

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const read = (rel: string) => readFile(join(dir, rel), 'utf8')
const write = (rel: string, content: string) => writeFile(join(dir, rel), content)
const out = (r: { stdout: string; stderr: string }) => r.stdout + r.stderr

async function config(extra = '', args: string[] = [], flags = 'noDb: true') {
  await writeFile(join(dir, 'crouton.config.js'), cfg(extra, flags))
  return runCLI(['config', ...args], dir)
}

async function readRecordJson() {
  return JSON.parse(await read(RECORD))
}

/** Write `content` and record it as what the generator produced (a template change since). */
async function pretendOlderGeneration(rel: string, content: string) {
  await write(rel, content)
  const rec = await readRecordJson()
  rec.files[rel] = { ...rec.files[rel], sha256: sha(content) }
  await write(RECORD, `${JSON.stringify(rec, null, 2)}\n`)
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else result[p] = await readFile(p, 'utf8')
    }
  }
  await walk(root)
  return result
}

async function firstRun(extra = '') {
  const r = await config(extra)
  expect(r.exitCode, out(r)).toBe(0)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-update-untouched-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG)
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
  await writeFile(join(dir, 'schema.json'), JSON.stringify(SCHEMA))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('a plain crouton config updates untouched files and keeps edited ones (#6046)', () => {
  // covers: T1
  it('recorded and untouched → rewritten, `↻ updated`, new sha in the record', async () => {
    await firstRun()
    const original = await read(FORM)
    await pretendOlderGeneration(FORM, `${original}<!-- old template -->\n`)
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(await read(FORM)).toBe(original)
    expect(r.stdout).toContain('↻ updated app/components/_Form.vue')
    expect(r.stdout).toContain('updated 1 file(s) nobody edited since they were generated')
    expect((await readRecordJson()).files[FORM].sha256).toBe(sha(original))
  }, 180_000)

  // covers: T1
  it('recorded, then one character added → byte-identical, listed as kept-edited, entry unchanged', async () => {
    await firstRun()
    const edited = `${await read(LIST)}!`
    await write(LIST, edited)
    const entryBefore = (await readRecordJson()).files[LIST]
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(await read(LIST)).toBe(edited)
    expect(r.stdout).toContain('kept 1 file(s) you edited:')
    expect(r.stdout).toContain('· app/components/List.vue')
    expect((await readRecordJson()).files[LIST]).toEqual(entryBefore)
  }, 180_000)

  // covers: T1
  it('entry deleted from the record → byte-identical, kept without a record', async () => {
    await firstRun()
    const changed = `${await read(FORM)}<!-- x -->\n`
    await write(FORM, changed)
    const rec = await readRecordJson()
    delete rec.files[FORM]
    await write(RECORD, `${JSON.stringify(rec, null, 2)}\n`)
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(await read(FORM)).toBe(changed)
    expect(r.stdout).toContain('kept 1 file(s) without a record:')
    expect(r.stdout).toContain('· app/components/_Form.vue')
  }, 180_000)

  // covers: T1
  it('record file deleted → every file byte-identical, `⏭ preserved 12 existing file(s)` as before', async () => {
    await firstRun()
    await pretendOlderGeneration(FORM, 'older form\n')
    await rm(join(dir, RECORD))
    const before = await snapshot(join(dir, BASE))
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(await snapshot(join(dir, BASE))).toEqual(before)
    expect(r.stdout).toContain('⏭ preserved 12 existing file(s)')
    // unchanged files are listed too, exactly as today
    expect(r.stdout).toContain('· app/components/List.vue')
    expect(r.stdout).not.toContain('↻ updated')
  }, 180_000)

  // covers: T1
  it('record replaced with `{ not json` → byte-identical, exactly one unreadable warning', async () => {
    await firstRun()
    await pretendOlderGeneration(FORM, 'older form\n')
    await write(RECORD, '{ not json')
    const before = await snapshot(join(dir, BASE))
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(await snapshot(join(dir, BASE))).toEqual(before)
    expect(out(r).match(/unreadable/g)?.length).toBe(1)
    expect(await read(RECORD)).toBe('{ not json')
  }, 180_000)

  // covers: T1
  it('an unchanged re-run → nothing updated, record bytes identical', async () => {
    await firstRun()
    const recBefore = await read(RECORD)
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(r.stdout).not.toContain('↻ updated')
    expect(await read(RECORD)).toBe(recBefore)
  }, 180_000)

  // covers: T1
  it('a file hand-set to exactly today\'s output → not written, not listed, record bytes identical', async () => {
    await firstRun()
    const original = await read(FORM)
    await pretendOlderGeneration(FORM, 'older form\n')
    await write(FORM, original)
    const recBefore = await read(RECORD)
    const r = await config()
    expect(r.exitCode, out(r)).toBe(0)
    expect(r.stdout).not.toContain('_Form.vue')
    expect(await read(RECORD)).toBe(recBefore)
  }, 180_000)

  // covers: T1
  it('an existing seed.json → byte-identical', async () => {
    await firstRun('seed: true')
    const custom = '[{"title":"mine"}]\n'
    await write(SEED, custom)
    const r = await config('seed: true')
    expect(r.exitCode, out(r)).toBe(0)
    expect(await read(SEED)).toBe(custom)
  }, 180_000)

  // covers: T1
  it('an update followed by a second run → nothing updated, record bytes identical', async () => {
    await firstRun()
    await pretendOlderGeneration(FORM, 'older form\n')
    const first = await config()
    expect(first.stdout).toContain('↻ updated')
    const recAfterUpdate = await read(RECORD)
    const second = await config()
    expect(second.exitCode, out(second)).toBe(0)
    expect(second.stdout).not.toContain('↻ updated')
    expect(await read(RECORD)).toBe(recAfterUpdate)
  }, 180_000)

  // covers: T1
  it('--force → every pretended file rewritten', async () => {
    await firstRun()
    const form = await read(FORM)
    const list = await read(LIST)
    await pretendOlderGeneration(FORM, 'older form\n')
    await pretendOlderGeneration(LIST, 'older list\n')
    const r = await config('', ['--force'])
    expect(r.exitCode, out(r)).toBe(0)
    expect(await read(FORM)).toBe(form)
    expect(await read(LIST)).toBe(list)
  }, 180_000)

  // covers: T1
  it('crouton generate never updates: list GET handler of an `access: own` collection stays byte-identical', async () => {
    await firstRun(`access: { list: 'own' }`)
    await pretendOlderGeneration(LIST_GET, 'older handler\n')
    const r = await runCLI(['generate', 'shop', 'widgets', '--fields-file=schema.json', '--noDb'], dir)
    expect(r.exitCode, out(r)).toBe(0)
    expect(await read(LIST_GET)).toBe('older handler\n')
    expect(r.stdout).toContain('⏭ preserved')
    expect(r.stdout).not.toContain('↻ updated')
  }, 180_000)

  // covers: T1
  it('one updated + one edited → the typecheck line; only updated → no such line', async () => {
    await firstRun()
    await pretendOlderGeneration(FORM, 'older form\n')
    await write(LIST, `${await read(LIST)}!`)
    const both = await config()
    expect(both.exitCode, out(both)).toBe(0)
    expect(both.stdout).toContain('kept files are yours: run the app\'s typecheck after an update')

    await pretendOlderGeneration(FORM, 'older form again\n')
    await rm(join(dir, LIST))
    const onlyUpdated = await config()
    expect(onlyUpdated.exitCode, out(onlyUpdated)).toBe(0)
    expect(onlyUpdated.stdout).toContain('↻ updated app/components/_Form.vue')
    expect(onlyUpdated.stdout).not.toContain('kept files are yours')
  }, 180_000)

  // covers: T1
  it('queries.ts edited and kept, then sortable → the #4439 half-new stop, nothing written', async () => {
    await firstRun()
    await write(QUERIES, `// hand edit\n${await read(QUERIES)}`)
    const before = await snapshot(join(dir, BASE))
    const r = await config('sortable: true')
    expect(r.exitCode, out(r)).not.toBe(0)
    expect(out(r)).toContain('half-new set of files')
    expect(out(r)).toContain('reorderSiblingsShopWidgets')
    expect(await snapshot(join(dir, BASE))).toEqual(before)
  }, 180_000)

  // covers: T1
  it('an edited POST handler imports a name an untouched queries.ts update drops → stop, nothing written', async () => {
    await firstRun()
    await pretendOlderGeneration(QUERIES, `${await read(QUERIES)}\nexport function legacyHelper() {}\n`)
    const post = await read(POST)
    const spec = post.match(/from '(\.[^']*database\/queries)'/)![1]
    await write(POST, `import { legacyHelper } from '${spec}'\n${post}`)
    const before = await snapshot(join(dir, BASE))
    const r = await config()
    expect(r.exitCode, out(r)).not.toBe(0)
    expect(out(r)).toContain('would break a kept file')
    expect(out(r)).toContain('index.post.ts')
    expect(out(r)).toContain('queries.ts')
    expect(out(r)).toContain('legacyHelper')
    expect(await snapshot(join(dir, BASE))).toEqual(before)
  }, 180_000)

  // covers: T1
  it('sortable dropped: untouched queries.ts would lose reorderSiblings the recorded reorder.patch.ts needs → stop', async () => {
    await firstRun('sortable: true')
    expect(existsSync(join(dir, REORDER))).toBe(true)
    const before = await snapshot(join(dir, BASE))
    const r = await config()
    expect(r.exitCode, out(r)).not.toBe(0)
    expect(out(r)).toContain('would break a kept file')
    expect(out(r)).toContain('reorder.patch.ts')
    expect(out(r)).toContain('reorderSiblingsShopWidgets')
    expect(await snapshot(join(dir, BASE))).toEqual(before)
  }, 180_000)

  // covers: T1
  it('meta.required toggled (same field names) with the DB step on → schema.ts updated and the migration outcome reported', async () => {
    // Like closing-summary-cli.test.ts: the app lives inside tests/integration (under /tmp
    // the duplicate-table check cannot resolve the barrel's @fyit/crouton-auth import) and
    // ships server/db/translations-ui.ts, so the migration step really runs and defers.
    await rm(dir, { recursive: true, force: true })
    dir = await mkdtemp(join(__dirname, '.tmp-update-untouched-'))
    await writeFile(join(dir, 'package.json'), PKG)
    await writeFile(join(dir, 'nuxt.config.ts'), NUXT)
    await writeFile(join(dir, 'schema.json'), JSON.stringify(SCHEMA))
    await mkdir(join(dir, 'server', 'db'), { recursive: true })
    await writeFile(join(dir, 'server/db/translations-ui.ts'), 'export {}\n')
    await firstRun()
    await writeFile(join(dir, 'schema.json'), JSON.stringify({ title: { type: 'string', meta: { required: false } } }))
    const r = await config('', [], 'noDb: false')
    const text = out(r)
    expect(r.exitCode, text).toBe(0)
    expect(text).toContain('↻ updated server/database/schema.ts')
    const migrationAt = text.indexOf('Running database migration')
    expect(migrationAt).toBeGreaterThan(-1)
    expect(text.slice(migrationAt)).toMatch(/Database migration generated|Migration deferred/)
  }, 180_000)

  // covers: T1
  it('a schema with an added field and no --force → the #5172 stop, nothing written', async () => {
    await firstRun()
    await writeFile(join(dir, 'schema.json'), JSON.stringify({ ...SCHEMA, phone: { type: 'string' } }))
    const before = await snapshot(join(dir, BASE))
    const r = await config()
    expect(r.exitCode, out(r)).not.toBe(0)
    expect(out(r)).toContain('added: phone')
    expect(await snapshot(join(dir, BASE))).toEqual(before)
  }, 180_000)
})
