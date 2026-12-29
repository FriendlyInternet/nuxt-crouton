/**
 * Behaviour contract for #1260 — regeneration must not silently destroy edits.
 *
 * crouton's promise is "you own the generated code and can edit it." The generated
 * files even print "Safe to modify - regeneration requires --force flag." Today that
 * promise is false: the writeScaffold() write loop overwrites every file unconditionally.
 *
 * These tests pin the INTENDED behaviour (currently failing):
 *   - regenerate WITHOUT --force preserves a hand-edited file
 *   - regenerate WITHOUT --force still (re)writes files that are absent
 *   - regenerate WITH --force overwrites the hand-edited file
 *   - the run reports which existing files it preserved (not silent)
 *
 * Subprocess-driven, mirroring tests/integration/commands.test.ts.
 */

import { execFile, execFileSync } from 'node:child_process'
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

// The dep check reads package.json `dependencies` (not node_modules) — declaring the
// crouton deps here lets `generate` run WITHOUT --force, so --force is free to mean
// exactly one thing in these tests: "overwrite existing files".
const PKG_JSON = JSON.stringify({
  name: 'regen-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})

// The detector also requires the base layer to be EXTENDED in nuxt.config.ts, not just
// present in package.json — otherwise it reports a critical "installed but not extended".
const NUXT_CONFIG = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`

const POST_HANDLER =
  'layers/shop/collections/widgets/server/api/teams/[id]/shop-widgets/index.post.ts'
const MARKER = '// >>> HAND EDITED — MUST SURVIVE REGEN <<<'

let dir: string

// `--noDb` skips the slow migration/nuxt-prepare step, which would otherwise time out in a
// bare temp dir. `--no-db` works too since #5539; the camelCase form is kept as the deprecated alias.
async function generate(extraArgs: string[] = []) {
  return runCLI(
    ['generate', 'shop', 'widgets', '--fields-file=widget-schema.json', '--noDb', ...extraArgs],
    dir
  )
}

async function editHandler() {
  const p = join(dir, POST_HANDLER)
  const src = await readFile(p, 'utf8')
  await writeFile(p, `${MARKER}\n${src}`, 'utf8')
}

async function handlerHasEdit() {
  return (await readFile(join(dir, POST_HANDLER), 'utf8')).includes(MARKER)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-regen-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG_JSON, 'utf8')
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT_CONFIG, 'utf8')
  await writeFile(join(dir, 'widget-schema.json'), SCHEMA, 'utf8')
  // Baseline generation runs WITHOUT --force (deps satisfied above).
  const first = await generate()
  expect(first.exitCode, `baseline generate failed:\n${first.stdout}\n${first.stderr}`).toBe(0)
  expect(existsSync(join(dir, POST_HANDLER)), `baseline generate did not write files:\n${first.stdout}\n${first.stderr}`).toBe(true)
})

afterEach(async () => {
  if (dir && existsSync(dir)) await rm(dir, { recursive: true, force: true })
})

describe('regeneration preserves hand-edits (#1260)', () => {
  it('regenerate WITHOUT --force keeps a hand-edited file untouched', async () => {
    await editHandler()
    await generate()
    expect(await handlerHasEdit()).toBe(true) // currently FAILS: file is clobbered
  })

  it('regenerate WITHOUT --force reports the files it preserved (not silent)', async () => {
    await editHandler()
    const res = await generate()
    expect(res.stdout + res.stderr).toMatch(/preserv|skip|already exists|--force to overwrite/i)
  })

  it('regenerate WITHOUT --force still (re)writes a file that is absent', async () => {
    await editHandler()
    await rm(join(dir, POST_HANDLER)) // simulate a file that needs to exist but doesn't
    await generate()
    expect(existsSync(join(dir, POST_HANDLER))).toBe(true) // absent file re-created
  })

  it('regenerate WITH --force overwrites the hand-edited file', async () => {
    await editHandler()
    await generate(['--force'])
    expect(await handlerHasEdit()).toBe(false) // --force opts back into overwrite
  })
})

// ── #5172: a schema change the kept files don't have must not report success ──
const BASE = 'layers/shop/collections/widgets'
const WATCHED = ['app/components/_Form.vue', 'server/database/schema.ts', 'types.ts']
const SCHEMA_PLUS_PHONE = JSON.stringify({
  ...JSON.parse(SCHEMA),
  phone: { type: 'string' }
})

async function historyCount(): Promise<number> {
  const p = join(dir, '.crouton-generation-history.json')
  return existsSync(p) ? JSON.parse(await readFile(p, 'utf8')).length : 0
}
const snapshot = () => Promise.all(WATCHED.map(f => readFile(join(dir, BASE, f), 'utf8')))

describe('field drift stops a regeneration without --force (#5172)', () => {
  it('(a) added field, no --force → non-zero exit naming the collection, nothing written, no history entry', async () => {
    const before = await snapshot()
    const historyBefore = await historyCount()
    await writeFile(join(dir, 'widget-schema.json'), SCHEMA_PLUS_PHONE, 'utf8')
    const res = await generate()
    const out = res.stdout + res.stderr
    expect(res.exitCode, out).not.toBe(0)
    expect(out).toContain('shop/widgets')
    expect(out).toContain('added: phone')
    expect(out).toContain('--force')
    expect(out).not.toMatch(/Successfully generated/)
    expect(await snapshot()).toEqual(before)
    expect(await historyCount()).toBe(historyBefore)
  })

  it('(b) hand edit, unchanged schema, no --force → exit 0, edit kept, preserved, no history entry', async () => {
    await editHandler()
    const historyBefore = await historyCount()
    const res = await generate()
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(await handlerHasEdit()).toBe(true)
    expect(res.stdout).toContain('⏭ preserved')
    expect(await historyCount()).toBe(historyBefore)
  })

  it('(c) added field with --force → field in schema.ts, changed files listed as ↻ rewrote', async () => {
    await writeFile(join(dir, 'widget-schema.json'), SCHEMA_PLUS_PHONE, 'utf8')
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(await readFile(join(dir, BASE, 'server/database/schema.ts'), 'utf8')).toContain('phone')
    expect(res.stdout).toContain('↻ rewrote server/database/schema.ts')
    expect(res.stdout).toContain('↻ rewrote types.ts')
  })

  it('(g) --force over an uncommitted hand edit → warns naming _Form.vue', async () => {
    const git = (...args: string[]) => execFileSync(
      'git',
      ['-c', 'user.email=test@example.com', '-c', 'user.name=test', ...args],
      { cwd: dir, stdio: 'pipe' }
    )
    git('init', '-q')
    git('add', '-A')
    git('commit', '-q', '-m', 'baseline')
    const form = join(dir, BASE, 'app/components/_Form.vue')
    await writeFile(form, `<!-- hand edit -->\n${await readFile(form, 'utf8')}`, 'utf8')
    await writeFile(join(dir, 'widget-schema.json'), SCHEMA_PLUS_PHONE, 'utf8')
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(res.stdout).toMatch(/⚠ had uncommitted edits, now overwritten: .*app\/components\/_Form\.vue/)
    expect(res.stdout).not.toMatch(/had uncommitted edits, now overwritten: .*types\.ts/)
  })
})

// ── #6017: seed.json is example content — kept even under --force ──
const SEED = `${BASE}/seed.json`
const HAND_SEED = `${JSON.stringify({
  table: 'shop_widgets',
  key: null,
  rows: [{ title: 'Nature', price: 3, translations: { fr: { title: 'Nature (fr)' } } }]
}, null, 2)}\n`

async function writeSeed(content: string) {
  await writeFile(join(dir, SEED), content, 'utf8')
}

describe('seed.json is example content (#6017)', () => {
  it('an existing seed.json is kept byte-for-byte under --force, with a kept line and no Generating line', async () => {
    await writeSeed(HAND_SEED)
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(await readFile(join(dir, SEED), 'utf8')).toBe(HAND_SEED)
    expect(res.stdout).toContain('kept example content:')
    expect(res.stdout).toContain('layers/shop/collections/widgets/seed.json')
    expect(res.stdout).not.toMatch(/Generating seed\.json/)
    expect(res.stdout).not.toMatch(/↻ rewrote seed\.json/)
    expect(res.stdout).not.toMatch(/⚠ seed\.json/)
  })

  it('a deleted seed.json comes back with sample rows under --force', async () => {
    await rm(join(dir, SEED))
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const fixture = JSON.parse(await readFile(join(dir, SEED), 'utf8'))
    expect(fixture.rows.length).toBeGreaterThan(0)
    expect(res.stdout).toMatch(/Generating seed\.json/)
  })

  it('without --force an existing seed.json is unchanged', async () => {
    await writeSeed(HAND_SEED)
    const res = await generate()
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(await readFile(join(dir, SEED), 'utf8')).toBe(HAND_SEED)
  })

  it('a --hierarchy collection with no seed.json still gets none', async () => {
    const res = await runCLI(
      ['generate', 'shop', 'folders', '--fields-file=widget-schema.json', '--noDb', '--hierarchy'],
      dir
    )
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(existsSync(join(dir, 'layers/shop/collections/folders/seed.json'))).toBe(false)
  })

  it('a kept seed.json with an unknown row key warns naming the collection and the key, exit 0', async () => {
    await writeSeed(JSON.stringify({ table: 'shop_widgets', key: null, rows: [{ title: 'a', oldField: 1 }] }))
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(res.stdout).toMatch(/⚠ .*shop\/widgets.*"oldField"/)
  })

  it('a kept seed.json with no value for a required field warns naming it, exit 0', async () => {
    await writeSeed(JSON.stringify({ table: 'shop_widgets', key: null, rows: [{ price: 1 }] }))
    const res = await generate(['--force'])
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(res.stdout).toMatch(/⚠ .*shop\/widgets.*required field "title"/)
  })
})
