// #5624 — a new app made by `crouton init` outside the repo installs on pnpm 10, 11 and 12:
// it names TypeScript 5 (pnpm 12 would pick 7.x for the open peer) and writes a
// pnpm-workspace.yaml with strictDepBuilds: false (pnpm 11+ stops on skipped install scripts).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import consola from 'consola'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { readCatalogVersions } from '../../lib/catalog-versions.ts'
import { scaffoldApp } from '../../lib/scaffold-app.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..', '..', '..')

const tmpDirs: string[] = []
function emptyTmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'crouton-pnpm-compat-'))
  tmpDirs.push(d)
  return d
}
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })
afterEach(() => { vi.restoreAllMocks() })

const find = (files: Array<{ path: string, content: string }>, p: string) => files.find(f => f.path === p)?.content
const warned = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map(c => c.map(String).join(' '))

describe('scaffoldApp on pnpm 11/12 (#5624)', () => {
  // covers: T1
  it('T1 — the new app names typescript: the catalog range outside the repo, catalog: inside', async () => {
    const outside = await scaffoldApp('my-app', { dryRun: true, cwd: emptyTmp() })
    const pkgOut = JSON.parse(find(outside.files, 'package.json')!)
    expect(readCatalogVersions().typescript).toBe('^5.7.0')
    expect(pkgOut.devDependencies.typescript).toBe(readCatalogVersions().typescript)

    const inside = await scaffoldApp('my-app', { dryRun: true, cwd: repoRoot })
    const pkgIn = JSON.parse(find(inside.files, 'package.json')!)
    expect(pkgIn.devDependencies.typescript).toBe('catalog:')
  })

  // covers: T2
  it('T2 — outside the repo the file list has a pnpm-workspace.yaml with packages [.] and strictDepBuilds: false', async () => {
    const result = await scaffoldApp('my-app', { dryRun: true, cwd: emptyTmp() })
    const yaml = find(result.files, 'pnpm-workspace.yaml')
    expect(yaml).toBeDefined()
    expect(yaml).toMatch(/^packages:\n {2}- '\.'$/m)
    expect(yaml).toMatch(/^strictDepBuilds: false$/m)
  })

  // covers: T3
  it('T3 — no file inside the repo, nor when a parent or the target already has one (a line is printed instead)', async () => {
    const inside = await scaffoldApp('my-app', { dryRun: true, cwd: repoRoot })
    expect(find(inside.files, 'pnpm-workspace.yaml')).toBeUndefined()

    // A parent folder has a pnpm-workspace.yaml (dry run).
    const parent = emptyTmp()
    const parentFile = join(parent, 'pnpm-workspace.yaml')
    writeFileSync(parentFile, "packages:\n  - '*'\n")
    const cwd = join(parent, 'projects')
    mkdirSync(cwd)
    const warnParent = vi.spyOn(consola, 'warn')
    const fromParent = await scaffoldApp('my-app', { dryRun: true, cwd })
    expect(find(fromParent.files, 'pnpm-workspace.yaml')).toBeUndefined()
    expect(warned(warnParent).some(l => l.includes(parentFile) && l.includes('strictDepBuilds: false'))).toBe(true)
    vi.restoreAllMocks()

    // The target folder already has one (real write, absolute outDir): left byte-for-byte.
    const base = emptyTmp()
    const outDir = join(base, 'my-app')
    mkdirSync(outDir)
    const ownFile = join(outDir, 'pnpm-workspace.yaml')
    const original = "# mine\npackages:\n  - '.'\n"
    writeFileSync(ownFile, original)
    vi.spyOn(consola, 'info').mockImplementation(() => {})
    vi.spyOn(consola, 'success').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnOwn = vi.spyOn(consola, 'warn')
    const written = await scaffoldApp('my-app', { cwd: base, outDir })
    expect(find(written.files, 'pnpm-workspace.yaml')).toBeUndefined()
    expect(readFileSync(ownFile, 'utf8')).toBe(original)
    expect(readFileSync(join(outDir, 'package.json'), 'utf8')).toContain('"typescript"')
    expect(warned(warnOwn).some(l => l.includes(ownFile) && l.includes('strictDepBuilds: false'))).toBe(true)
  })
})
