import { addVitePlugin, defineNuxtModule } from '@nuxt/kit'
import type { Plugin } from 'vite'

/**
 * Visitors never download the editor or live-sync code (#4429).
 *
 * The editor (TipTap/ProseMirror) and live sync (Yjs) are loaded with
 * dynamic imports, so they are not in the page's entry chunk. But Nuxt still
 * writes a `<link rel="prefetch">` for every lazy chunk reachable from the
 * page, and browsers download prefetch links once the page is idle — so a
 * signed-out visitor still pulled every Yjs and TipTap file (#5269 review).
 *
 * This module finds the client chunks that contain editor, page-editor or live-sync code
 * (by the modules inside them, while the bundle is written) and turns their
 * prefetch hint off in the build manifest. Preload is untouched: a chunk the
 * page really needs right away is still preloaded, and the editor still loads
 * on demand the moment someone opens it.
 */

/**
 * Module ids of editor (TipTap/ProseMirror) and live-sync (Yjs) code, and of
 * the page editor and workspace components the public layout loads lazily
 * (crouton-pages `InlineEditor.vue`, `Editor/`, `Workspace/`,
 * `Blocks/Properties/`; crouton-core `Workspace*.vue`).
 */
export const EDITOR_MODULE_RE = new RegExp([
  String.raw`[\\/]node_modules[\\/](?:yjs|y-protocols|y-prosemirror|y-indexeddb|lib0|@tiptap[\\/][^\\/]+|prosemirror-[^\\/]+|@hocuspocus[\\/][^\\/]+)[\\/]`,
  String.raw`[\\/]crouton-(?:editor|collab)[\\/]`,
  String.raw`[\\/]crouton-pages[\\/]app[\\/]components[\\/](?:InlineEditor\.vue|Editor[\\/]|Workspace[\\/]|Blocks[\\/]Properties[\\/])`,
  String.raw`[\\/]crouton-core[\\/]app[\\/]components[\\/]Workspace[^\\/]*\.vue`,
  String.raw`[\\/]@nuxt[\\/]ui[\\/].*[\\/]components[\\/]Editor[^\\/]*\.vue`
].join('|'))

export function isEditorModule(id: string): boolean {
  return EDITOR_MODULE_RE.test(id)
}

interface ManifestChunk {
  file?: string
  css?: string[]
  prefetch?: boolean
}

/**
 * Turns prefetch off for every manifest entry whose file is one of
 * `editorFiles` (bundle file names, with or without the assets dir), and for
 * the CSS those chunks pull in. Returns the files it changed.
 */
export function stopEditorPrefetch(
  manifest: Record<string, ManifestChunk>,
  editorFiles: Iterable<string>
): string[] {
  const files = [...editorFiles]
  const isEditorFile = (file: string) => files.some(f => f === file || f.endsWith(`/${file}`))
  const changed: string[] = []
  const off = (entry: ManifestChunk | undefined) => {
    if (entry?.prefetch && entry.file) {
      entry.prefetch = false
      changed.push(entry.file)
    }
  }
  for (const entry of Object.values(manifest)) {
    if (!entry.file || !isEditorFile(entry.file)) continue
    off(entry)
    for (const css of entry.css ?? []) off(manifest[css])
  }
  return changed
}

/** Collects the file names of client chunks that contain editor/live-sync modules. */
export function editorChunkCollector(files: Set<string>): Plugin {
  return {
    name: 'crouton-core:editor-no-prefetch',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || chunk.isEntry) continue
        const ids = chunk.moduleIds ?? Object.keys(chunk.modules ?? {})
        if (ids.some(isEditorModule)) files.add(chunk.fileName)
      }
    }
  }
}

export default defineNuxtModule({
  meta: {
    name: 'crouton-core:editor-no-prefetch'
  },
  setup(_options, nuxt) {
    if (nuxt.options.dev) return
    const files = new Set<string>()
    addVitePlugin(() => editorChunkCollector(files), { server: false })
    nuxt.hook('build:manifest', (manifest) => {
      stopEditorPrefetch(manifest as Record<string, ManifestChunk>, files)
    })
  }
})
