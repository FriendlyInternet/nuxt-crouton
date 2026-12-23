/**
 * #5554 — every command of both bins refuses an option it doesn't know: exit 1, the option
 * named (with the closest real one), and nothing written. Subprocess-driven, like no-flags.test.ts.
 *
 * T2: the rule holds for every command (the list is read from `crouton --help`).
 * T3: the misspellings that did real damage (init writing an app, rollback deleting) are stopped.
 * T5: correct use, --help, --version and the real crouton-seed callers still work.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve, join, relative } from 'node:path'
import { mkdtemp, rm, mkdir, writeFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

const exec = promisify(execFile)
const GENERATE = resolve(__dirname, '../../bin/crouton-generate.js')
const SEED = resolve(__dirname, '../../bin/crouton-seed.mjs')

function run(bin: string, args: string[], cwd: string) {
  return exec('node', [bin, ...args], {
    cwd,
    timeout: 90_000,
    env: { ...process.env, NODE_ENV: 'test', FORCE_COLOR: '0' }
  }).then(
    ({ stdout, stderr }) => ({ out: `${stdout ?? ''}${stderr ?? ''}`, exitCode: 0 }),
    (err: any) => ({
      out: `${err.stdout ?? ''}${err.stderr ?? ''}`,
      exitCode: typeof err.code === 'number' ? err.code : 1
    })
  )
}

async function listing(dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      out.push(relative(dir, p))
      if (e.isDirectory()) await walk(p)
    }
  }
  await walk(dir)
  return out.sort()
}

const GOODS = 'layers/shop/collections/goods/a.ts'

describe('unknown options (#5554)', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'crouton-unknown-opt-'))
    await mkdir(join(dir, 'layers/shop/collections/goods'), { recursive: true })
    await writeFile(join(dir, GOODS), 'export {}\n')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('T2: every command, and crouton-seed, refuses --not-an-option and changes nothing', async () => {
    const help = await run(GENERATE, ['--help'], dir)
    const m = help.out.match(/crouton\s+([a-z-]+(?:\|[a-z-]+)+)/)
    expect(m, help.out).toBeTruthy()
    const commands = m![1]!.split('|')
    expect(commands.length).toBeGreaterThanOrEqual(9)

    const before = await listing(dir)
    const runs: Array<[string, string, string[]]> = commands.map(c => [c, GENERATE, [c, '--not-an-option']])
    runs.push(['crouton-seed', SEED, ['--db', 'x-db', '--not-an-option']])
    for (const [label, bin, args] of runs) {
      const r = await run(bin, args, dir)
      expect(r.exitCode, `${label}: ${r.out}`).toBe(1)
      expect(r.out, label).toContain('--not-an-option')
      expect(await listing(dir), label).toEqual(before)
    }
  }, 300_000)

  it('T3: init --dryrun writes no app and names --dry-run', async () => {
    const r = await run(GENERATE, ['init', 'probe', '--dryrun'], dir)
    expect(r.exitCode, r.out).toBe(1)
    expect(r.out).toContain('--dry-run')
    expect(existsSync(join(dir, 'probe'))).toBe(false)
  }, 120_000)

  it('T3: rollback with a misspelled or misplaced option deletes nothing', async () => {
    const cases = [
      ['rollback', 'shop', 'goods', '--force', '--dryrun'],
      ['rollback', 'shop', 'goods', '--force', '--dry-Run'],
      ['--dry-run', 'rollback', 'shop', 'goods', '--force'],
      ['--version', 'rollback', 'shop', 'goods', '--force'],
      ['rollback', 'shop', 'goods', '--force', '-v']
    ]
    for (const args of cases) {
      const r = await run(GENERATE, args, dir)
      expect(r.exitCode, `${args.join(' ')}: ${r.out}`).toBe(1)
      expect(existsSync(join(dir, GOODS)), args.join(' ')).toBe(true)
    }
  }, 300_000)

  it('T3: init --out with no value writes nothing', async () => {
    const before = await listing(dir)
    const r = await run(GENERATE, ['init', 'probe', '--out', '--dry-run'], dir)
    expect(r.exitCode, r.out).toBe(1)
    expect(await listing(dir)).toEqual(before)
  }, 120_000)

  it('T3: crouton-seed --remot is refused and names --remote', async () => {
    const r = await run(SEED, ['--db', 'x-db', '--remot'], dir)
    expect(r.exitCode, r.out).toBe(1)
    expect(r.out).toContain('--remote')
  }, 120_000)

  it('T3: crouton-seed --dry-Run (a wrong capital) is refused and names --dry-run', async () => {
    const r = await run(SEED, ['--db', 'x', '--dry-Run'], dir)
    expect(r.exitCode, r.out).toBe(1)
    expect(r.out).toContain('did you mean --dry-run?')
  }, 120_000)

  it('T5: correct use, --help and --version still work', async () => {
    const dry = await run(GENERATE, ['init', 'probe', '--dry-run'], dir)
    expect(dry.exitCode, dry.out).toBe(0)
    expect(existsSync(join(dir, 'probe'))).toBe(false)
    for (const [bin, args] of [[GENERATE, ['init', '--help']], [GENERATE, ['--version']], [SEED, ['--help']]] as const) {
      const r = await run(bin, [...args], dir)
      expect(r.exitCode, `${args.join(' ')}: ${r.out}`).toBe(0)
    }
  }, 300_000)

  it('T5: the real crouton-seed callers pass the option check', async () => {
    // deploy-app.yml, and the db:seed scripts of the apps / scaffold-app
    for (const args of [['--db', 'x-db', '--remote', '--team', 'test1', '--dry-run'], ['--db', 'x-db', '--dry-run']]) {
      const r = await run(SEED, args, dir)
      expect(r.out, args.join(' ')).not.toContain('Unknown option')
      // they then stop on the empty folder, which is expected
      expect(r.out, args.join(' ')).toContain('No package.json found')
    }
  }, 120_000)
})
