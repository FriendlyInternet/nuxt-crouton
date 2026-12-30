/**
 * #6035 — the generator records what it wrote, end to end through the real CLI.
 *
 * `crouton generate` writes `.crouton-generated.json` in the app root: one entry per
 * written collection file (sha256 of the content, cli version, commit/dirty from a
 * crouton checkout), never seed.json, unchanged on a re-run, saved before the DB step.
 *
 * Subprocess-driven, mirroring regenerate-preserve.test.ts.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { linkCore } from '../helpers/link-core.ts'

const exec = promisify(execFile)
const CLI_PATH = resolve(__dirname, '../../bin/crouton-generate.js')

function runCLI(args: string[], cwd: string) {
  return exec('node', [CLI_PATH, ...args], {
    cwd,
    timeout: 60_000,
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
  title: { type: 'string', meta: { required: true, maxLength: 200 } },
  price: { type: 'decimal', meta: { precision: 10, scale: 2 } }
})
const SCHEMA_PLUS_PHONE = JSON.stringify({ ...JSON.parse(SCHEMA), phone: { type: 'string' } })
const PKG_JSON = JSON.stringify({
  name: 'record-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT_CONFIG = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`

const BASE = 'layers/shop/collections/widgets'
const RECORD = '.crouton-generated.json'
const POST_HANDLER = `${BASE}/server/api/teams/[id]/shop-widgets/index.post.ts`

let dir: string

function generate(extraArgs: string[] = [], { noDb = true } = {}) {
  return runCLI(
    ['generate', 'shop', 'widgets', '--fields-file=widget-schema.json', ...(noDb ? ['--noDb'] : []), ...extraArgs],
    dir
  )
}
const readRecordRaw = () => readFile(join(dir, RECORD), 'utf8')
const readRecord = async () => JSON.parse(await readRecordRaw())
const hashOf = async (rel: string) => createHash('sha256').update(await readFile(join(dir, rel), 'utf8'), 'utf8').digest('hex')
/** Files the CLI printed as written (`✓ <rel>` / `↻ rewrote <rel>`), relative to the collection dir. */
function writtenFiles(stdout: string): string[] {
  return [...stdout.matchAll(/^ {2}(?:✓|↻ rewrote) (\S.*)$/gm)].map(m => m[1].trim()).filter(p => !p.startsWith('Successfully'))
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-record-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG_JSON, 'utf8')
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT_CONFIG, 'utf8')
  await writeFile(join(dir, 'widget-schema.json'), SCHEMA, 'utf8')
})

afterEach(async () => {
  if (dir && existsSync(dir)) await rm(dir, { recursive: true, force: true })
})

describe('the generator records what it wrote (#6035)', () => {
  it('(a) lists exactly the written files minus seed.json, each sha256 equal to the file on disk', async () => {
    const res = await generate()
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const written = writtenFiles(res.stdout)
    expect(written).toContain('seed.json')
    const expected = written.filter(p => p !== 'seed.json').map(p => `${BASE}/${p}`).sort()
    const record = await readRecord()
    expect(record.version).toBe(1)
    const keys = Object.keys(record.files)
    expect(keys).toEqual(expected)
    expect(keys).toEqual([...keys].sort())
    expect(keys.some(k => k.endsWith('seed.json'))).toBe(false)
    expect(keys.every(k => !k.includes('\\'))).toBe(true)
    for (const k of keys) {
      expect(record.files[k].sha256, k).toBe(await hashOf(k))
      expect(typeof record.files[k].cli).toBe('string')
      expect(record.files[k].commit).toMatch(/^[0-9a-f]{40}$/) // generator runs from this checkout
      expect(typeof record.files[k].dirty).toBe('boolean')
    }
    expect(res.stdout).toContain(`recorded ${expected.length} file(s) in ${RECORD}`)
  })

  it('(b) a second --force run leaves the record byte-identical', async () => {
    expect((await generate()).exitCode).toBe(0)
    const before = await readRecordRaw()
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(await readRecordRaw()).toBe(before)
    expect(res.stdout).toContain('recorded 0 file(s), record unchanged')
  })

  it('(c) add a field + --force → only the changed files get new entries', async () => {
    expect((await generate()).exitCode).toBe(0)
    const before = await readRecord()
    // Mark every old entry so an untouched entry is provably the same object.
    const marked = { ...before, files: Object.fromEntries(Object.entries(before.files).map(([k, v]: [string, any]) => [k, { ...v, cli: 'old' }])) }
    await writeFile(join(dir, RECORD), JSON.stringify(marked), 'utf8')
    await writeFile(join(dir, 'widget-schema.json'), SCHEMA_PLUS_PHONE, 'utf8')
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const after = await readRecord()
    let changed = 0
    for (const k of Object.keys(after.files)) {
      expect(after.files[k].sha256, k).toBe(await hashOf(k))
      if (after.files[k].sha256 === before.files[k]?.sha256) {
        expect(after.files[k].cli, `${k} unchanged content keeps its entry`).toBe('old')
      } else {
        expect(after.files[k].cli, `${k} changed content gets a new entry`).not.toBe('old')
        changed++
      }
    }
    expect(changed).toBeGreaterThan(0)
    expect(after.files[`${BASE}/server/database/schema.ts`].cli).not.toBe('old')
    expect(res.stdout).toContain(`recorded ${changed} file(s)`)
  })

  it('(d) a kept file (exists, no --force) gets no new entry', async () => {
    expect((await generate()).exitCode).toBe(0)
    const marked = await readRecord()
    for (const v of Object.values(marked.files) as any[]) v.cli = 'old'
    // Hand-edit one file (kept) and delete another (re-written with the same content).
    const form = join(dir, BASE, 'app/components/_Form.vue')
    await writeFile(form, `<!-- hand edit -->\n${await readFile(form, 'utf8')}`, 'utf8')
    marked.files[`${BASE}/app/components/List.vue`].sha256 = 'stale'
    await writeFile(join(dir, RECORD), JSON.stringify(marked), 'utf8')
    await rm(join(dir, POST_HANDLER))
    const res = await generate()
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const after = await readRecord()
    // The kept files keep their entries — including List.vue whose recorded hash is stale.
    expect(after.files[`${BASE}/app/components/_Form.vue`]).toEqual(marked.files[`${BASE}/app/components/_Form.vue`])
    expect(after.files[`${BASE}/app/components/List.vue`].sha256).toBe('stale')
    // The re-written file had the same content → its entry is unchanged too.
    expect(after.files[POST_HANDLER]).toEqual(marked.files[POST_HANDLER])
  })

  it('(e) an invalid-JSON record → a warning, exit 0, a valid record', async () => {
    await writeFile(join(dir, RECORD), '{ not json', 'utf8')
    const res = await generate()
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(res.stdout + res.stderr).toMatch(/⚠ \.crouton-generated\.json unreadable/)
    const record = await readRecord()
    expect(Object.keys(record.files).length).toBeGreaterThan(0)
  })

  it('(f) the DB step throws after the files were written → the record is already on disk', async () => {
    // A conflicting export of the same name in the schema barrel makes runDatabaseSetup throw.
    await mkdir(join(dir, 'server/db'), { recursive: true })
    await writeFile(join(dir, 'server/db/schema.ts'), `export { shopWidgets } from './somewhere-else'\n`, 'utf8')
    const res = await generate([], { noDb: false })
    expect(res.exitCode, res.stdout + res.stderr).not.toBe(0)
    expect(res.stdout + res.stderr).toMatch(/Failed to update schema index/)
    const record = await readRecord()
    expect(record.files[POST_HANDLER].sha256).toBe(await hashOf(POST_HANDLER))
  })

  it('(g) the run log .crouton-generation-history.json still gets its entry', async () => {
    expect((await generate()).exitCode).toBe(0)
    const history = JSON.parse(await readFile(join(dir, '.crouton-generation-history.json'), 'utf8'))
    expect(history.length).toBe(1)
    expect(history[0].collection).toBe('widgets')
  })

  it('a recorded file this run no longer generates keeps its entry', async () => {
    expect((await generate()).exitCode).toBe(0)
    const record = await readRecord()
    record.files[`${BASE}/server/api/gone.patch.ts`] = { sha256: 'x', cli: 'old' }
    await writeFile(join(dir, RECORD), JSON.stringify(record), 'utf8')
    expect((await generate(['--force'])).exitCode).toBe(0)
    expect((await readRecord()).files[`${BASE}/server/api/gone.patch.ts`]).toEqual({ sha256: 'x', cli: 'old' })
  })
})
