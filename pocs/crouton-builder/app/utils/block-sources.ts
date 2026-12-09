/**
 * Which layout store source a placed block reads from (#3651).
 *
 * The bookings Locations / Filters / list / calendar / New booking blocks take props only and are fed by
 * the `bookings` layout store, so a leaf of theirs needs `source: 'bookings'` —
 * and the sales Products / Order / Offline blocks by the `sales` store (#2599),
 * so theirs needs `source: 'sales'`.
 * The builder has no source picker yet (left for a later step of #2561), so it
 * seeds the source from this app-local map when a block is placed, and the
 * served page fills it in for pages saved before this existed.
 *
 * Pure — no Nuxt runtime.
 */
import type { LayoutNode, LayoutStoreEntry, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'

export const BLOCK_SOURCES: Record<string, string> = {
  'bookings-locations': 'bookings',
  'bookings-filters': 'bookings',
  'bookings-package-list': 'bookings',
  'bookings-calendar-only': 'bookings',
  'bookings-create': 'bookings',
  'sales-products': 'sales',
  'sales-order': 'sales',
  'sales-offline': 'sales',
}

/**
 * The tree with every leaf in `BLOCK_SOURCES` that has no `source` given its
 * default one (splits and nested layouts walked). A leaf that already names a
 * source, and every other block, is left as it is.
 */
export function withBlockSources(node: LayoutNode): LayoutNode {
  if (node.type === 'leaf') {
    const source = BLOCK_SOURCES[node.blockId]
    return source && !node.source ? { ...node, source } : node
  }
  if (node.type === 'split') return { ...node, children: node.children.map(withBlockSources) }
  return { ...node, layout: { ...node.layout, root: withBlockSources(node.layout.root) } }
}

/**
 * Every store copy the builder board needs (#2599): the sources of the whole tree
 * (base + breakpoints), with defaults filled in. The board renders each pane through
 * its own renderer, and a renderer with no scope above it makes a PRIVATE copy — so
 * Products and Order each got their own cart. The board page wraps every pane in one
 * `CroutonLayoutStoreScope` built from this list, so blocks on one page share a copy.
 */
export function boardLayoutStores(tree: LayoutTree | null): LayoutStoreEntry[] {
  if (!tree) return []
  return collectLayoutStores({
    ...tree,
    root: withBlockSources(tree.root),
    ...(tree.breakpoints
      ? { breakpoints: tree.breakpoints.map(bp => (bp.root ? { ...bp, root: withBlockSources(bp.root) } : bp)) }
      : {}),
  })
}
