/**
 * #5763 T1–T3 — « Largeur »: typing a percent changes the block and its neighbour as dragging
 * the line between them does, and no other block changes.
 *
 * Runs the real `layout-sizes` (`editAtWidth`), `layout-edit` (`applySizes`) and
 * `layout-responsive` (`resolveLayoutAtWidth`) code: a typed share is saved exactly as
 * `Layout.vue` saves it, and compared with a drag to the same spot by the widths each draws.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { clampShare, leafShareAt, sizesForShare } from '../layout-share'
import { applySizes } from '../layout-edit'
import { editAtWidth, pointsOf } from '../layout-sizes'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../layout-responsive'

const block = (id: string, minWidth?: number) => ({
  id, name: id, description: '', icon: '', component: 'TestBlock', ...(minWidth != null ? { minWidth } : {}),
})
const registry = {
  'a': block('a'),
  'b': block('b'),
  'c': block('c'),
  'loc': block('loc', 220),
  'chart': block('chart', 280),
  'cal': block('cal', 520),
  'bookings-filters': block('bookings-filters', 40),
} as unknown as CroutonLayoutBlockRegistry

const leaf = (blockId: string, defaultSize?: number): LayoutLeaf => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
const row = (children: LayoutNode[], defaultSize?: number): LayoutNode => ({ type: 'split', direction: 'horizontal', children, ...(defaultSize != null ? { defaultSize } : {}) })
const col = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
const NONE = { collapsed: [] as string[], buttons: [] as string[] }

const resolvedAt = (t: LayoutTree, w: number) => resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w)
/** The root split's drawn sizes at `w`. */
const sizesAt = (t: LayoutTree, w: number): number[] => {
  const r = resolvedAt(t, w).root
  return r.type === 'split' ? r.children.map(c => c.defaultSize ?? 100 / r.children.length) : []
}

/** Type `typed` into the field of the leaf at `path`, shown and edited at `w` — as `Layout.vue` saves it. */
function typeShare(t: LayoutTree, path: number[], w: number, typed: number, sets = NONE): LayoutTree {
  const shown = resolvedAt(t, w)
  const share = leafShareAt(shown.root, path, w, sets, registry)
  expect(share, 'the field is shown').not.toBeNull()
  const v = clampShare(share!, typed)
  return editAtWidth(t, w, view => ({ ...view, root: applySizes(view.root, share!.parentPath, sizesForShare(view.root, share!, v, sets)) }))
}
/** A drag at `w` that leaves the root split at `sizes`. */
const drag = (t: LayoutTree, w: number, sizes: number[]) =>
  editAtWidth(t, w, view => ({ ...view, root: applySizes(view.root, [], sizes) }))

const expectSizes = (got: number[], want: number[]) => {
  expect(got).toHaveLength(want.length)
  want.forEach((s, i) => expect(got[i]!).toBeCloseTo(s, 1))
}

describe('T1 — a typed share gives the same widths as a drag (#5763)', () => {
  it('50/50, the last one to 40 % at 1000 (the base): 60/40 at 1000 and at 600, no breakpoint', () => {
    const t = tree(row([leaf('a', 50), leaf('b', 50)]))
    const typed = typeShare(t, [1], 1000, 40)
    const dragged = drag(t, 1000, [60, 40])
    for (const w of [1000, 600]) {
      expectSizes(sizesAt(typed, w), [60, 40])
      expectSizes(sizesAt(typed, w), sizesAt(dragged, w))
    }
    expect(pointsOf(typed)).toEqual([])
  })

  it('50/50, the last one to 40 % at 700: 60/40 at 700, still 50/50 at 1000, breakpoint at 700', () => {
    const t = tree(row([leaf('a', 50), leaf('b', 50)]))
    const typed = typeShare(t, [1], 700, 40)
    const dragged = drag(t, 700, [60, 40])
    expectSizes(sizesAt(typed, 700), [60, 40])
    expectSizes(sizesAt(typed, 1000), [50, 50])
    expect(pointsOf(typed)).toEqual([700])
    expect(pointsOf(typed)).toEqual(pointsOf(dragged))
    for (const w of [1000, 700, 600]) expectSizes(sizesAt(typed, w), sizesAt(dragged, w))
  })

  it('three without a saved size, the middle one to 50 %: 33.3/50/16.7', () => {
    const t = tree(row([leaf('a'), leaf('b'), leaf('c')]))
    const typed = typeShare(t, [1], 1000, 50)
    expectSizes(sizesAt(typed, 1000), [100 / 3, 50, 100 / 6])
    expectSizes(sizesAt(typed, 1000), sizesAt(drag(t, 1000, [100 / 3, 50, 100 / 6]), 1000))
  })

  it('three without a saved size, the last one to 20 %: 33.3/46.7/20 (the neighbour is the previous one)', () => {
    const t = tree(row([leaf('a'), leaf('b'), leaf('c')]))
    const typed = typeShare(t, [2], 1000, 20)
    expectSizes(sizesAt(typed, 1000), [100 / 3, 140 / 3, 20])
  })

  it('40/30/30 with the middle one as a button, the last one to 60 %: 40/60 of the room, saved 28/30/42', () => {
    const t = tree(row([leaf('a', 40), leaf('b', 30), leaf('c', 30)]))
    const sets = { collapsed: [], buttons: ['b'] }
    const typed = typeShare(t, [2], 1000, 60, sets)
    expectSizes(sizesAt(typed, 1000), [28, 30, 42])
  })
})

describe('T2 — no field where a width means nothing (#5763)', () => {
  const at = (root: LayoutNode, path: number[], w = 1000, sets = NONE) => leafShareAt(root, path, w, sets, registry)

  it('a pane in a column, also when that column sits in a row', () => {
    expect(at(col([leaf('a'), leaf('b')]), [0])).toBeNull()
    expect(at(row([leaf('a'), col([leaf('b'), leaf('c')])]), [1, 0])).toBeNull()
  })
  it('a stacked row', () => {
    // 520 + 280 > 600: the row is drawn below each other.
    expect(at(row([leaf('cal'), leaf('chart')]), [0], 600)).toBeNull()
    expect(at(row([leaf('cal'), leaf('chart')]), [0], 1000)).not.toBeNull()
  })
  it('a button, a folded block', () => {
    expect(at(row([leaf('a'), leaf('b')]), [0], 1000, { collapsed: [], buttons: ['a'] })).toBeNull()
    expect(at(row([leaf('a'), leaf('b')]), [0], 1000, { collapsed: ['a'], buttons: [] })).toBeNull()
  })
  it('a layout of one block, a nested box', () => {
    expect(at(leaf('a'), [])).toBeNull()
    expect(at(row([leaf('a'), { type: 'nested', label: 'Saved', layout: tree(leaf('b')) }]), [1])).toBeNull()
  })
  it('no neighbour drawn as a pane', () => {
    expect(at(row([leaf('a'), leaf('b')]), [0], 1000, { collapsed: [], buttons: ['b'] })).toBeNull()
  })
  it('a folded neighbour that is also in `buttons` counts as a pane', () => {
    const share = at(row([leaf('a', 50), leaf('b', 50)]), [0], 1000, { collapsed: ['b'], buttons: ['b'] })
    expect(share).not.toBeNull()
    expect(share!.neighbour).toBe(1)
    expect(share!.value).toBe(50)
  })
})

describe('T3 — least and most (#5763)', () => {
  it('Locations 220 and Bookings chart 280 at 1000 px: 10 becomes 28, 95 becomes 78', () => {
    const share = leafShareAt(row([leaf('chart', 50), leaf('loc', 50)]), [0], 1000, NONE, registry)!
    // 280/1000 × 100 is 28.000000000000004 in floating point: still 28.
    expect(share.least).toBe(28)
    expect(share.most).toBe(78)
    expect(share.minPx).toBe(280)
    expect(clampShare(share, 10)).toBe(28)
    expect(clampShare(share, 95)).toBe(78)
  })

  it('a pair that cannot hold both leasts has no field', () => {
    // At 600: chart least 47, loc least 37, but the pair only holds 60.
    expect(leafShareAt(row([leaf('chart', 30), leaf('loc', 30), leaf('a', 40)]), [0], 600, NONE, registry)).toBeNull()
  })

  it('with a folded neighbour of the parent: the inner split is 600 px, so 47 and 63', () => {
    const root = row([leaf('bookings-filters', 40), row([leaf('loc', 50), leaf('chart', 50)], 60)])
    const share = leafShareAt(root, [1, 1], 1000, { collapsed: ['bookings-filters'], buttons: [] }, registry)!
    expect(share.least).toBe(47)
    expect(share.most).toBe(63)
    expect(clampShare(share, 10)).toBe(47)
    expect(clampShare(share, 95)).toBe(63)
  })

  // #5795: a row with a button is drawn with the splitter, so the value is kept at the least too.
  it('in a row with a button: shows 22 (its least, not the plain 14); typing 5 gives 22, the value already shown', () => {
    const root = row([leaf('loc', 10), leaf('bookings-filters', 30), leaf('chart', 60)])
    const sets = { collapsed: [], buttons: ['bookings-filters'] }
    const share = leafShareAt(root, [0], 1000, sets, registry)!
    expect(share.value).toBe(22)
    expect(share.least).toBe(22)
    expect(share.neighbour).toBe(2)
    expect(clampShare(share, 5)).toBe(share.value)
    // The percent stays a share of the panes: 30 typed gives the panes 30/70 of their 70.
    expectSizes(sizesForShare(root, share, 30, sets), [21, 30, 49])
  })
})
