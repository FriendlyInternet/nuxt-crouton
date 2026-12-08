import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'

/**
 * The tree `CroutonLayout` emits after an edit (#3650): the edited root plus the
 * tree's `sources` map and its `breakpoints`, so editing a layout never drops its
 * store options or its per-size checkpoints (#4762). Both are omitted when empty.
 * Breakpoints are carried unchanged — a checkpoint `root` whose shape no longer
 * matches is ignored when drawing (`normalizeTierRoots`), never pruned here. Pure.
 */
export function withTreeExtras(
  root: LayoutNode,
  sources: LayoutTree['sources'],
  breakpoints?: LayoutTree['breakpoints'],
): LayoutTree {
  const tree: LayoutTree = { renderer: 'panes', root }
  if (hasKeys(sources)) tree.sources = sources
  if (hasItems(breakpoints)) tree.breakpoints = breakpoints
  return tree
}

function hasKeys(o: object | undefined): boolean {
  return !!o && Object.keys(o).length > 0
}

function hasItems(a: unknown[] | undefined): boolean {
  return !!a && a.length > 0
}
