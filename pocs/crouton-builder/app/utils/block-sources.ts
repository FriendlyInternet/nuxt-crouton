/**
 * Every store copy the builder board needs (#2599, #5206).
 *
 * Each block declares the layout store it reads (`source` on its
 * `croutonLayoutBlocks` definition); a leaf that names none reads that default
 * (crouton-layout's `withDefaultSources`). The board renders each pane through
 * its own renderer, and a renderer with no scope above it makes a PRIVATE copy —
 * so Products and Order each got their own cart. The board page wraps every pane
 * in one `BoardStoreScope` built from this list, so blocks on one page share a copy.
 *
 * Pure — no Nuxt runtime.
 */
import type { LayoutStoreEntry, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { withDefaultSources } from '@fyit/crouton-layout/app/utils/layout-sources'

export function boardLayoutStores(tree: LayoutTree | null, blocks: CroutonLayoutBlockRegistry): LayoutStoreEntry[] {
  if (!tree) return []
  return collectLayoutStores(withDefaultSources(tree, blocks))
}
