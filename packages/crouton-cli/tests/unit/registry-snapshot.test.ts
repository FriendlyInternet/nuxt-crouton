// #4709 — the shipped registry snapshot (lib/registry-snapshot.json) is the
// package list outside the repo. T7 keeps it in step with the manifests;
// T8 shows that inside the repo the live list is used, not the snapshot.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const cliDir = resolve(here, '..', '..')
const repoRoot = resolve(cliDir, '..', '..')
const snapshotPath = join(cliDir, 'lib', 'registry-snapshot.json')

const origCwd = process.cwd()
const tmpDirs: string[] = []
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })
afterEach(() => {
  process.chdir(origCwd)
  vi.doUnmock('../../lib/registry-snapshot.ts')
})

async function loadWithMockedSnapshot() {
  vi.resetModules()
  const loader = await import('../../lib/utils/manifest-loader.ts')
  loader.clearManifestCache()
  const real = JSON.parse(readFileSync(snapshotPath, 'utf8'))
  vi.doMock('../../lib/registry-snapshot.ts', () => ({
    readRegistrySnapshot: () => ({ ...real, zzzOnlySnapshot: { alias: 'zzzOnlySnapshot' } })
  }))
  const { loadModules } = await import('../../lib/module-registry.ts')
  return loadModules()
}

describe('registry snapshot (#4709)', () => {
  it('T7 — the committed snapshot equals the live registry (run `pnpm --filter @fyit/crouton-cli snapshot`)', async () => {
    expect(existsSync(snapshotPath)).toBe(true)
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
    const { clearManifestCache, discoverManifests, getModuleRegistryMap } = await import('../../lib/utils/manifest-loader.ts')
    clearManifestCache()
    const live = JSON.parse(JSON.stringify(getModuleRegistryMap(await discoverManifests(repoRoot))))
    expect(snapshot).toEqual(live)
    const manifestCount = readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name.startsWith('crouton-') && existsSync(join(repoRoot, 'packages', d.name, 'crouton.manifest.ts')))
      .length
    expect(Object.keys(snapshot).length).toBe(manifestCount)
  })

  it('T8 — inside the monorepo the snapshot is not used', async () => {
    process.chdir(cliDir)
    const modules = await loadWithMockedSnapshot()
    expect(modules.zzzOnlySnapshot).toBeUndefined()
    expect(modules.pages).toBeDefined()
  })

  it('T8 control — outside the monorepo the mocked snapshot key appears', async () => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-snapshot-control-')))
    tmpDirs.push(tmp)
    process.chdir(tmp)
    const modules = await loadWithMockedSnapshot()
    expect(modules.zzzOnlySnapshot).toBeDefined()
  })
})
