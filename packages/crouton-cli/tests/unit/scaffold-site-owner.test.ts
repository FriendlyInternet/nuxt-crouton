import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scaffoldApp } from '../../lib/scaffold-app.ts'
import { initApp, printSummary } from '../../lib/init-app.ts'
// The clean room's own parser of init's printed steps (plain .mjs, no types)
import { printedSteps } from '../../../../scripts/clean-room.mjs'
// The deploy's own sender check (plain .mjs, no types)
import { senderVerdict } from '../../../../scripts/email-probe.mjs'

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

// #6100 — `--email-from` gives a site e-mail, and only together with it the owner
// address lands in the staging settings (so the owner must confirm by mail).
const OWNER = 'owner@x.test'
const SENDER = 'noreply@mail.x.test'

/** wrangler.jsonc is JSONC: drop the whole-line `//` comments, then parse. */
function parseJsonc(src: string): any {
  return JSON.parse(src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'))
}

describe('crouton init --site --email-from (#6100)', () => {
  // covers: T1
  it('S1: the owner goes to env.staging.vars only, and the summary prints the staging sign-up link', async () => {
    const poc = await scaffoldApp('try-site', { site: true, cf: true, dryRun: true, domain: 'pmcp.dev', ownerEmail: OWNER, emailFrom: SENDER, outDir: 'pocs/try-site' })
    const wrangler = parseJsonc(find(poc.files, 'wrangler.jsonc'))
    expect(wrangler.env.staging.vars).toEqual({ CROUTON_OWNER_EMAIL: OWNER })
    expect(wrangler.vars).toBeUndefined()
    expect(poc.ownerInStaging).toBe(true)
    expect(poc.stagingUrl).toBe('https://try-site.pmcp.dev')

    const app = await scaffoldApp('try-site', { site: true, cf: true, dryRun: true, domain: 'pmcp.dev', ownerEmail: OWNER, emailFrom: SENDER, outDir: 'apps/try-site' })
    expect(app.stagingUrl).toBe('https://try-site-staging.pmcp.dev')

    const query = '/auth/register?email=owner%40x.test'
    const pocOut = captureSummary('try-site', 'pocs/try-site', true, false, true, OWNER, false, { inStaging: poc.ownerInStaging, stagingUrl: poc.stagingUrl })
    expect(pocOut).toContain(`https://try-site.pmcp.dev${query}`)
    expect(pocOut).toContain('ends up in the repository')
    expect(pocOut).toContain('Owner (production): set CROUTON_OWNER_EMAIL')
    const appOut = captureSummary('try-site', 'apps/try-site', true, false, true, OWNER, false, { inStaging: app.ownerInStaging, stagingUrl: app.stagingUrl })
    expect(appOut).toContain(`https://try-site-staging.pmcp.dev${query}`)
    const noDomain = captureSummary('try-site', 'apps/try-site', true, false, true, OWNER, false, { inStaging: true, stagingUrl: '' })
    expect(noDomain).toContain(`on the staging address at ${query}`)
    expect(noDomain).not.toContain('https://')
    // The staging lines sit below Deploy:, so the clean room's step list is unchanged.
    expect(printedSteps(pocOut)).toEqual(printedSteps(captureSummary('try-site', 'pocs/try-site', true, false, false)))
  })

  // covers: T2
  it('S2: --email-from adds crouton-email everywhere and one runtimeConfig with the sender', async () => {
    const { files } = await scaffoldApp('try-site', { site: true, cf: true, dryRun: true, domain: 'pmcp.dev', ownerEmail: OWNER, emailFrom: SENDER, outDir: 'pocs/try-site' })
    const nuxtConfig = find(files, 'nuxt.config.ts')
    const extendsBlock = /extends: \[([^\]]*)\]/.exec(nuxtConfig)?.[1] ?? ''
    expect(extendsBlock).toContain('\'@fyit/crouton-email\'')
    expect(JSON.parse(find(files, 'package.json')).dependencies).toHaveProperty('@fyit/crouton-email')
    expect(JSON.parse(find(files, 'deploy.config.json')).layerPackages.split(' ')).toContain('@fyit/crouton-email')
    expect(nuxtConfig.match(/runtimeConfig:/g)).toHaveLength(1)
    expect(nuxtConfig).toContain(`from: '${SENDER}'`)
    expect(nuxtConfig).toContain('fromName: \'try-site\'')
    expect(nuxtConfig).not.toContain('as any')
    expect(nuxtConfig).not.toContain('brand')
    expect(senderVerdict({ app: 'try-site', nuxtConfigSource: nuxtConfig })).toEqual({ ok: true })
  })

  // covers: T3
  it('S3: --site --owner-email without --email-from keeps the owner only in .env, with no e-mail', async () => {
    const res = await scaffoldApp('try-site', { site: true, cf: true, dryRun: true, domain: 'pmcp.dev', ownerEmail: OWNER, outDir: 'pocs/try-site' })
    expect(res.files.filter(f => f.content.includes('crouton-email')).map(f => f.path)).toEqual([])
    expect(find(res.files, 'nuxt.config.ts')).not.toMatch(/\bemail: \{/)
    expect(find(res.files, 'wrangler.jsonc')).not.toContain('"vars"')
    expect(res.files.filter(f => f.content.includes(OWNER)).map(f => f.path)).toEqual(['.env'])
    expect(res.ownerInStaging).toBe(false)
  })

  // covers: T3
  it('S3: --email-from without --site, or a malformed one, stops before writing any file', async () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-site-email-')))
    tmpDirs.push(tmp)
    process.chdir(tmp)
    process.env.CI = '1'
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await expect(initApp('try-site', { emailFrom: SENDER })).rejects.toThrow(/--email-from/)
    expect(readdirSync(tmp)).toEqual([])
    await expect(initApp('try-site', { site: true, ownerEmail: OWNER, emailFrom: 'not-an-address' })).rejects.toThrow(/--email-from/)
    expect(readdirSync(tmp)).toEqual([])
  })
})
