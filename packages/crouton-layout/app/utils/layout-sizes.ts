/**
 * Big-to-small size editing (#5560) — the editor's rule on top of the saved
 * min-width format (`layout-responsive.ts`, unchanged).
 *
 * « Très large » (960) is the base. An edit at a size counts for that size and the
 * smaller sizes that had nothing of their own, per field: widths, folds, variants
 * and collapse style each follow their own chain. A bigger size is never touched.
 *
 * Internally every function works on "bands": the layout resolved at each band edge,
 * ascending from 0 — the four tiers for `editAtSize` / `sizesWithOwn` / `resetSize`, the
 * tree's own `layoutBands` for `rewriteUnchanged`, and the exact-width editor tree
 * (`toEditorBands`) for the points functions (#5577: `pointsOf`, `editAtWidth`,
 * `removePoint`, `movePoint`; a point `p` is a checkpoint `minWidth: p + 1`). The result
 * is written back in today's format — `tree.root` carries the smallest band's widths, and
 * a checkpoint holds only the fields that differ from the band below. No differences ⇒ no
 * `breakpoints` key. Every other key of the tree is kept.
 *
 * Pure (no Vue, no DOM).
 */
import type { LayoutBreakpoint, LayoutCollapseStyle, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { DEFAULT_COLLAPSE_STYLE } from '@fyit/crouton-core/app/types/layout'
import { ALL_TIERS, isSameShape, layoutBands, prepareTiers, resolveLayoutAtWidth, toEditorBands, type LayoutTier } from './layout-responsive'

/** The layout as one size draws it. */
export interface SizeView {
  root: LayoutNode
  collapsed: string[]
  variants: Record<string, string>
  collapseStyle?: LayoutCollapseStyle
}

export type SizeField = 'sizes' | 'collapsed' | 'variants' | 'collapseStyle'
const FIELDS: SizeField[] = ['sizes', 'collapsed', 'variants', 'collapseStyle']

/** One width band: the layout as drawn from `lo` up to the next band's `lo`. */
interface Band { lo: number, view: SizeView }

/** The widest width the points editor can put a point at (a point `p` = checkpoint `p + 1`). */
const MAX_POINT = 959
/** The narrowest point. */
const MIN_POINT = 320

/** A node's child nodes in plan order (split children, a nested node's sub-root). */
function planChildren(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  return node.type === 'nested' ? [node.layout.root] : []
}

/** Every pane id and block id under `root`, nested boxes included. */
function knownIds(root: LayoutNode): Set<string> {
  const ids = new Set<string>()
  const walk = (n: LayoutNode) => {
    if (n.type === 'leaf') [n.blockId, n.id].forEach(id => id && ids.add(id))
    planChildren(n).forEach(walk)
  }
  walk(root)
  return ids
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Per split, in plan order: its children's widths (`defaultSize ?? even share`), rounded to 0.1. */
function sizeList(root: LayoutNode): number[][] {
  const out: number[][] = []
  const walk = (n: LayoutNode) => {
    if (n.type === 'split') out.push(n.children.map(c => round1(c.defaultSize ?? 100 / n.children.length)))
    planChildren(n).forEach(walk)
  }
  walk(root)
  return out
}

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a)
  return ak.length === Object.keys(b).length && ak.every(k => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k])
}

function cleanCollapsed(list: string[], ids: Set<string>): string[] {
  return [...new Set(list.filter(id => ids.has(id)))]
}

function sameSet(a: string[], b: string[]): boolean {
  const sb = new Set(b)
  return a.length === sb.size && a.every(id => sb.has(id))
}

/** `view` without its collapse style, plus `style` when defined. */
function withStyle(view: SizeView, style: LayoutCollapseStyle | undefined): SizeView {
  const { collapseStyle: _c, ...rest } = view
  return style !== undefined ? { ...rest, collapseStyle: style } : rest
}

/** How each field compares, is copied between views, and is written into a checkpoint. */
interface FieldRule {
  same: (a: SizeView, b: SizeView, tree: LayoutTree) => boolean
  take: (view: SizeView, from: SizeView) => SizeView
  write: (bp: LayoutBreakpoint, v: SizeView, tree: LayoutTree) => void
}

const RULES: Record<SizeField, FieldRule> = {
  sizes: {
    same: (a, b) => JSON.stringify(sizeList(a.root)) === JSON.stringify(sizeList(b.root)),
    take: (view, from) => ({ ...view, root: from.root }),
    write: (bp, v, tree) => { bp.root = withSizes(tree.root, v.root) },
  },
  collapsed: {
    same: (a, b, tree) => {
      const ids = knownIds(tree.root)
      return sameSet(cleanCollapsed(a.collapsed, ids), cleanCollapsed(b.collapsed, ids))
    },
    take: (view, from) => ({ ...view, collapsed: [...from.collapsed] }),
    write: (bp, v, tree) => { bp.collapsed = cleanCollapsed(v.collapsed, knownIds(tree.root)) },
  },
  variants: {
    same: (a, b) => sameRecord(a.variants, b.variants),
    take: (view, from) => ({ ...view, variants: { ...from.variants } }),
    write: (bp, v) => { bp.variants = { ...v.variants } },
  },
  collapseStyle: {
    same: (a, b) => a.collapseStyle === b.collapseStyle,
    take: (view, from) => withStyle(view, from.collapseStyle),
    // The format cannot say "back to no style" above a size that has one: write the default.
    write: (bp, v) => { bp.collapseStyle = v.collapseStyle ?? DEFAULT_COLLAPSE_STYLE },
  },
}

/**
 * The one comparator (#5560): do two views agree on `field`? Widths compare per split
 * (never a JSON compare of nodes); folds as a set, ignoring ids that match no pane id
 * or block id in `tree`; variants ignoring key order; collapse style strictly.
 */
export function sameAt(a: SizeView, b: SizeView, field: SizeField, tree: LayoutTree): boolean {
  return RULES[field].same(a, b, tree)
}

/** The layout resolved at each edge in `edges` (ascending, starting with 0). */
function bandsAt(tree: LayoutTree, edges: readonly number[]): Band[] {
  const prepared = prepareTiers(tree)
  return edges.map((lo) => {
    const r = resolveLayoutAtWidth(prepared, lo)
    return { lo, view: withStyle({ root: r.root, collapsed: r.collapsed, variants: r.variants }, r.collapseStyle) }
  })
}

/** The layout resolved at each of its own bands (`layoutBands`: the four tiers, or a marked tree's exact edges). */
function bandsOf(tree: LayoutTree): Band[] {
  return bandsAt(tree, layoutBands(tree))
}

/** The layout resolved at each of the four sizes (the four-size editor's view). */
function viewsOf(tree: LayoutTree): Band[] {
  return bandsAt(tree, ALL_TIERS)
}

/** Does band `i` differ from band `i - 1` in any field? */
function differsFromBelow(tree: LayoutTree, bands: Band[], i: number): boolean {
  return FIELDS.some(f => !RULES[f].same(bands[i]!.view, bands[i - 1]!.view, tree))
}

/** `out` with `defaultSize` set to `size`, or without it when `size` is undefined. */
function withDefaultSize<T extends LayoutNode>(out: T, size: number | undefined): T {
  const copy = { ...out }
  if (size !== undefined) copy.defaultSize = size
  else delete copy.defaultSize
  return copy
}

/** The children / sub-root of `main`, each taking its size from the same spot in `sized`. */
function withChildSizes(main: LayoutNode, sized: LayoutNode): LayoutNode {
  if (main.type !== sized.type) return main
  if (main.type === 'split') return withSplitSizes(main, sized as typeof main)
  if (main.type === 'nested') return { ...main, layout: { ...main.layout, root: withSizes(main.layout.root, (sized as typeof main).layout.root) } }
  return main
}

function withSplitSizes(main: LayoutSplit, sized: LayoutSplit): LayoutSplit {
  return { ...main, children: main.children.map((c, i) => (sized.children[i] ? withSizes(c, sized.children[i]!) : c)) }
}

/**
 * A copy of `main` that takes only `defaultSize` from the same-shape `sized` node,
 * so `id` / `source` / `config` always come from the main root.
 */
function withSizes(main: LayoutNode, sized: LayoutNode): LayoutNode {
  return withDefaultSize(withChildSizes(main, sized), sized.defaultSize)
}

/** Narrow's checkpoint: only folds, variants or a collapse style (never a root). */
function baseCheckpoint(v: SizeView, tree: LayoutTree): LayoutBreakpoint {
  const bp: LayoutBreakpoint = { minWidth: 0 }
  const folded = cleanCollapsed(v.collapsed, knownIds(tree.root))
  if (folded.length) bp.collapsed = folded
  if (Object.keys(v.variants).length) bp.variants = { ...v.variants }
  if (v.collapseStyle !== undefined) bp.collapseStyle = v.collapseStyle
  return bp
}

/** The checkpoint at `lo`: only the fields where `v` differs from the band below. */
function bandCheckpoint(lo: number, v: SizeView, prev: SizeView, tree: LayoutTree): LayoutBreakpoint {
  const bp: LayoutBreakpoint = { minWidth: lo }
  FIELDS.filter(f => !RULES[f].same(v, prev, tree)).forEach(f => RULES[f].write(bp, v, tree))
  return bp
}

/**
 * `tree` with `root` and `breakpoints` (no key when there are none). The
 * `exactBreakpoints` mark stays while there are breakpoints and goes with the last one (#5584).
 */
function withBreakpoints(tree: LayoutTree, root: LayoutNode, breakpoints: LayoutBreakpoint[]): LayoutTree {
  const { breakpoints: _drop, exactBreakpoints: _mark, ...rest } = tree
  if (!breakpoints.length) return { ...rest, root }
  return tree.exactBreakpoints === true ? { ...rest, root, breakpoints, exactBreakpoints: true } : { ...rest, root, breakpoints }
}

/**
 * Write the bands back in the saved min-width format (see the file header): the band at
 * 0 gives the base checkpoint, every other band a checkpoint at its `lo` holding only the
 * fields that differ from the band below. Checkpoints that set nothing are dropped, so two
 * equal neighbouring bands become one.
 */
function writeBands(tree: LayoutTree, bands: Band[]): LayoutTree {
  const checkpoints = bands.map((b, i) => (i === 0
    ? baseCheckpoint(b.view, tree)
    : bandCheckpoint(b.lo, b.view, bands[i - 1]!.view, tree)))
  return withBreakpoints(tree, withSizes(tree.root, bands[0]!.view.root), checkpoints.filter(bp => Object.keys(bp).length > 1))
}

/** Carry one changed field down from band `i` while each band below equalled the one above it. */
function carryField(tree: LayoutTree, before: Band[], after: Band[], i: number, f: SizeField): void {
  for (let s = i - 1; s >= 0; s--) {
    if (!RULES[f].same(before[s]!.view, before[s + 1]!.view, tree)) return
    after[s] = { lo: after[s]!.lo, view: RULES[f].take(after[s]!.view, after[i]!.view) }
  }
}

/** `bands` after `edited` replaced the view of band `i`, carried down per field. */
function carryDown(tree: LayoutTree, before: Band[], i: number, edited: SizeView): Band[] {
  const after = before.slice()
  after[i] = { lo: before[i]!.lo, view: edited }
  FIELDS.filter(f => !RULES[f].same(before[i]!.view, edited, tree)).forEach(f => carryField(tree, before, after, i, f))
  return after
}

/**
 * Apply `edit` to the view at `tier`; each field it changed carries down to the smaller
 * sizes that followed `tier` for that field. Bigger sizes are never touched.
 */
export function editAtSize(tree: LayoutTree, tier: LayoutTier, edit: (view: SizeView) => SizeView): LayoutTree {
  const before = viewsOf(tree)
  const i = ALL_TIERS.indexOf(tier)
  return writeBands(tree, carryDown(tree, before, i, edit({ ...before[i]!.view })))
}

/** The sizes that differ from their next bigger size (960 never). */
export function sizesWithOwn(tree: LayoutTree): LayoutTier[] {
  const views = viewsOf(tree)
  return ALL_TIERS.filter((_t, i) => i < ALL_TIERS.length - 1 && differsFromBelow(tree, views, i + 1)) as LayoutTier[]
}

/** `tier` follows the next bigger size again, per field; smaller sizes that followed it go along. 960: no-op. */
export function resetSize(tree: LayoutTree, tier: LayoutTier): LayoutTree {
  const i = ALL_TIERS.indexOf(tier)
  if (i >= ALL_TIERS.length - 1) return tree
  const before = viewsOf(tree)
  const edited = FIELDS.reduce((v, f) => RULES[f].take(v, before[i + 1]!.view), { ...before[i]!.view })
  return writeBands(tree, carryDown(tree, before, i, edited))
}

/**
 * The same layout in the tidy form, on the tree's own bands: only real differences kept.
 * An unmarked tree keeps its four sizes; a marked one its exact edges and the mark. Changes no width.
 */
export function rewriteUnchanged(tree: LayoutTree): LayoutTree {
  return writeBands(tree, bandsOf(tree))
}

// --- Points (#5577) ------------------------------------------------------------------
//
// The points editor works on `toEditorBands(tree)`: always marked, edges at most 960. A
// point `p` is a band edge where something changes, saved as a checkpoint `minWidth: p + 1`
// — so `p` is the widest width still drawn like the band below.

/** `tree` carrying the exact-widths mark. */
const marked = (tree: LayoutTree): LayoutTree => ({ ...tree, exactBreakpoints: true })

/** The editor tree in tidy form: marked, and every edge above 0 is a point. */
function tidyEditorTree(tree: LayoutTree): LayoutTree {
  const t = marked(toEditorBands(tree))
  return writeBands(t, bandsOf(t))
}

/** The breakpoint points, ascending: `lo - 1` of each band that differs from the one below. Pure read. */
export function pointsOf(tree: LayoutTree): number[] {
  const bands = bandsOf(toEditorBands(tree))
  return bands.flatMap((b, i) => (i > 0 && differsFromBelow(tree, bands, i) ? [b.lo - 1] : []))
}

/**
 * Apply `edit` at one width. At 960 and wider it edits the widest band. Below 960 the edit
 * counts from `width` down to the point below: when `width` is not a point yet it becomes
 * one, so everything wider stays as it was. Each changed field carries down to the bands
 * that followed it, as in `editAtSize`. The result carries `exactBreakpoints` (gone again
 * when no breakpoints are left).
 */
export function editAtWidth(tree: LayoutTree, width: number, edit: (view: SizeView) => SizeView): LayoutTree {
  const t = marked(toEditorBands(tree))
  let bands = bandsOf(t)
  let i = bands.length - 1
  if (width <= MAX_POINT) {
    const w = Math.max(0, Math.round(width))
    i = bands.reduce((at, b, k) => (b.lo <= w ? k : at), 0)
    if (bands[i + 1]?.lo !== w + 1) bands = [...bands.slice(0, i + 1), { lo: w + 1, view: bands[i]!.view }, ...bands.slice(i + 1)]
  }
  return writeBands(t, carryDown(t, bands, i, edit({ ...bands[i]!.view })))
}

/** Remove point `p`: the band below takes every field of the band above (carried down). Not a point ⇒ same reference. */
export function removePoint(tree: LayoutTree, p: number): LayoutTree {
  if (!pointsOf(tree).includes(p)) return tree
  const t = tidyEditorTree(tree)
  const bands = bandsOf(t)
  const j = bands.findIndex(b => b.lo === p + 1)
  if (j < 1) return tree
  const edited = FIELDS.reduce((v, f) => RULES[f].take(v, bands[j]!.view), { ...bands[j - 1]!.view })
  return writeBands(t, carryDown(t, bands, j - 1, edited))
}

/** Where point `from` lands when moved to `to`: rounded, between its neighbours and 320–959. Not a point ⇒ `from`. */
function clampPoint(points: number[], from: number, to: number): number {
  const k = points.indexOf(from)
  if (k < 0) return from
  const lo = Math.max(MIN_POINT, (points[k - 1] ?? MIN_POINT - 1) + 1)
  const hi = Math.min(MAX_POINT, (points[k + 1] ?? MAX_POINT + 1) - 1)
  return Math.min(hi, Math.max(lo, Math.round(to)))
}

/**
 * Move point `from` to `to` (rounded), kept between its neighbour points and within
 * 320–959. Only the point's width changes; each band keeps what it draws. Returns the
 * new tree and the point it landed on. `from` not a point, or no move ⇒ same reference.
 */
export function movePoint(tree: LayoutTree, from: number, to: number): { tree: LayoutTree, point: number } {
  const point = clampPoint(pointsOf(tree), from, to)
  if (point === from) return { tree, point: from }
  const t = tidyEditorTree(tree)
  const bands = bandsOf(t).map(b => (b.lo === from + 1 ? { ...b, lo: point + 1 } : b))
  return { tree: writeBands(t, bands), point }
}

/** `bp` with `collapsed` / `variants` limited to ids in `ids` (absent fields stay absent). */
function pruneIds(bp: LayoutBreakpoint, ids: Set<string>): LayoutBreakpoint {
  const next = { ...bp }
  if (next.collapsed) next.collapsed = next.collapsed.filter(id => ids.has(id))
  if (next.variants) next.variants = Object.fromEntries(Object.entries(next.variants).filter(([id]) => ids.has(id)))
  return next
}

/** `bp` with `op` run on its root; the root is kept only when it still matches `newRoot`'s shape. */
function editCheckpointRoot(bp: LayoutBreakpoint, op: (root: LayoutNode) => LayoutNode | null, newRoot: LayoutNode): LayoutBreakpoint {
  const { root: cpRoot, ...rest } = bp
  const edited = cpRoot ? op(cpRoot) : null
  return edited && isSameShape(edited, newRoot) ? { ...rest, root: withSizes(newRoot, edited) } : rest
}

/** A checkpoint that still sets something. */
const setsSomething = (bp: LayoutBreakpoint) => Object.keys(bp).some(k => k !== 'minWidth' && k !== 'label')

/**
 * Run a structural edit (add, remove) on the main root AND on every checkpoint root of
 * the same shape, so per-size widths survive (#5560). A checkpoint root of another
 * shape is dropped (it is never drawn either). Afterwards every checkpoint's `collapsed`
 * and `variants` lose the ids that match no pane id or block id in the new root.
 * `sources` are not handled here. `null` when the edit emptied the layout. A marked tree
 * (`exactBreakpoints`, #5584) keeps its exact widths and the mark; the mark goes only
 * when no breakpoints are left.
 */
export function editEverySize(tree: LayoutTree, op: (root: LayoutNode) => LayoutNode | null): LayoutTree | null {
  const newRoot = op(tree.root)
  if (!newRoot) return null
  const ids = knownIds(newRoot)
  const breakpoints = (prepareTiers(tree).breakpoints ?? [])
    .map(bp => pruneIds(editCheckpointRoot(bp, op, newRoot), ids))
    .filter(setsSomething)
  return withBreakpoints(tree, newRoot, breakpoints)
}
