import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { scaffoldApp } from '../../lib/scaffold-app.ts'

// #5840 — a scaffolded app's own `test` script must pass when the app has no tests
// yet (generated tests are opt-in via --tests, #2286, and `--site` writes no
// collections), and must still fail on a red test. This RUNS the scaffold's real
// script against the scaffold's real vitest.config.ts.
//
// The fixture lives INSIDE the package (not tmpdir) so the scaffold's
// `vitest/config` import resolves. The outer suite skips any leftover folder via
// the `tests/**/.tmp-*/**` exclude in vitest.config.ts.

const exec = promisify(execFile)
const PKG_ROOT = resolve(__dirname, '../..')
const VITEST = resolve(PKG_ROOT, 'node_modules/.bin/vitest')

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
let scriptArgs: string[]
beforeEach(async () => {
  dir = mkdtempSync(join(__dirname, '.tmp-testscript-'))
  const { files } = await scaffoldApp('demo-site', { site: true, dryRun: true, outDir: '/tmp/crouton-site' })
  const find = (p: string) => files.find(f => f.path === p)?.content ?? ''
  writeFileSync(join(dir, 'vitest.config.ts'), find('vitest.config.ts'))
  const script: string = JSON.parse(find('package.json')).scripts.test
  const [bin, ...args] = script.split(' ')
  expect(bin).toBe('vitest')
  scriptArgs = args
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function writeTest(name: string, body: string) {
  mkdirSync(join(dir, 'tests'), { recursive: true })
  writeFileSync(join(dir, 'tests', name), `import { it, expect } from 'vitest'\n${body}\n`)
}

describe('a scaffolded app runs its own test script (#5840)', () => {
  // covers: T2
  it('with no test files the scaffold script exits 0, plain `vitest run` exits 1', async () => {
    const res = await run(VITEST, scriptArgs, dir)
    expect(res.exitCode, `stderr:\n${res.stderr}\nstdout:\n${res.stdout}`).toBe(0)

    const plain = await run(VITEST, ['run'], dir)
    expect(plain.exitCode).toBe(1)
    expect(plain.stdout + plain.stderr).toContain('No test files found')
  }, 120_000)

  // covers: T3
  it('a failing test still fails the scaffold script', async () => {
    writeTest('red.test.ts', `it('red one', () => expect(1).toBe(2))`)
    const res = await run(VITEST, scriptArgs, dir)
    expect(res.exitCode).toBe(1)
    expect(res.stdout + res.stderr).toContain('red one')
  }, 120_000)

  // covers: T4
  it('a passing test is found and passes', async () => {
    writeTest('green.test.ts', `it('green one', () => expect(1).toBe(1))`)
    const res = await run(VITEST, scriptArgs, dir)
    expect(res.exitCode, `stderr:\n${res.stderr}\nstdout:\n${res.stdout}`).toBe(0)
    expect(res.stdout + res.stderr).toMatch(/1 passed/)
  }, 120_000)
})
