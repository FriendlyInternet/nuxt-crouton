// #5536 — an app installed from npm/pnpm must find crouton-core's field types.
// pnpm installs packages as links, and a workspace hoists them to the root's
// node_modules; discovery used to skip both, so every column became text.
// Each case builds a temp app OUTSIDE the repo (no pnpm-workspace.yaml above it),
// so only the installed-packages search can find the manifest.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearManifestCache, discoverManifests, getTypeMapping } from '../../../lib/utils/manifest-loader.ts'
import { CORE_DIR } from '../../helpers/link-core.ts'

let root: string

/** A folder holding just what an installed crouton-core ships for discovery. */
function copyCore(to: string): void {
  mkdirSync(join(to, 'shared'), { recursive: true })
  cpSync(join(CORE_DIR, 'crouton.manifest.ts'), join(to, 'crouton.manifest.ts'))
  cpSync(join(CORE_DIR, 'package.json'), join(to, 'package.json'))
  cpSync(join(CORE_DIR, 'shared', 'manifest.ts'), join(to, 'shared', 'manifest.ts'))
}

async function discover(fromDir: string) {
  clearManifestCache()
  const manifests = await discoverManifests(fromDir)
  return { ids: manifests.map(m => m.id), mapping: getTypeMapping(manifests) }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'crouton-manifest-links-')))
})
afterEach(() => {
  clearManifestCache()
  rmSync(root, { recursive: true, force: true })
})

describe('discoverManifests outside the repo (#5536)', () => {
  it('T1: follows a link in node_modules/@fyit (how pnpm installs)', async () => {
    const store = join(root, 'store', 'crouton-core')
    copyCore(store)
    const app = join(root, 'app')
    mkdirSync(join(app, 'node_modules', '@fyit'), { recursive: true })
    symlinkSync(store, join(app, 'node_modules', '@fyit', 'crouton-core'), 'dir')

    const { ids, mapping } = await discover(app)
    expect(ids).toContain('crouton-core')
    expect(mapping).toHaveProperty('number')
  })

  it('T2: still reads a real folder in node_modules/@fyit (how npm installs)', async () => {
    const app = join(root, 'app')
    copyCore(join(app, 'node_modules', '@fyit', 'crouton-core'))

    const { ids, mapping } = await discover(app)
    expect(ids).toContain('crouton-core')
    expect(mapping).toHaveProperty('number')
  })

  it('T4: finds crouton-core hoisted to a parent folder\'s node_modules (a workspace)', async () => {
    copyCore(join(root, 'node_modules', '@fyit', 'crouton-core'))
    const app = join(root, 'apps', 'x')
    mkdirSync(app, { recursive: true })

    const { ids, mapping } = await discover(app)
    expect(ids).toContain('crouton-core')
    expect(mapping).toHaveProperty('number')
  })
})
