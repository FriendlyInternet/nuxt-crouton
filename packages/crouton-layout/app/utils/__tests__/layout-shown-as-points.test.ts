/**
 * #5735 T3 — a « Bloc / Bouton » choice follows the width rules of a drag: it counts from
 * the edit width down to the next point, carries down to bands without their own
 * `buttons`, and never touches anything wider.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'
import { editAtWidth, pointsOf, setShownAs, type SizeView } from '../layout-sizes'

const leaf = (blockId: string, id: string): LayoutLeaf => ({ type: 'leaf', blockId, id })
const split = (children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })
const base: LayoutTree = { renderer: 'panes', root: split([leaf('calendar', 'a'), leaf('list', 'b'), leaf('chart', 'c')]) }

const buttonsAt = (tree: LayoutTree, w: number) => resolveLayoutAtWidth(prepareTiers(tree), w).buttons.slice().sort()
const sized = (sizes: number[]) => (v: SizeView): SizeView => ({
  ...v,
  root: { ...(v.root as LayoutSplit), children: (v.root as LayoutSplit).children.map((c, i) => ({ ...c, defaultSize: sizes[i] })) },
})

/** Points at 479 and 719 from widths only (no band has its own `buttons`). */
const twoPoints = () => editAtWidth(editAtWidth(base, 719, sized([20, 40, 40])), 479, sized([10, 45, 45]))

describe('setShownAs follows the width rules (T3)', () => {
  it('a choice at 719 carries down to 356–479 when 479 has no buttons of its own', () => {
    const start = twoPoints()
    expect(pointsOf(start)).toEqual([479, 719])
    const t = setShownAs(start, [1], 719, 'button')
    expect(buttonsAt(t, 356)).toEqual(['b'])
    expect(buttonsAt(t, 479)).toEqual(['b'])
    expect(buttonsAt(t, 600)).toEqual(['b'])
    expect(buttonsAt(t, 720)).toEqual([])
    expect(pointsOf(t)).toEqual([479, 719])
  })

  it('a choice at 719 leaves 356–479 alone when 479 has its own buttons', () => {
    const own = setShownAs(twoPoints(), [2], 479, 'button')
    expect(buttonsAt(own, 479)).toEqual(['c'])
    const t = setShownAs(own, [1], 719, 'button')
    expect(buttonsAt(t, 356)).toEqual(['c'])
    expect(buttonsAt(t, 479)).toEqual(['c'])
    expect(buttonsAt(t, 600)).toEqual(['b'])
    expect(buttonsAt(t, 720)).toEqual([])
  })

  it('a choice at 960 counts at every width without its own buttons', () => {
    const own = setShownAs(twoPoints(), [2], 479, 'button')
    const t = setShownAs(own, [0], 960, 'button')
    expect(buttonsAt(t, 1200)).toEqual(['a'])
    expect(buttonsAt(t, 960)).toEqual(['a'])
    expect(buttonsAt(t, 600)).toEqual(['a'])
    // 479 has its own list: untouched.
    expect(buttonsAt(t, 356)).toEqual(['c'])
  })

  it('a choice below 960 on a width that is not a point makes it one', () => {
    const t = setShownAs(base, [0], 600, 'button')
    expect(pointsOf(t)).toEqual([600])
    expect(buttonsAt(t, 600)).toEqual(['a'])
    expect(buttonsAt(t, 601)).toEqual([])
  })
})
