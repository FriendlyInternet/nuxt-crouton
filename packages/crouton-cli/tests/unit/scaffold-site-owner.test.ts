import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scaffoldApp } from '../../lib/scaffold-app.ts'
import { initApp, printSummary } from '../../lib/init-app.ts'
// The clean room's own parser of init's printed steps (plain .mjs, no types)
import { printedSteps } from '../../../../scripts/clean-room.mjs'

// #5192 — `crouton init --site` makes an invite-only site whose named owner
// (CROUTON_OWNER_EMAIL) is the only one who can make the first account.
const find = (files: Array<{ path: string, content: string }>, p: string) => files.find(f => f.path === p)?.content ?? ''

const tmpDirs: string[] = []
const callerCwd = process.cwd()
const savedCi = process.env.CI

afterEach(() => {
  process.chdir(callerCwd)
  if (savedCi === undefined) delete process.env.CI
  else process.env.CI = savedCi
  vi.restoreAllMocks()
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function captureSummary(...args: Parameters<typeof printSummary>): string {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  printSummary(...args)
  const out = log.mock.calls.map(c => c.map(String).join(' ')).join('\n')
  log.mockRestore()
  return out
}

describe('crouton init --site owner e-mail (#5192)', () => {
  // covers: T2
  it('C1: --site is invite-only and writes the owner e-mail to .env and a placeholder to .env.example', async () => {
    const { files } = await scaffoldApp('my-site', { site: true, dryRun: true, ownerEmail: 'o@x.test', outDir: '/tmp/crouton-site-owner' })
    expect(find(files, 'nuxt.config.ts')).toContain('signup: \'invite\'')
    expect(find(files, '.env')).toContain('CROUTON_OWNER_EMAIL=o@x.test')
    expect(find(files, '.env.example')).toContain('# CROUTON_OWNER_EMAIL=')
  })

  // covers: T2
  it('C2: a plain scaffold has no signup setting and no CROUTON_OWNER_EMAIL anywhere', async () => {
    const { files } = await scaffoldApp('my-app', { dryRun: true, outDir: '/tmp/crouton-plain-owner' })
    expect(files.filter(f => /\bsignup:/.test(f.content)).map(f => f.path)).toEqual([])
    expect(files.filter(f => f.content.includes('CROUTON_OWNER_EMAIL')).map(f => f.path)).toEqual([])
  })

  // covers: T2
  it('C3: --site with no --owner-email and no terminal stops before writing any file', async () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-site-owner-')))
    tmpDirs.push(tmp)
    process.chdir(tmp)
    process.env.CI = '1'
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await expect(initApp('my-site', { site: true })).rejects.toThrow(/--owner-email/)
    expect(readdirSync(tmp)).toEqual([])
  })

  // covers: T2
  it('C4: the summary prints the owner sign-up link and secret note after Deploy:, without changing the steps', () => {
    const withOwner = captureSummary('my-site', 'my-site', true, false, true, 'a+b@x.test')
    const afterDeploy = withOwner.slice(withOwner.indexOf('Deploy:'))
    expect(afterDeploy).toContain('CROUTON_OWNER_EMAIL')
    expect(afterDeploy).toContain('http://localhost:3000/auth/register?email=a%2Bb%40x.test')

    const noOwner = captureSummary('my-site', 'my-site', true, false, true)
    expect(noOwner).not.toContain('Sign up:')
    expect(noOwner).toContain('CROUTON_OWNER_EMAIL')

    const plain = captureSummary('my-site', 'my-site', true, false, false)
    expect(plain).not.toContain('CROUTON_OWNER_EMAIL')
    expect(printedSteps(withOwner)).toEqual(printedSteps(plain))
  })
})
