/**
 * Big-to-small size editing (#5560): an edit at one size counts for that size and the
 * smaller sizes without their own, per field, and never for a bigger size; rewriting a
 * saved layout never changes how any size looks.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { ALL_TIERS, planLayoutTiers, prepareTiers, resolveLayoutAtWidth, type LayoutTier } from '../layout-responsive'
import { applySizes, dropBlock, removeNode } from '../layout-edit'
import { editAtSize, editEverySize, resetSize, rewriteUnchanged, sizesWithOwn } from '../layout-sizes'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const split = (children: LayoutNode[], sizes?: (number | undefined)[]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes ? children.map((c, i) => (sizes[i] !== undefined ? { ...c, defaultSize: sizes[i] } : c)) : children,
})

/** Root split child widths at each size, as drawn. */
function widths(tree: LayoutTree): Record<LayoutTier, number[]> {
  const plan = planLayoutTiers(tree)
  const entry = plan.sizes.get('')!
  return Object.fromEntries(ALL_TIERS.map(t => [t, entry[t]!.map(n => Math.round(n * 10) / 10)])) as Record<LayoutTier, number[]>
}
const foldsAt = (tree: LayoutTree, t: LayoutTier) => resolveLayoutAtWidth(prepareTiers(tree), t).collapsed.slice().sort()
const drag = (tree: LayoutTree, tier: LayoutTier, sizes: number[]) =>
  editAtSize(tree, tier, v => ({ ...v, root: applySizes(v.root, [], sizes) }))
const fold = (tree: LayoutTree, tier: LayoutTier, id: string) =>
  editAtSize(tree, tier, v => ({ ...v, collapsed: v.collapsed.includes(id) ? v.collapsed.filter(x => x !== id) : [...v.collapsed, id] }))

const sizeless: LayoutTree = { renderer: 'panes', root: split([leaf('a'), leaf('b')]) }

describe('editAtSize (T1)', () => {
  it('70/30 at 960 is the base; 60/40 at 480 stays below 720; 80/20 at 960 leaves 0/480 alone', () => {
    const s1 = drag(sizeless, 960, [70, 30])
    expect(widths(s1)).toEqual({ 0: [70, 30], 480: [70, 30], 720: [70, 30], 960: [70, 30] })
    expect(s1.breakpoints).toBeUndefined()

    const s2 = drag(s1, 480, [60, 40])
    expect(widths(s2)).toEqual({ 0: [60, 40], 480: [60, 40], 720: [70, 30], 960: [70, 30] })
    expect(s2.breakpoints!.map(b => b.minWidth)).toEqual([720])

    const s3 = drag(s2, 960, [80, 20])
    expect(widths(s3)).toEqual({ 0: [60, 40], 480: [60, 40], 720: [80, 20], 960: [80, 20] })
  })

  it('keeps every other key of the tree', () => {
    const tree: LayoutTree = { ...sizeless, foldedOpen: 'page', sources: { s: { options: { x: 1 } } } }
    const out = drag(tree, 960, [70, 30])
    expect(out.foldedOpen).toBe('page')
    expect(out.sources).toEqual(tree.sources)
  })
})

// --- T2: a fixed, seeded set of generated layouts ------------------------------------

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STYLES = ['gutter-tabs', 'crt-power-down'] as const

type Rand = () => number
/** `make()` with probability `p`, else `fallback`. */
function maybe<T, F = undefined>(r: Rand, p: number, make: () => T, fallback?: F): T | F {
  return r() < p ? make() : fallback as F
}
const pickOf = <T>(r: Rand, xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!
const randSize = (r: Rand) => Math.round(10 + r() * 80)

/** The main root: a, a nested split of b/c, and d (or a nested box d/e). Some sizes missing. */
function genRoot(r: Rand): LayoutNode {
  const size = () => maybe(r, 0.75, () => randSize(r))
  const a = leaf('a', maybe(r, 0.5, () => ({ id: 'pa' }), {}))
  const b = leaf('b', maybe(r, 0.5, () => ({ source: 'bookings' }), {}))
  const nestedBox = (): LayoutNode => ({ type: 'nested', label: 'N', layout: { renderer: 'panes', root: split([leaf('d'), leaf('e', { id: 'pe' })], [size(), size()]) } })
  const inner = maybe(r, 0.5, nestedBox, leaf('d'))
  return split([a, split([b, leaf('c')], [size(), size()]), inner], [size(), size(), size()])
}

/** A same-shape copy of `n` with random sizes on most nodes. */
function resizedCopy(r: Rand, n: LayoutNode): LayoutNode {
  const sized = { ...n, ...maybe(r, 0.7, () => ({ defaultSize: randSize(r) }), {}) } as LayoutNode
  if (n.type === 'nested') return { ...sized, layout: { ...n.layout, root: resizedCopy(r, n.layout.root) } } as LayoutNode
  if (n.type === 'split') return { ...sized, children: n.children.map(c => resizedCopy(r, c)) } as LayoutNode
  return sized
}

const IDS = ['a', 'pa', 'b', 'c', 'd', 'pe', 'e', 'ghost']

/** One random checkpoint at `w`: maybe a root (sometimes of another shape), folds, variants, style. */
function genCheckpoint(r: Rand, w: number, root: LayoutNode): LayoutBreakpoint {
  const otherShape = () => split([leaf('x'), leaf('y')], [30, 70])
  const bpRoot = maybe(r, 0.45, () => maybe(r, 0.15, otherShape, resizedCopy(r, root)))
  const fields = {
    root: bpRoot,
    collapsed: maybe(r, 0.5, () => IDS.filter(() => r() < 0.25)),
    variants: maybe(r, 0.25, () => ({ [pickOf(r, IDS)]: pickOf(r, ['cards', 'table']) })),
    collapseStyle: maybe(r, 0.2, () => pickOf(r, STYLES)),
  }
  return { minWidth: w, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) }
}

function genTree(seed: number): LayoutTree {
  const r = rng(seed)
  const root = genRoot(r)
  const bps = [0, 375, 480, 600, 720, 812, 960, 1280]
    .filter(() => r() >= 0.55)
    .map(w => genCheckpoint(r, w, root))
  return { renderer: 'panes', root, ...(bps.length ? { breakpoints: bps } : {}) }
}

/** What each size draws: widths per split, the folded panes, collapse style. */
function drawnAt(tree: LayoutTree, t: LayoutTier) {
  const plan = planLayoutTiers(tree)
  return {
    sizes: [...plan.sizes.entries()].map(([k, v]) => [k, v[t]!.map(n => Math.round(n * 10) / 10)]),
    folded: plan.folds.filter(f => f.tiers.includes(t)).map(f => f.key),
    collapseStyle: plan.collapseStyle[t],
  }
}
const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1)

describe('rewrite and edits never change another size (T2)', () => {
  it('an unchanged rewrite draws every size exactly as before', () => {
    for (const seed of SEEDS) {
      const tree = genTree(seed)
      const out = rewriteUnchanged(tree)
      for (const t of ALL_TIERS) expect(drawnAt(out, t), `seed ${seed} tier ${t}`).toEqual(drawnAt(tree, t))
    }
  })

  it('an edit at each size leaves every bigger size as it was, and shows at that size', () => {
    for (const seed of SEEDS) {
      const tree = genTree(seed)
      for (const tier of ALL_TIERS) {
        const resized = drag(tree, tier, [20, 30, 50])
        const folded = fold(tree, tier, 'c')
        for (const t of ALL_TIERS.filter(x => x > tier)) {
          expect(drawnAt(resized, t), `seed ${seed} drag@${tier} → ${t}`).toEqual(drawnAt(tree, t))
          expect(drawnAt(folded, t), `seed ${seed} fold@${tier} → ${t}`).toEqual(drawnAt(tree, t))
        }
        expect(widths(resized)[tier]).toEqual([20, 30, 50])
        expect(foldsAt(folded, tier).includes('c')).toBe(!foldsAt(tree, tier).includes('c'))
      }
    }
  })
})

describe('sizesWithOwn and resetSize (T3)', () => {
  it('after 60/40 at 480 only 480 has its own; resetting it gives 70/30 everywhere and no breakpoints', () => {
    const s2 = drag(drag(sizeless, 960, [70, 30]), 480, [60, 40])
    expect(sizesWithOwn(s2)).toEqual([480])
    const reset = resetSize(s2, 480)
    expect(widths(reset)).toEqual({ 0: [70, 30], 480: [70, 30], 720: [70, 30], 960: [70, 30] })
    expect(reset.breakpoints).toBeUndefined()
    expect(sizesWithOwn(reset)).toEqual([])
  })

  it('fold then unfold at 0 leaves no breakpoints, also when the leaf has a source', () => {
    for (const base of [sizeless, { renderer: 'panes', root: split([leaf('a', { source: 'bookings' }), leaf('b')]) } as LayoutTree]) {
      const folded = fold(base, 0, 'a')
      expect(sizesWithOwn(folded)).toEqual([0])
      const back = fold(folded, 0, 'a')
      expect(back.breakpoints).toBeUndefined()
      expect(back).toEqual(base)
    }
  })

  it('reset on 960 changes nothing', () => {
    const s1 = drag(sizeless, 960, [70, 30])
    expect(resetSize(s1, 960)).toBe(s1)
  })
})

describe('editEverySize (T4)', () => {
  // Own widths at 480 (60/20/20) and at 960 (20/40/40); main 40/30/30 at 0.
  const three = split([leaf('a'), leaf('b'), leaf('c')], [40, 30, 30])
  const withOwn: LayoutTree = {
    renderer: 'panes',
    root: three,
    breakpoints: [
      { minWidth: 480, root: split([leaf('a'), leaf('b'), leaf('c')], [60, 20, 20]) },
      { minWidth: 720, root: split([leaf('a'), leaf('b'), leaf('c')], [40, 30, 30]) },
      { minWidth: 960, root: split([leaf('a'), leaf('b'), leaf('c')], [20, 40, 40]), collapsed: ['c'] },
    ],
  }

  it('removing a block keeps both sizes\' widths for the blocks that stay', () => {
    const out = editEverySize(withOwn, r => removeNode(r, [1]))!
    expect(out.root).toEqual(removeNode(three, [1]))
    const w = widths(out)
    expect(w[480]).toEqual([75, 25])
    expect(w[960]).toEqual([33.3, 66.7])
    expect(w[0]).toEqual([57.1, 42.9])
  })

  it('adding a block keeps both sizes\' widths and draws a root at 480 and 960', () => {
    const out = editEverySize(withOwn, r => dropBlock(r, [2], 'd', 'bottom'))!
    const prepared = prepareTiers(out)
    expect(prepared.breakpoints!.filter(b => b.root).map(b => b.minWidth)).toEqual([480, 720, 960])
    const w = widths(out)
    expect(w[480]).toEqual([60, 20, 20])
    expect(w[960]).toEqual([20, 40, 40])
  })

  it('removing a folded block leaves no id in any collapsed; an id another pane uses stays', () => {
    const out = editEverySize(withOwn, r => removeNode(r, [2]))!
    for (const bp of out.breakpoints ?? []) expect(bp.collapsed ?? []).not.toContain('c')

    const twice: LayoutTree = { renderer: 'panes', root: split([leaf('a'), leaf('c'), leaf('c')]), breakpoints: [{ minWidth: 0, collapsed: ['c'], variants: { c: 'cards' } }] }
    const kept = editEverySize(twice, r => removeNode(r, [2]))!
    expect(kept.breakpoints![0]!.collapsed).toEqual(['c'])
    expect(kept.breakpoints![0]!.variants).toEqual({ c: 'cards' })
  })

  it('drops a checkpoint root of another shape, and returns null when the layout empties', () => {
    const tree: LayoutTree = { renderer: 'panes', root: split([leaf('a'), leaf('b')]), breakpoints: [{ minWidth: 720, root: split([leaf('x'), leaf('y')]) }] }
    const out = editEverySize(tree, r => removeNode(r, [1]))!
    expect(out.breakpoints).toBeUndefined()
    expect(editEverySize({ renderer: 'panes', root: leaf('a') }, r => removeNode(r, []))).toBeNull()
  })
})

describe('per field (T5)', () => {
  it('fold at 0, then a page-editor drag on tree.root reaches all four sizes', () => {
    const folded = fold(sizeless, 0, 'b')
    const dragged: LayoutTree = { ...folded, root: applySizes(folded.root, [], [65, 35]) }
    expect(widths(dragged)).toEqual({ 0: [65, 35], 480: [65, 35], 720: [65, 35], 960: [65, 35] })
  })

  it('fold at 0, then a drag at 960 → 0 gets the new widths and stays folded', () => {
    const out = drag(fold(sizeless, 0, 'b'), 960, [65, 35])
    expect(widths(out)[0]).toEqual([65, 35])
    expect(foldsAt(out, 0)).toEqual(['b'])
    expect(foldsAt(out, 480)).toEqual([])
  })
})
