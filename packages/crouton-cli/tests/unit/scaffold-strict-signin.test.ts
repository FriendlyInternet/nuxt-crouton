// #4797 — a scaffolded site must sign in in a strict (non-hoisted) standalone install.
// NuxtHub writes node_modules/@nuxthub/{blob,db,kv} shims into the APP that import
// `@nuxthub/core`, so the app must declare it (before, only crouton-core did).
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { scaffoldApp } from '../../lib/scaffold-app.ts'

const PACKAGES = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')
const origCwd = process.cwd()
const tmpDirs: string[] = []
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })

describe('strict standalone site can sign in (#4797)', () => {
  afterEach(() => { process.chdir(origCwd) })

  // covers: T1
  it('N1 — init --site declares @nuxthub/core with crouton-core\'s range', async () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-strict-signin-')))
    tmpDirs.push(tmp)
    process.chdir(tmp)
    const { files } = await scaffoldApp('my-site', { site: true, dryRun: true })
    const pkg = JSON.parse(files.find(f => f.path === 'package.json')!.content)
    const coreRange = JSON.parse(readFileSync(join(PACKAGES, 'crouton-core/package.json'), 'utf8')).dependencies['@nuxthub/core']
    expect(coreRange).toBeTruthy()
    expect(pkg.dependencies['@nuxthub/core']).toBe(coreRange)
  })
})
