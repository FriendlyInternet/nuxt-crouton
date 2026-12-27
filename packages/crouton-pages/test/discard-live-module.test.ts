/**
 * #4743 T6 — the throw-away route is registered only when crouton-collab is a
 * layer, so kassa (crouton-pages without collab) never gets it.
 *
 * `hasLayerPackage` reads real package.json files in temp roots. The module's
 * `setup` runs with `@nuxt/kit` mocked (no Nuxt boot in a unit test); the real
 * registration is checked on the velo preview.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const kit = vi.hoisted(() => ({
  roots: [] as string[],
  handlers: [] as any[],
  imports: [] as any[]
}))

vi.mock('@nuxt/kit', () => ({
  defineNuxtModule: (def: any) => def,
  createResolver: () => ({ resolve: (p: string) => `/resolved/${p.replace(/^\.\//, '')}` }),
  addServerHandler: (h: any) => { kit.handlers.push(h) },
  addServerImports: (i: any) => { kit.imports.push(i) },
  getLayerDirectories: () => kit.roots.map(root => ({ root }))
}))

import moduleDef, { findLayerPackage, DISCARD_LIVE_ROUTE, PAGES_UNSAVED_ROUTE } from '../server-collab/module'

const base = mkdtempSync(join(tmpdir(), 'discard-live-'))
function root(name: string, pkg?: string): string {
  const dir = join(base, name)
  mkdirSync(dir, { recursive: true })
  if (pkg !== undefined) writeFileSync(join(dir, 'package.json'), pkg)
  return dir
}

const collab = root('collab', JSON.stringify({ name: '@fyit/crouton-collab' }))
const pages = root('pages', JSON.stringify({ name: '@fyit/crouton-pages' }))
const app = root('app') // the app's own root: no package.json here
const broken = root('broken', '{ not json')

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('findLayerPackage (#4743 T6)', () => {
  it('true when a root\'s package.json names the package', () => {
    expect(findLayerPackage([app, pages, collab], '@fyit/crouton-collab')).toBe(collab)
  })

  it('false without it, and for roots with no or a broken package.json', () => {
    expect(findLayerPackage([app, pages], '@fyit/crouton-collab')).toBeUndefined()
    expect(findLayerPackage([app, broken], '@fyit/crouton-collab')).toBeUndefined()
    expect(findLayerPackage([], '@fyit/crouton-collab')).toBeUndefined()
  })
})

describe('discard-live module setup (#4743 T6)', () => {
  beforeEach(() => { kit.handlers = []; kit.imports = [] })
  const setup = () => (moduleDef as any).setup({}, {})

  it('registers both routes once when crouton-collab is a layer (#5863 T3)', () => {
    kit.roots = [app, pages, collab]
    setup()
    expect(kit.handlers).toEqual([
      { route: DISCARD_LIVE_ROUTE, method: 'post', handler: '/resolved/discard-live.post' },
      { route: PAGES_UNSAVED_ROUTE, method: 'get', handler: '/resolved/pages-unsaved.get' }
    ])
    expect(DISCARD_LIVE_ROUTE).toBe('/api/teams/:id/pages/:pageId/discard-live')
    expect(PAGES_UNSAVED_ROUTE).toBe('/api/teams/:id/pages-unsaved')
  })

  it('adds the tiptap-yjs helpers as server auto-imports from the collab layer root', () => {
    kit.roots = [app, pages, collab]
    setup()
    const from = join(collab, 'shared/tiptap-yjs')
    expect(kit.imports).toEqual([
      { name: 'tiptapToYFragment', from },
      { name: 'yFragmentToTiptap', from },
      { name: 'hasFragmentContent', from }
    ])
  })

  it('registers nothing without crouton-collab (kassa)', () => {
    kit.roots = [app, pages]
    setup()
    expect(kit.handlers).toEqual([])
    expect(kit.imports).toEqual([])
  })
})
