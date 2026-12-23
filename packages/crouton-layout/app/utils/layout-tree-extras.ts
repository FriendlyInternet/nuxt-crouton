import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'

/**
 * The tree `CroutonLayout` emits after an edit (#3650): the edited root plus the
 * tree's `sources` map and its `breakpoints`, so editing a layout never drops its
 * store options or its per-size checkpoints (#4762). Both are omitted when empty.
 * Breakpoints are carried unchanged — a checkpoint `root` whose shape no longer
 * matches is ignored when drawing (`normalizeTierRoots`), never pruned here.
 * `foldedOpen` (#5015) rides along too, set only when it is `'page'`. The
 * `exactBreakpoints` mark (#5576) is kept together with `breakpoints` (#5584): set
 * only when it is `true` and there are breakpoints. Pure.
 */
export function withTreeExtras(
  root: LayoutNode,
  sources: LayoutTree['sources'],
  breakpoints?: LayoutTree['breakpoints'],
  foldedOpen?: LayoutTree['foldedOpen'],
  exactBreakpoints?: LayoutTree['exactBreakpoints'],
): LayoutTree {
  return {
    renderer: 'panes',
    root,
    ...(hasKeys(sources) ? { sources } : {}),
    ...breakpointsPart(breakpoints, exactBreakpoints),
    ...(foldedOpen === 'page' ? { foldedOpen } : {}),
  }
}

/** `breakpoints` when non-empty, with the exact-widths mark only next to them. */
function breakpointsPart(
  breakpoints: LayoutTree['breakpoints'],
  exactBreakpoints: LayoutTree['exactBreakpoints'],
): Pick<LayoutTree, 'breakpoints' | 'exactBreakpoints'> {
  if (!hasItems(breakpoints)) return {}
  return exactBreakpoints === true ? { breakpoints, exactBreakpoints } : { breakpoints }
}

function hasKeys(o: object | undefined): boolean {
  return !!o && Object.keys(o).length > 0
}

function hasItems(a: unknown[] | undefined): boolean {
  return !!a && a.length > 0
}
