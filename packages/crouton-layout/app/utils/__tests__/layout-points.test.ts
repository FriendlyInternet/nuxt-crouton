/**
 * #5577 (8b-4 part 1) — the editing layer on exact breakpoint points. A point `p` is a
 * checkpoint `minWidth: p + 1`: everything up to and including `p` draws like the band
 * below. An edit at a width counts from that width down to the point below, never wider.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { layoutBands, normalizeCollapseStyle, prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'
import { applySizes, dropBlock, removeNode } from '../layout-edit'
import { editAtWidth, editEverySize, movePoint, pointsOf, removePoint, rewriteUnchanged, type SizeView } from '../layout-sizes'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const split = (children: LayoutNode[], sizes?: (number | undefined)[]): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes ? children.map((c, i) => (sizes[i] !== undefined ? { ...c, defaultSize: sizes[i] } : c)) : children,
})
const row = (sizes: number[]) => split([leaf('a'), leaf('b')], sizes)

const r1 = (n: number) => Math.round(n * 10) / 10
/** The root split's child widths drawn at `w`. */
const widthsAt = (tree: LayoutTree, w: number) => {
  const root = resolveLayoutAtWidth(prepareTiers(tree), w).root as LayoutSplit
  return root.children.map(c => r1(c.defaultSize ?? 100 / root.children.length))
}
const foldsAt = (tree: LayoutTree, w: number) => resolveLayoutAtWidth(prepareTiers(tree), w).collapsed.slice().sort()
const dragAt = (tree: LayoutTree, w: number, sizes: number[]) =>
  editAtWidth(tree, w, (v: SizeView) => ({ ...v, root: applySizes(v.root, [], sizes) }))
const foldAt = (tree: LayoutTree, w: number, id: string) =>
  editAtWidth(tree, w, v => ({ ...v, collapsed: v.collapsed.includes(id) ? v.collapsed.filter(x => x !== id) : [...v.collapsed, id] }))

const fresh: LayoutTree = { renderer: 'panes', root: split([leaf('a'), leaf('b')]) }
const s1 = dragAt(fresh, 1280, [60, 40])
const s2 = dragAt(s1, 850, [50, 50])
const s3 = dragAt(s2, 560, [40, 60])

describe('editAtWidth (T1)', () => {
  it('60/40 at 1280, 50/50 at 850, 40/60 at 560 each count only up to their own width', () => {
    expect(s1.breakpoints).toBeUndefined()
    expect(s1.exactBreakpoints).toBeUndefined()
    expect(widthsAt(s1, 400)).toEqual([60, 40])

    expect(widthsAt(s2, 850)).toEqual([50, 50])
    expect(widthsAt(s2, 851)).toEqual([60, 40])
    expect(widthsAt(s2, 320)).toEqual([50, 50])
    expect(pointsOf(s2)).toEqual([850])
    expect(s2.exactBreakpoints).toBe(true)

    expect(widthsAt(s3, 560)).toEqual([40, 60])
    expect(widthsAt(s3, 561)).toEqual([50, 50])
    expect(widthsAt(s3, 850)).toEqual([50, 50])
    expect(widthsAt(s3, 851)).toEqual([60, 40])
    expect(pointsOf(s3)).toEqual([560, 850])
  })
})

describe('an edit between two points (T2)', () => {
  it('30/70 at 850 changes 561–850 only', () => {
    const s4 = dragAt(s3, 850, [30, 70])
    expect(widthsAt(s4, 561)).toEqual([30, 70])
    expect(widthsAt(s4, 850)).toEqual([30, 70])
    expect(widthsAt(s4, 560)).toEqual([40, 60])
    expect(widthsAt(s4, 851)).toEqual([60, 40])
    expect(pointsOf(s4)).toEqual([560, 850])
  })

  it('T2b: one drag in steps 50 … 30, each counted from the tree before the drag, keeps 560 and both points', () => {
    let out = s3
    for (let a = 50; a >= 30; a--) {
      out = dragAt(s3, 850, [a, 100 - a])
      expect(widthsAt(out, 560), `step ${a}`).toEqual([40, 60])
      expect(widthsAt(out, 851), `step ${a}`).toEqual([60, 40])
    }
    expect(widthsAt(out, 700)).toEqual([30, 70])
    expect(pointsOf(out)).toEqual([560, 850])
  })
})

describe('per field (T3)', () => {
  it('folding b at 850 folds it at 560 too, keeps 560\'s widths, and leaves 851 alone', () => {
    const out = foldAt(s3, 850, 'b')
    expect(foldsAt(out, 850)).toEqual(['b'])
    expect(foldsAt(out, 560)).toEqual(['b'])
    expect(foldsAt(out, 320)).toEqual(['b'])
    expect(widthsAt(out, 560)).toEqual([40, 60])
    expect(foldsAt(out, 851)).toEqual([])
    expect(widthsAt(out, 851)).toEqual([60, 40])
  })
})

// --- T4: a fixed, seeded set of generated layouts, marked and unmarked ---------------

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
type Rand = () => number
function maybe<T, F = undefined>(r: Rand, p: number, make: () => T, fallback?: F): T | F {
  return r() < p ? make() : fallback as F
}
const pickOf = <T>(r: Rand, xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!
const randSize = (r: Rand) => Math.round(10 + r() * 80)

function genRoot(r: Rand): LayoutNode {
  const size = () => maybe(r, 0.75, () => randSize(r))
  const nestedBox = (): LayoutNode => ({ type: 'nested', label: 'N', layout: { renderer: 'panes', root: split([leaf('d'), leaf('e', { id: 'pe' })], [size(), size()]) } })
  const inner = maybe(r, 0.5, nestedBox, leaf('d'))
  return split([leaf('a', maybe(r, 0.5, () => ({ id: 'pa' }), {})), split([leaf('b'), leaf('c')], [size(), size()]), inner], [size(), size(), size()])
}

function resizedCopy(r: Rand, n: LayoutNode): LayoutNode {
  const sized = { ...n, ...maybe(r, 0.7, () => ({ defaultSize: randSize(r) }), {}) } as LayoutNode
  if (n.type === 'nested') return { ...sized, layout: { ...n.layout, root: resizedCopy(r, n.layout.root) } } as LayoutNode
  if (n.type === 'split') return { ...sized, children: n.children.map(c => resizedCopy(r, c)) } as LayoutNode
  return sized
}

const IDS = ['a', 'pa', 'b', 'c', 'd', 'pe', 'e', 'ghost']

/** Every pane id and block id under `n` (a fold on any other id draws nothing). */
function knownIds(n: LayoutNode, out = new Set<string>()): Set<string> {
  if (n.type === 'leaf') [n.blockId, n.id].forEach(id => id && out.add(id))
  if (n.type === 'split') n.children.forEach(c => knownIds(c, out))
  if (n.type === 'nested') knownIds(n.layout.root, out)
  return out
}

function genCheckpoint(r: Rand, w: number, root: LayoutNode): LayoutBreakpoint {
  const otherShape = () => split([leaf('x'), leaf('y')], [30, 70])
  const fields = {
    root: maybe(r, 0.45, () => maybe(r, 0.15, otherShape, resizedCopy(r, root))),
    collapsed: maybe(r, 0.5, () => IDS.filter(() => r() < 0.25)),
    variants: maybe(r, 0.25, () => ({ [pickOf(r, IDS)]: pickOf(r, ['cards', 'table']) })),
    collapseStyle: maybe(r, 0.2, () => pickOf(r, ['gutter-tabs', 'crt-power-down'] as const)),
  }
  return { minWidth: w, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) }
}

/** Odd seeds are marked (exact widths up to 960), even seeds unmarked (the four sizes). */
function genTree(seed: number): LayoutTree {
  const r = rng(seed)
  const root = genRoot(r)
  const isMarked = seed % 2 === 1
  const widths = isMarked ? [0, 375, 480, 561, 600, 720, 812, 851, 960] : [0, 375, 480, 600, 720, 812, 960, 1280]
  const bps = widths.filter(() => r() >= 0.55).map(w => genCheckpoint(r, w, root))
  return { renderer: 'panes', root, ...(bps.length ? { breakpoints: bps, ...(isMarked ? { exactBreakpoints: true as const } : {}) } : {}) }
}

/** Every split's widths in plan order. */
function sizeLists(n: LayoutNode, out: number[][] = []): number[][] {
  if (n.type === 'split') {
    out.push(n.children.map(c => r1(c.defaultSize ?? 100 / n.children.length)))
    n.children.forEach(c => sizeLists(c, out))
  }
  if (n.type === 'nested') sizeLists(n.layout.root, out)
  return out
}

/** What a width draws: widths per split, the folded panes, variants, collapse style. */
function drawnAt(tree: LayoutTree, w: number) {
  const r = resolveLayoutAtWidth(prepareTiers(tree), w)
  const known = knownIds(tree.root)
  return {
    sizes: sizeLists(r.root),
    folded: [...new Set(r.collapsed.filter(id => known.has(id)))].sort(),
    variants: Object.fromEntries(Object.entries(r.variants).sort()),
    collapseStyle: normalizeCollapseStyle(r.collapseStyle),
  }
}

/** Each edge, one below it and the middle of each band, plus a wide width. */
function probeWidths(...trees: LayoutTree[]): number[] {
  const edges = [...new Set(trees.flatMap(t => layoutBands(t)))].sort((a, b) => a - b)
  const mids = edges.map((e, i) => (i < edges.length - 1 ? Math.floor((e + edges[i + 1]!) / 2) : e + 100))
  return [...new Set([...edges, ...edges.map(e => e - 1).filter(e => e >= 0), ...mids, 1280])].sort((a, b) => a - b)
}

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1)

describe('no width changes unasked (T4)', () => {
  it('rewriteUnchanged draws every width as before and keeps the mark state', () => {
    for (const seed of SEEDS) {
      const tree = genTree(seed)
      const out = rewriteUnchanged(tree)
      for (const w of probeWidths(tree, out)) expect(drawnAt(out, w), `seed ${seed} at ${w}`).toEqual(drawnAt(tree, w))
      if (out.breakpoints) expect(out.exactBreakpoints, `seed ${seed} mark`).toBe(tree.exactBreakpoints)
      else expect(out.exactBreakpoints).toBeUndefined()
    }
  })

  it('keeps a marked 851 edge at 851', () => {
    const tree: LayoutTree = { renderer: 'panes', root: row([40, 60]), breakpoints: [{ minWidth: 851, root: row([60, 40]) }], exactBreakpoints: true }
    const out = rewriteUnchanged(tree)
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([851])
    expect(out.exactBreakpoints).toBe(true)
  })

  it('editAtWidth at a seeded width leaves every wider width as it was, and shows at that width', () => {
    for (const seed of SEEDS) {
      const tree = genTree(seed)
      const w = 320 + Math.floor(rng(seed * 7919)() * 640)
      const out = dragAt(tree, w, [20, 30, 50])
      for (const x of probeWidths(tree, out).concat([w + 1]).filter(x => x > w))
        expect(drawnAt(out, x), `seed ${seed} edit@${w} → ${x}`).toEqual(drawnAt(tree, x))
      expect(sizeLists(resolveLayoutAtWidth(prepareTiers(out), w).root)[0], `seed ${seed} at ${w}`).toEqual([20, 30, 50])
    }
  })
})

describe('removePoint and movePoint (T5)', () => {
  it('removing 850 makes 561 and wider 60/40; 560 stays 40/60', () => {
    const out = removePoint(s3, 850)
    expect(widthsAt(out, 561)).toEqual([60, 40])
    expect(widthsAt(out, 1280)).toEqual([60, 40])
    expect(widthsAt(out, 560)).toEqual([40, 60])
    expect(pointsOf(out)).toEqual([560])
    expect(removePoint(s3, 700)).toBe(s3)
  })

  it('moves 850 to 800, stops at the neighbour point and at 320, and a no-move is the same reference', () => {
    const moved = movePoint(s3, 850, 800)
    expect(moved.point).toBe(800)
    expect(widthsAt(moved.tree, 800)).toEqual([50, 50])
    expect(widthsAt(moved.tree, 801)).toEqual([60, 40])
    expect(pointsOf(moved.tree)).toEqual([560, 800])

    expect(movePoint(s3, 850, 400).point).toBe(561)
    const low = movePoint(s3, 560, 100)
    expect(low.point).toBe(320)
    expect(widthsAt(low.tree, 320)).toEqual([40, 60])
    expect(widthsAt(low.tree, 321)).toEqual([50, 50])

    const same = movePoint(s3, 850, 850)
    expect(same.tree).toBe(s3)
    expect(same.point).toBe(850)
    expect(movePoint(s3, 700, 650).tree).toBe(s3)
  })
})

describe('an unmarked layout (T6)', () => {
  const unmarked: LayoutTree = {
    renderer: 'panes',
    root: row([40, 60]),
    breakpoints: [{ minWidth: 480, root: row([50, 50]) }, { minWidth: 720, root: row([60, 40]) }],
  }
  const WIDTHS = [0, 479, 480, 719, 720, 959]

  it('pointsOf reads 479 / 719 and never changes the input', () => {
    const copy = JSON.parse(JSON.stringify(unmarked))
    expect(pointsOf(unmarked)).toEqual([479, 719])
    expect(unmarked).toEqual(copy)
  })

  it('the first edit at 1280 marks it, keeps 480 / 720 and draws the same', () => {
    const same = editAtWidth(unmarked, 1280, v => v)
    expect(same.exactBreakpoints).toBe(true)
    expect(same.breakpoints!.map(b => b.minWidth)).toEqual([480, 720])
    for (const w of WIDTHS) expect(widthsAt(same, w), `at ${w}`).toEqual(widthsAt(unmarked, w))

    const dragged = dragAt(unmarked, 1280, [70, 30])
    expect(dragged.breakpoints!.map(b => b.minWidth)).toEqual([480, 720])
    for (const w of [0, 479, 480, 719]) expect(widthsAt(dragged, w), `at ${w}`).toEqual(widthsAt(unmarked, w))
    expect(widthsAt(dragged, 720)).toEqual([70, 30])
    expect(widthsAt(dragged, 959)).toEqual([70, 30])
  })
})

describe('editEverySize keeps the points (T7)', () => {
  it('adding then removing a block keeps [560, 850] and the mark', () => {
    const added = editEverySize(s3, r => dropBlock(r, [1], 'c', 'bottom'))!
    expect(pointsOf(added)).toEqual([560, 850])
    expect(added.exactBreakpoints).toBe(true)
    const removed = editEverySize(added, r => removeNode(r, [1, 1]))!
    expect(pointsOf(removed)).toEqual([560, 850])
    expect(removed.exactBreakpoints).toBe(true)
    expect(widthsAt(removed, 560)).toEqual([40, 60])
    expect(widthsAt(removed, 700)).toEqual([50, 50])
    expect(widthsAt(removed, 851)).toEqual([60, 40])
  })
})

describe('a marked checkpoint above 960 counts as 960 (T8)', () => {
  const wide: LayoutTree = { renderer: 'panes', root: row([40, 60]), breakpoints: [{ minWidth: 1100, root: row([60, 40]) }], exactBreakpoints: true }

  it('pointsOf reads 959, and an edit at 1280 writes the widest band from 960', () => {
    expect(pointsOf(wide)).toEqual([959])
    const out = dragAt(wide, 1280, [70, 30])
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([960])
    expect(out.exactBreakpoints).toBe(true)
    expect(widthsAt(out, 959)).toEqual([40, 60])
    expect(widthsAt(out, 960)).toEqual([70, 30])
  })
})
