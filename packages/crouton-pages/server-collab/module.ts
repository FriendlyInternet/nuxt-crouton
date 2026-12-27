/**
 * Registers the throw-away route (#4743) and the unsaved-pages list (#5863)
 * only when crouton-collab is a layer.
 *
 * kassa consumes crouton-pages without crouton-collab, so the handler (which
 * needs crouton-collab) lives outside the scanned `server/` and is added here
 * through public `@nuxt/kit` helpers — the same layer check crouton-mcp-toolkit
 * uses for its pages handler.
 *
 * The handler never imports crouton-collab by name (that edge would make a
 * package cycle): `updateCollabRoomDoc` / `listCollabRoomStates` are collab's
 * own Nitro auto-imports, and `tiptapToYFragment`, `yFragmentToTiptap` and
 * `hasFragmentContent` are added here as server auto-imports from the collab
 * layer root found below.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineNuxtModule, createResolver, addServerHandler, addServerImports, getLayerDirectories } from '@nuxt/kit'

export const DISCARD_LIVE_ROUTE = '/api/teams/:id/pages/:pageId/discard-live'
export const PAGES_UNSAVED_ROUTE = '/api/teams/:id/pages-unsaved'

/** The layer root whose package.json names the package `name` (reads each root's package.json); undefined when none does. */
export function findLayerPackage(roots: string[], name: string): string | undefined {
  return roots.find((root) => {
    try {
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: unknown }
      return pkg.name === name
    } catch {
      return false
    }
  })
}

export default defineNuxtModule({
  meta: { name: 'crouton-pages:discard-live' },
  setup(_options, nuxt) {
    const roots = getLayerDirectories(nuxt).map(d => d.root)
    const collabRoot = findLayerPackage(roots, '@fyit/crouton-collab')
    if (!collabRoot) return
    const { resolve } = createResolver(import.meta.url)
    const tiptapYjs = join(collabRoot, 'shared/tiptap-yjs')
    addServerImports({ name: 'tiptapToYFragment', from: tiptapYjs })
    addServerImports({ name: 'yFragmentToTiptap', from: tiptapYjs })
    addServerImports({ name: 'hasFragmentContent', from: tiptapYjs })
    addServerHandler({ route: DISCARD_LIVE_ROUTE, method: 'post', handler: resolve('./discard-live.post') })
    addServerHandler({ route: PAGES_UNSAVED_ROUTE, method: 'get', handler: resolve('./pages-unsaved.get') })
  }
})
