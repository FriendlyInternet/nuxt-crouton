// #4797 — a scaffolded site must sign in in a strict (non-hoisted) standalone install.
// NuxtHub writes node_modules/@nuxthub/{blob,db,kv} shims into the APP that import
// `@nuxthub/core`, so the app must declare it (before, only crouton-core did).
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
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

  // covers: T1
  it('N2 — no package server file declares `db`; the three db users import it from hub:db', () => {
    const SKIP = new Set(['node_modules', 'dist', '.nuxt'])
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      if (SKIP.has(e.name)) return []
      const p = join(dir, e.name)
      if (e.isDirectory()) return walk(p)
      return e.name.endsWith('.ts') ? [p] : []
    })
    const serverFiles = readdirSync(PACKAGES, { withFileTypes: true })
      .filter(e => e.isDirectory() && !SKIP.has(e.name))
      .flatMap((e) => {
        const server = join(PACKAGES, e.name, 'server')
        try { return walk(server) } catch { return [] }
      })
    expect(serverFiles.length).toBeGreaterThan(0)
    const offenders = serverFiles.filter(f => /^\s*declare\s+const\s+db\b/m.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
    for (const rel of [
      'crouton-auth/server/utils/useServerAuth.ts',
      'crouton-auth/server/utils/database.ts',
      'crouton-admin/server/utils/db.ts'
    ]) {
      expect(readFileSync(join(PACKAGES, rel), 'utf8'), rel).toMatch(/^import \{ db \} from 'hub:db'$/m)
    }
  })
})
