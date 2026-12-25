/**
 * #5735 T1/T2 — `setShownAs`: « Bloc » / « Bouton » for one pane at one width. A choice
 * changes one block, from the edit width down to the next breakpoint, and nothing else.
 *
 * Fixture (the ticket's "What was checked"): Calendar, Calendar, List — 40/30/30 on the
 * base and 20/40/40 up to 719.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, isLeafCollapsed, prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'
import { editAtWidth, pointsOf, setShownAs } from '../layout-sizes'

const leaf = (blockId: string, defaultSize: number, extra: Partial<LayoutLeaf> = {}): LayoutLeaf =>
  ({ type: 'leaf', blockId, defaultSize, ...extra })
const split = (children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })

function fixture(): LayoutTree {
  const base: LayoutTree = {
    renderer: 'panes',
    root: split([
      leaf('calendar', 40, { config: { view: 'month' } }),
      leaf('calendar', 30, { source: 'bookings' }),
      leaf('list', 30, { id: 'listPane' }),
    ]),
    sources: { bookings: { options: { limit: 5 } } } as LayoutTree['sources'],
    foldedOpen: 'side' as LayoutTree['foldedOpen'],
  }
  return editAtWidth(base, 719, v => ({ ...v, root: withSizes(v.root, [20, 40, 40]) }))
}

function withSizes(root: LayoutNode, sizes: number[]): LayoutNode {
  if (root.type !== 'split') return root
  return { ...root, children: root.children.map((c, i) => ({ ...c, defaultSize: sizes[i] })) }
}

const at = (tree: LayoutTree, w: number) => resolveLayoutAtWidth(prepareTiers(tree), w)
const sizesAt = (tree: LayoutTree, w: number) =>
  (at(tree, w).root as LayoutSplit).children.map(c => c.defaultSize)
/** Which leaf indexes are drawn as a button at `w`. */
const buttonsAt = (tree: LayoutTree, w: number) => {
  const r = at(tree, w)
  const b = new Set(r.buttons)
  const c = new Set(r.collapsed)
  return (r.root as LayoutSplit).children.flatMap((l, i) => (isLeafButton(l as LayoutLeaf, b, c) ? [i] : []))
}
const foldsAt = (tree: LayoutTree, w: number) => {
  const r = at(tree, w)
  const c = new Set(r.collapsed)
  return (r.root as LayoutSplit).children.flatMap((l, i) => (isLeafCollapsed(l as LayoutLeaf, c) ? [i] : []))
}
const draws = (tree: LayoutTree) =>
  [356, 600, 1000].map(w => ({ w, sizes: sizesAt(tree, w), buttons: buttonsAt(tree, w), folds: foldsAt(tree, w) }))

let n = 0
const ids = () => `id${++n}`

describe('setShownAs — one pane, one width (T1)', () => {
  it('« Bouton » at 479: only the tapped Calendar is a button up to 479; the other sizes keep their widths', () => {
    const start = fixture()
    expect(pointsOf(start)).toEqual([719])
    const t = setShownAs(start, [0], 479, 'button', ids)

    expect(sizesAt(t, 720)).toEqual([40, 30, 30])
    expect(sizesAt(t, 1000)).toEqual([40, 30, 30])
    expect(sizesAt(t, 600)).toEqual([20, 40, 40])
    expect(buttonsAt(t, 356)).toEqual([0])
    expect(buttonsAt(t, 479)).toEqual([0])
    expect(buttonsAt(t, 480)).toEqual([])
    expect(buttonsAt(t, 1000)).toEqual([])
    expect(pointsOf(t)).toEqual([479, 719])
  })

  it('gives the tapped leaf a fresh pane id and leaves every other leaf, sources and foldedOpen alone', () => {
    const start = fixture()
    const t = setShownAs(start, [0], 479, 'button', () => 'fresh')
    const before = (start.root as LayoutSplit).children as LayoutLeaf[]
    const after = (t.root as LayoutSplit).children as LayoutLeaf[]
    expect(after[0]!.id).toBe('fresh')
    expect(after[0]!.config).toEqual(before[0]!.config)
    expect(after[1]).toEqual(before[1])
    expect(after[2]).toEqual(before[2])
    expect(t.sources).toEqual(start.sources)
    expect(t.foldedOpen).toBe(start.foldedOpen)
    // The list names the pane, never the block id.
    expect(at(t, 356).buttons).toEqual(['fresh'])
  })

  it('a made id that is already a pane id or block id is never used', () => {
    const made = ['listPane', 'calendar', 'ok']
    const t = setShownAs(fixture(), [0], 479, 'button', () => made.shift()!)
    expect(((t.root as LayoutSplit).children[0] as LayoutLeaf).id).toBe('ok')
  })

  it('every checkpoint root carries the same new id (the 719 widths stay)', () => {
    const t = setShownAs(fixture(), [0], 479, 'button', () => 'same')
    const roots = (t.breakpoints ?? []).map(bp => bp.root).filter(Boolean) as LayoutSplit[]
    expect(roots.length).toBeGreaterThan(0)
    roots.forEach(r => expect((r.children[0] as LayoutLeaf).id).toBe('same'))
  })

  it('not a leaf ⇒ same reference', () => {
    const start = fixture()
    expect(setShownAs(start, [], 479, 'button')).toBe(start)
    expect(setShownAs(start, [7], 479, 'button')).toBe(start)
  })
})

describe('setShownAs — back to « Bloc » (T2)', () => {
  it('« Bouton » at 479 then « Bloc »: the same points and the same drawing; only the new id stays', () => {
    const start = fixture()
    const button = setShownAs(start, [0], 479, 'button', () => 'np')
    const back = setShownAs(button, [0], 479, 'block', () => 'never')
    expect(pointsOf(back)).toEqual(pointsOf(start))
    expect(draws(back)).toEqual(draws(start))
    expect(((back.root as LayoutSplit).children[0] as LayoutLeaf).id).toBe('np')
    const stripId = (x: LayoutTree) => JSON.parse(JSON.stringify(x).replaceAll(',"id":"np"', ''))
    expect(stripId(back)).toEqual({ ...start, exactBreakpoints: true })
  })

  it('on an unmarked start only the exact-widths mark is added', () => {
    const start: LayoutTree = { renderer: 'panes', root: split([leaf('calendar', 50, { id: 'a' }), leaf('list', 50, { id: 'b' })]) }
    const back = setShownAs(setShownAs(start, [0], 479, 'button'), [0], 479, 'block')
    expect(back).toEqual(start)
    expect(pointsOf(back)).toEqual([])
  })

  it('the same choice twice returns the same reference', () => {
    const start = fixture()
    expect(setShownAs(start, [0], 479, 'block')).toBe(start)
    const button = setShownAs(start, [0], 479, 'button')
    expect(setShownAs(button, [0], 479, 'button')).toBe(button)
    expect(setShownAs(button, [0], 356, 'button')).toBe(button)
  })
})
