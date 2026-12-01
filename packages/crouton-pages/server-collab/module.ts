/**
 * Registers the throw-away route (#4743) only when crouton-collab is a layer.
 *
 * kassa consumes crouton-pages without crouton-collab, so the handler (which
 * imports crouton-collab) lives outside the scanned `server/` and is added here
 * through public `@nuxt/kit` helpers — the same layer check crouton-mcp-toolkit
 * uses for its pages handler.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineNuxtModule, createResolver, addServerHandler, getLayerDirectories } from '@nuxt/kit'

export const DISCARD_LIVE_ROUTE = '/api/teams/:id/pages/:pageId/discard-live'

/** True when one of the layer roots is the package `name` (reads each root's package.json). */
export function hasLayerPackage(roots: string[], name: string): boolean {
  return roots.some((root) => {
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
    if (!hasLayerPackage(roots, '@fyit/crouton-collab')) return
    const { resolve } = createResolver(import.meta.url)
    addServerHandler({ route: DISCARD_LIVE_ROUTE, method: 'post', handler: resolve('./discard-live.post') })
  }
})
