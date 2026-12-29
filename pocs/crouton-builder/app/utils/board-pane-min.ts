import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { deriveSizing } from '@fyit/crouton-layout/app/utils/layout-viability'
import { LAYOUT_GAP_FALLBACK } from '@fyit/crouton-layout/app/utils/layout-gap'

/**
 * A board pane's splitter min-size (%) (#3746): the floor the served page gives the same
 * pane — `deriveSizing(child).hardMinWidth` (`LayoutRenderer`'s `viewChildStyle`): a
 * leaf's minWidth, and for a nested split its widest single block (it stacks below its
 * own soft floor, on the page and on the board). Never below the old 10% grab floor or
 * an authored minSize; capped at 90% like `panelMinSizePct`.
 *
 * Layout gap (#5984): each board handle is one `gap` wide (BoardTree), so the panels share
 * the width minus `handles * gap`, and the floor is the page's own rule —
 * `min(calc(<floor>px - var(--ui-layout-gap)), 100%)` — i.e. `max(0, floor - gap)`, the same
 * sum as the package's `panelMinSizePct`. `gap` defaults to the layout gap's fallback (12).
 * Width 0 (not measured yet) or a vertical split → the fallback.
 */
export function boardPaneMinPct(
  direction: 'horizontal' | 'vertical',
  child: LayoutNode,
  splitWidthPx: number,
  handles: number,
  registry: CroutonLayoutBlockRegistry,
  gap: number = LAYOUT_GAP_FALLBACK,
): number {
  const fallback = child.minSize ?? 10
  const basis = splitWidthPx - handles * gap
  if (direction !== 'horizontal' || basis <= 0) return fallback
  const px = deriveSizing(child, registry).hardMinWidth
  if (px <= 0) return fallback
  return Math.max(fallback, Math.min((Math.max(0, px - gap) / basis) * 100, 90))
}
