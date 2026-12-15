// @vitest-environment node
//
// The rule (#4429): a signed-out visitor never downloads the editor or the
// live-sync (Yjs) code. Moving them behind dynamic imports was not enough —
// Nuxt still wrote `<link rel="prefetch">` for those lazy chunks and browsers
// download prefetch links once the page is idle (#5269 review).
//
// This runs the real path: a real Vite build of a page that lazy-loads Yjs and
// a normal lazy chunk, the module's chunk collector, the same manifest
// normalisation Nuxt does, the module's build:manifest step, and the renderer
// Nuxt uses to write the page's resource hints.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { normalizeViteManifest } from 'vue-bundle-renderer'
import { createRendererContext, renderResourceHints } from 'vue-bundle-renderer/runtime'
import { EDITOR_MODULE_RE, editorChunkCollector, isEditorModule, stopEditorPrefetch } from '../modules/editor-no-prefetch'

const YJS = fileURLToPath(import.meta.resolve('yjs'))
const PAGES_TOOLBAR = 'packages/crouton-pages/app/components/Editor/Toolbar.js'

let dir: string
let editorFiles: Set<string>
let rawManifest: Record<string, { file?: string }>

/** What Nuxt's vite-builder does before calling build:manifest. */
function nuxtManifest() {
  const copy = structuredClone(rawManifest) as Record<string, { file?: string }>
  for (const entry of Object.values(copy)) entry.file &&= entry.file.replace(/^_nuxt\//, '')
  return normalizeViteManifest(copy as never) as Record<string, { file?: string, prefetch?: boolean }>
}

function prefetchedFiles(manifest: Record<string, unknown>): string[] {
  const ctx = createRendererContext({ manifest: manifest as never, buildAssetsURL: (f: string) => `/_nuxt/${f}` })
  const html = renderResourceHints({ modules: new Set<string>() } as never, ctx)
  return [...html.matchAll(/<link rel="prefetch"[^>]*href="\/_nuxt\/([^"]+)"/g)].map(m => m[1]!)
}

function fileFor(manifest: Record<string, { file?: string }>, srcMatch: (key: string) => boolean): string {
  const key = Object.keys(manifest).find(srcMatch)
  if (!key) throw new Error('chunk not in manifest')
  return manifest[key]!.file!
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'editor-no-prefetch-'))
  writeFileSync(join(dir, 'main.js'), [
    `globalThis.openEditor = () => import('yjs')`,
    `globalThis.openOther = () => import('./other.js')`,
    `globalThis.openPageEditor = () => import('./${PAGES_TOOLBAR}')`
  ].join('\n'))
  writeFileSync(join(dir, 'other.js'), `export const other = 'a normal lazy page'\n`)
  // Stands in for a crouton-pages editor component the public layout loads
  // lazily (CroutonPagesEditorToolbar): same source path shape, plain JS so
  // the build needs no Vue plugin.
  mkdirSync(join(dir, PAGES_TOOLBAR, '..'), { recursive: true })
  writeFileSync(join(dir, PAGES_TOOLBAR), `export const toolbar = 'page editor toolbar'\n`)

  editorFiles = new Set()
  await build({
    root: dir,
    logLevel: 'silent',
    configFile: false,
    resolve: { alias: { yjs: YJS } },
    plugins: [editorChunkCollector(editorFiles)],
    build: {
      outDir: join(dir, 'dist'),
      assetsDir: '_nuxt',
      manifest: true,
      minify: false,
      rollupOptions: { input: join(dir, 'main.js') }
    }
  })
  rawManifest = JSON.parse(readFileSync(join(dir, 'dist/.vite/manifest.json'), 'utf8'))
}, 60_000)

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
})

describe('visitors do not prefetch the editor / live-sync chunks (#4429)', () => {
  // covers: T6
  it('without the module the page prefetches the Yjs chunk (the bug)', () => {
    const manifest = nuxtManifest()
    const yjsFile = fileFor(manifest, k => k.includes('yjs'))
    expect(prefetchedFiles(manifest)).toContain(yjsFile)
  })

  // covers: T6
  it('with the module the page no longer prefetches the Yjs chunk', () => {
    expect(editorFiles.size).toBeGreaterThan(0)
    const manifest = nuxtManifest()
    const changed = stopEditorPrefetch(manifest, editorFiles)
    const yjsFile = fileFor(manifest, k => k.includes('yjs'))
    expect(changed).toContain(yjsFile)
    expect(prefetchedFiles(manifest)).not.toContain(yjsFile)
  })

  // covers: T6
  it('without the module the page prefetches the page-editor chunk (the bug)', () => {
    const manifest = nuxtManifest()
    const toolbarFile = fileFor(manifest, k => k.endsWith(PAGES_TOOLBAR))
    expect(prefetchedFiles(manifest)).toContain(toolbarFile)
  })

  // covers: T6
  it('with the module the page no longer prefetches the crouton-pages editor chunk', () => {
    const manifest = nuxtManifest()
    const changed = stopEditorPrefetch(manifest, editorFiles)
    const toolbarFile = fileFor(manifest, k => k.endsWith(PAGES_TOOLBAR))
    expect(changed).toContain(toolbarFile)
    expect(prefetchedFiles(manifest)).not.toContain(toolbarFile)
  })

  // covers: T6
  it('a normal lazy chunk is still prefetched', () => {
    const manifest = nuxtManifest()
    stopEditorPrefetch(manifest, editorFiles)
    const otherFile = fileFor(manifest, k => k.endsWith('other.js'))
    expect(prefetchedFiles(manifest)).toContain(otherFile)
  })

  // covers: T6
  it('recognises editor and live-sync module ids, and nothing else', () => {
    // A shared global/sticky regex keeps lastIndex between .test() calls and
    // would skip every other module id — the pattern must stay stateless.
    expect(EDITOR_MODULE_RE.global || EDITOR_MODULE_RE.sticky).toBe(false)
    for (const id of [
      '/repo/node_modules/.pnpm/yjs@13.6.29/node_modules/yjs/dist/yjs.mjs',
      '/repo/node_modules/.pnpm/y-prosemirror@1/node_modules/y-prosemirror/src/lib.js',
      '/repo/node_modules/.pnpm/@tiptap+core@3/node_modules/@tiptap/core/dist/index.js',
      '/repo/node_modules/.pnpm/prosemirror-view@1/node_modules/prosemirror-view/dist/index.js',
      '/repo/packages/crouton-editor/app/components/Simple.vue',
      '/repo/packages/crouton-collab/app/composables/useCollabConnection.ts',
      '/repo/node_modules/@nuxt/ui/dist/runtime/components/Editor.vue',
      '/repo/packages/crouton-pages/app/components/InlineEditor.vue',
      '/repo/packages/crouton-pages/app/components/Editor/SettingsPanel.vue',
      '/repo/packages/crouton-pages/app/components/Workspace/Sidebar.vue?vue&type=script&setup=true&lang.ts',
      '/repo/packages/crouton-pages/app/components/Blocks/Properties/ImageEditor.vue',
      '/repo/node_modules/@fyit/crouton-core/app/components/WorkspaceEditor.vue'
    ]) expect(isEditorModule(id), id).toBe(true)
    for (const id of [
      '/repo/node_modules/vue/dist/vue.runtime.esm-bundler.js',
      '/repo/packages/crouton-pages/app/layouts/public.vue',
      '/repo/packages/crouton-pages/app/components/Renderer.vue',
      '/repo/packages/crouton-pages/app/components/Blocks/Render/HeroBlock.vue',
      '/repo/packages/crouton-core/app/components/Form.vue',
      '/repo/node_modules/@nuxt/ui/dist/runtime/components/Button.vue'
    ]) expect(isEditorModule(id), id).toBe(false)
    // Same id twice in a row: stateless, so both match.
    const yjs = '/repo/node_modules/yjs/dist/yjs.mjs'
    expect([EDITOR_MODULE_RE.test(yjs), EDITOR_MODULE_RE.test(yjs)]).toEqual([true, true])
  })
})
