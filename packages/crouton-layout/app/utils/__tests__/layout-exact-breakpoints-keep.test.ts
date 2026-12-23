/**
 * #5584 (second half of #5576 T8) — the `exactBreakpoints` mark is kept together with
 * `breakpoints` on every path that rebuilds a tree:
 *  - `serializeLayoutTree` → `parseLayoutTree` round-trips it (only next to breakpoints);
 *  - `withTreeExtras` (the tree `CroutonLayout` emits) keeps it with breakpoints;
 *  - `piecesToTree` (the compose canvas) carries it from `base`;
 *  - `editEverySize` keeps the exact widths 561 / 851 and the mark; the mark goes when
 *    the last breakpoint does;
 *  - `toFourSizes` turns a marked tree into a four-size one, mark removed.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { serializeLayoutTree, parseLayoutTree } from '../layout-serialize'
import { withTreeExtras } from '../layout-tree-extras'
import { piecesToTree, treeToPieces } from '../layout-compose-bridge'
import { editEverySize } from '../layout-sizes'
import { dropBlock, removeNode } from '../layout-edit'
import { layoutBands, prepareTiers, resolveLayoutAtWidth, snapBreakpoints, toFourSizes } from '../layout-responsive'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const row = (sizes: number[], ids = ['a', 'b']): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: ids.map((id, i) => leaf(id, { defaultSize: sizes[i] })),
})
/** 40/60, 50/50 from 561, 60/40 from 851 — the tree of #5576 T3. */
const marked: LayoutTree = {
  renderer: 'panes',
  root: row([40, 60]),
  breakpoints: [
    { minWidth: 561, root: row([50, 50]) },
    { minWidth: 851, root: row([60, 40]) },
  ],
  exactBreakpoints: true,
}
const widthsAt = (tree: LayoutTree, w: number) =>
  ((resolveLayoutAtWidth(prepareTiers(tree), w).root as LayoutSplit).children).map(c => Math.round((c.defaultSize ?? 0) * 10) / 10)

describe('serialize keeps the mark (#5584)', () => {
  it('round-trips exactBreakpoints next to breakpoints', () => {
    const json = serializeLayoutTree(marked)
    expect(JSON.parse(json).exactBreakpoints).toBe(true)
    const back = parseLayoutTree(json)!
    expect(back.exactBreakpoints).toBe(true)
    expect(back.breakpoints!.map(b => b.minWidth)).toEqual([561, 851])
  })

  it('writes no mark without breakpoints, and none for an unmarked tree', () => {
    const { breakpoints: _b, ...bare } = marked
    expect(JSON.parse(serializeLayoutTree(bare as LayoutTree))).not.toHaveProperty('exactBreakpoints')
    const { exactBreakpoints: _m, ...unmarked } = marked
    expect(JSON.parse(serializeLayoutTree(unmarked as LayoutTree))).not.toHaveProperty('exactBreakpoints')
  })
})

describe('withTreeExtras keeps the mark (#5584)', () => {
  it('keeps it with breakpoints', () => {
    expect(withTreeExtras(marked.root, undefined, marked.breakpoints, undefined, true))
      .toEqual({ renderer: 'panes', root: marked.root, breakpoints: marked.breakpoints, exactBreakpoints: true })
  })

  it('drops it without breakpoints; leaving it out adds no key', () => {
    expect(withTreeExtras(marked.root, undefined, [], undefined, true)).not.toHaveProperty('exactBreakpoints')
    expect(withTreeExtras(marked.root, undefined, undefined, undefined, true)).not.toHaveProperty('exactBreakpoints')
    expect(withTreeExtras(marked.root, undefined, marked.breakpoints)).not.toHaveProperty('exactBreakpoints')
  })
})

describe('piecesToTree keeps the mark (#5584)', () => {
  it('carries exactBreakpoints from base, with one piece and with many', () => {
    const pieces = treeToPieces(marked)
    expect(pieces.length).toBeGreaterThan(1)
    const many = piecesToTree(pieces, marked)
    expect(many.exactBreakpoints).toBe(true)
    expect(many.breakpoints).toBe(marked.breakpoints)
    const one = piecesToTree([pieces[0]!], marked)
    expect(one.exactBreakpoints).toBe(true)
  })

  it('adds no mark for an unmarked base or a base without breakpoints', () => {
    const { exactBreakpoints: _m, ...unmarked } = marked
    expect(piecesToTree(treeToPieces(unmarked as LayoutTree), unmarked as LayoutTree)).not.toHaveProperty('exactBreakpoints')
    const noBps: LayoutTree = { renderer: 'panes', root: marked.root, exactBreakpoints: true }
    expect(piecesToTree(treeToPieces(noBps), noBps)).not.toHaveProperty('exactBreakpoints')
  })
})

describe('editEverySize keeps exact widths and the mark (#5584)', () => {
  it('adding a block keeps 561, 851 and the mark', () => {
    const out = editEverySize(marked, r => dropBlock(r, [1], 'c', 'right'))!
    expect(out.exactBreakpoints).toBe(true)
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([561, 851])
    expect(layoutBands(out)).toEqual([0, 561, 851])
    // b and the new c share b's share at each width.
    const at = (w: number) => (resolveLayoutAtWidth(prepareTiers(out), w).root as LayoutSplit).children[0]!.defaultSize
    expect(at(560)).toBe(40)
    expect(at(561)).toBe(50)
    expect(at(851)).toBe(60)
  })

  it('removing a block keeps the mark while breakpoints remain', () => {
    const three: LayoutTree = {
      ...marked,
      root: row([20, 40, 40], ['a', 'b', 'c']),
      breakpoints: [{ minWidth: 561, root: row([50, 25, 25], ['a', 'b', 'c']) }, { minWidth: 851, collapsed: ['c'] }],
    }
    const out = editEverySize(three, r => removeNode(r, [2]))!
    expect(out.exactBreakpoints).toBe(true)
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([561, 851])
    expect(widthsAt(out, 560)).toEqual([33.3, 66.7])
    expect(widthsAt(out, 561)).toEqual([66.7, 33.3])
  })

  it('the mark goes when no breakpoints are left', () => {
    // A stale checkpoint (its root has another shape, so it is never drawn) sets nothing after the edit.
    const stale: LayoutTree = { ...marked, breakpoints: [{ minWidth: 561, root: row([50, 50], ['x', 'y']) }] }
    const out = editEverySize(stale, r => removeNode(r, [1]))!
    expect(out.breakpoints).toBeUndefined()
    expect(out).not.toHaveProperty('exactBreakpoints')
  })

  it('an unmarked tree still floors to the four sizes and gets no mark', () => {
    const { exactBreakpoints: _m, ...unmarked } = marked
    const out = editEverySize(unmarked as LayoutTree, r => dropBlock(r, [1], 'c', 'right'))!
    expect(out).not.toHaveProperty('exactBreakpoints')
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([480, 720])
  })
})

describe('toFourSizes (#5584)', () => {
  it('a marked tree → snapped breakpoints, mark removed', () => {
    const out = toFourSizes(marked)
    expect(out).not.toHaveProperty('exactBreakpoints')
    const { exactBreakpoints: _m, ...unmarked } = marked
    expect(out).toEqual(snapBreakpoints(unmarked as LayoutTree))
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([480, 720])
    expect(marked.exactBreakpoints).toBe(true)
  })

  it('an unmarked tree is returned as-is', () => {
    const { exactBreakpoints: _m, ...unmarked } = marked
    expect(toFourSizes(unmarked as LayoutTree)).toBe(unmarked)
    const root: LayoutNode = leaf('a')
    const bare: LayoutTree = { renderer: 'panes', root }
    expect(toFourSizes(bare)).toBe(bare)
  })
})
