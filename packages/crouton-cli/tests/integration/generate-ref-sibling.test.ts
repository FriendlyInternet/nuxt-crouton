/**
 * #4447 — end to end through the real CLI: `crouton generate` resolves a `refTarget` against
 * the collections the app has already generated under layers/.
 *
 * Runs in a temp dir outside the repo, where no package manifests are discovered, so the
 * package-owned list is empty and the disk is the only source of known collections.
 * Subprocess-driven, mirroring tests/integration/regenerate-preserve.test.ts.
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

const PKG_JSON = JSON.stringify({
  name: 'ref-sibling-fixture',
  private: true,
  dependencies: { '@fyit/crouton-core': '*', '@fyit/crouton-i18n': '*' }
})
const NUXT_CONFIG = `export default defineNuxtConfig({ extends: ['@fyit/crouton-core'] })\n`

const PLAIN = { title: { type: 'string', meta: { required: true } } }

let dir: string

async function generate(layer: string, collection: string, fields: Record<string, unknown>) {
  const file = `${layer}-${collection}-schema.json`
  await writeFile(join(dir, file), JSON.stringify(fields), 'utf8')
  return runCLI(['generate', layer, collection, `--fields-file=${file}`, '--noDb'], dir)
}

function queriesPath(layer: string, plural: string) {
  return join(dir, 'layers', layer, 'collections', plural, 'server', 'database', 'queries.ts')
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crouton-ref-sibling-'))
  linkCore(dir)
  await writeFile(join(dir, 'package.json'), PKG_JSON, 'utf8')
  await writeFile(join(dir, 'nuxt.config.ts'), NUXT_CONFIG, 'utf8')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('crouton generate — refTarget to an app-generated sibling (#4447)', () => {
  it('case 1: same-layer and cross-layer siblings resolve with the right import', async () => {
    expect((await generate('course', 'series', PLAIN)).exitCode).toBe(0)

    const same = await generate('course', 'lessons', { ...PLAIN, seriesId: { type: 'string', refTarget: 'series' } })
    expect(same.exitCode, same.stderr + same.stdout).toBe(0)
    expect(await readFile(queriesPath('course', 'lessons'), 'utf8'))
      .toContain(`'../../../series/server/database/schema'`)

    const cross = await generate('academy', 'lessons', { ...PLAIN, seriesId: { type: 'string', refTarget: 'series' } })
    expect(cross.exitCode, cross.stderr + cross.stdout).toBe(0)
    expect(await readFile(queriesPath('academy', 'lessons'), 'utf8'))
      .toContain(`'../../../../../course/collections/series/server/database/schema'`)
  }, 180_000)

  it('case 2: the singular of a generated folder is refused; the folder name is accepted', async () => {
    expect((await generate('shop', 'locations', PLAIN)).exitCode).toBe(0)

    const bad = await generate('shop', 'stores', { ...PLAIN, locationId: { type: 'string', refTarget: 'location' } })
    expect(bad.exitCode).not.toBe(0)
    expect(bad.stderr + bad.stdout).toContain('references a collection that does not exist')
    expect(existsSync(join(dir, 'layers', 'shop', 'collections', 'stores'))).toBe(false)

    const good = await generate('shop', 'stores', { ...PLAIN, locationId: { type: 'string', refTarget: 'locations' } })
    expect(good.exitCode, good.stderr + good.stdout).toBe(0)
  }, 180_000)

  it('case 6: a typo of a generated folder is refused and nothing is written', async () => {
    expect((await generate('course', 'series', PLAIN)).exitCode).toBe(0)

    const bad = await generate('course', 'quizzes', { ...PLAIN, seriesId: { type: 'string', refTarget: 'seriez' } })
    expect(bad.exitCode).not.toBe(0)
    expect(bad.stderr + bad.stdout).toContain('references a collection that does not exist')
    expect(existsSync(join(dir, 'layers', 'course', 'collections', 'quizzes'))).toBe(false)
  }, 120_000)

  it('case 7: with no layers/ at all, the check stays silent', async () => {
    const res = await generate('course', 'lessons', { ...PLAIN, seriesId: { type: 'string', refTarget: 'anything' } })
    expect(res.exitCode, res.stderr + res.stdout).toBe(0)
  }, 120_000)
})
