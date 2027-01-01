/**
 * Big-to-small editing (#5560, exact widths #5577) — the editor's rule on top of the
 * saved min-width format (`layout-responsive.ts`, unchanged).
 *
 * 960 and wider is the base. An edit at a width counts from that width down to the next
 * smaller point, and for the smaller bands that had nothing of their own, per field:
 * widths, folds, buttons, variants and collapse style each follow their own chain. Anything wider
 * is never touched.
 *
 * Internally every function works on "bands": the layout resolved at each band edge,
 * ascending from 0 — the tree's own `layoutBands` for `rewriteUnchanged`, and the
 * exact-width editor tree (`toEditorBands`) for the points functions (`pointsOf`,
 * `editAtWidth`, `removePoint`, `movePoint`; a point `p` is a checkpoint `minWidth: p + 1`). The result
 * is written back in today's format — `tree.root` carries the smallest band's widths, and
 * a checkpoint holds only the fields that differ from the band below. No differences ⇒ no
 * `breakpoints` key. Every other key of the tree is kept.
 *
 * Pure (no Vue, no DOM).
 */
import type { LayoutBreakpoint, LayoutCollapseStyle, LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { DEFAULT_COLLAPSE_STYLE } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, isLeafCollapsed, isSameShape, isSubtreeButtons, layoutBands, prepareTiers, resolveLayoutAtWidth, toEditorBands } from './layout-responsive'
import { applySizes, getNode, replaceAt, type NodePath } from './layout-edit'

/** The layout as one size draws it. */
export interface SizeView {
  root: LayoutNode
  collapsed: string[]
  /** Pane ids or block ids drawn as a button (#5675); follows the `collapsed` rules. */
  buttons: string[]
  variants: Record<string, string>
  collapseStyle?: LayoutCollapseStyle
}

export type SizeField = 'sizes' | 'collapsed' | 'buttons' | 'variants' | 'collapseStyle'
const FIELDS: SizeField[] = ['sizes', 'collapsed', 'buttons', 'variants', 'collapseStyle']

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
  // #5675: buttons follow exactly the `collapsed` rules (a set of pane / block ids).
  buttons: {
    same: (a, b, tree) => {
      const ids = knownIds(tree.root)
      return sameSet(cleanCollapsed(a.buttons, ids), cleanCollapsed(b.buttons, ids))
    },
    take: (view, from) => ({ ...view, buttons: [...from.buttons] }),
    write: (bp, v, tree) => { bp.buttons = cleanCollapsed(v.buttons, knownIds(tree.root)) },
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
    return { lo, view: withStyle({ root: r.root, collapsed: r.collapsed, buttons: r.buttons, variants: r.variants }, r.collapseStyle) }
  })
}

/** The layout resolved at each of its own bands (`layoutBands`: the four tiers, or a marked tree's exact edges). */
function bandsOf(tree: LayoutTree): Band[] {
  return bandsAt(tree, layoutBands(tree))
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

/** Narrow's checkpoint: only folds, buttons, variants or a collapse style (never a root). */
function baseCheckpoint(v: SizeView, tree: LayoutTree): LayoutBreakpoint {
  const ids = knownIds(tree.root)
  return {
    minWidth: 0,
    ...nonEmptyIds('collapsed', v.collapsed, ids),
    ...nonEmptyIds('buttons', v.buttons, ids),
    ...(Object.keys(v.variants).length ? { variants: { ...v.variants } } : {}),
    ...(v.collapseStyle !== undefined ? { collapseStyle: v.collapseStyle } : {}),
  }
}

/** `{ [key]: ids }` with only known ids, or nothing when none are left. */
function nonEmptyIds(key: 'collapsed' | 'buttons', list: string[], ids: Set<string>): Partial<LayoutBreakpoint> {
  const clean = cleanCollapsed(list, ids)
  return clean.length ? { [key]: clean } : {}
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
 * that followed it for that field. The result carries `exactBreakpoints` (gone again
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

/** `bp` with `collapsed` / `buttons` / `variants` limited to ids in `ids` (absent fields stay absent). */
function pruneIds(bp: LayoutBreakpoint, ids: Set<string>): LayoutBreakpoint {
  const next = { ...bp }
  if (next.collapsed) next.collapsed = next.collapsed.filter(id => ids.has(id))
  if (next.buttons) next.buttons = next.buttons.filter(id => ids.has(id))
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
 * shape is dropped (it is never drawn either). Afterwards every checkpoint's `collapsed`,
 * `buttons` and `variants` lose the ids that match no pane id or block id in the new root.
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

// --- Block or button (#5735) ---------------------------------------------------------

/** Every leaf under `root` in plan order (nested boxes included). */
function leavesInOrder(root: LayoutNode): LayoutLeaf[] {
  const out: LayoutLeaf[] = []
  const walk = (n: LayoutNode) => {
    if (n.type === 'leaf') out.push(n)
    planChildren(n).forEach(walk)
  }
  walk(root)
  return out
}

/** A copy of `root` where leaf `k` (plan order) takes the id `ids.get(k)`, when there is one. */
function withLeafIds(root: LayoutNode, ids: Map<number, string>): LayoutNode {
  let k = 0
  const walk = (n: LayoutNode): LayoutNode => (n.type === 'leaf' ? withId(n, ids.get(k++)) : mapPlanChildren(n, walk))
  return walk(root)
}

/** `leaf` with `id`, or `leaf` itself when there is none. */
const withId = (leaf: LayoutLeaf, id: string | undefined): LayoutLeaf => (id ? { ...leaf, id } : leaf)

/** A copy of `n` with `fn` run on each of its plan children (split children, a nested sub-root). */
function mapPlanChildren(n: LayoutNode, fn: (c: LayoutNode) => LayoutNode): LayoutNode {
  if (n.type === 'split') return { ...n, children: n.children.map(fn) }
  return n.type === 'nested' ? { ...n, layout: { ...n.layout, root: fn(n.layout.root) } } : n
}

const randomPaneId = () => 'p' + Math.random().toString(36).slice(2, 10)

/** A made id that no id in `known` uses; it joins `known`. */
function uniqueId(known: Set<string>, makeId: () => string): string {
  let id = makeId()
  while (known.has(id)) id = makeId()
  known.add(id)
  return id
}

/**
 * The leaf at the plan path `path` (#5832): a split's child index, step `0` for a nested
 * box's root. Null when the path doesn't exist or doesn't end on a leaf. On split-only
 * paths this is `getNode`, which stops at a nested box.
 */
function leafAt(root: LayoutNode, path: NodePath): LayoutLeaf | null {
  const node = path.reduce<LayoutNode | undefined>((n, i) => n && planChildren(n)[i], root)
  return asLeaf(node)
}

const asLeaf = (node: LayoutNode | undefined): LayoutLeaf | null => (node?.type === 'leaf' ? node : null)

/** Is `leaf` already drawn that way at the width `r` resolves (not folded, and block / button)? */
function isShownAs(leaf: LayoutLeaf, r: { collapsed: string[], buttons: string[] }, as: 'block' | 'button'): boolean {
  const c = new Set(r.collapsed)
  return !isLeafCollapsed(leaf, c) && isLeafButton(leaf, new Set(r.buttons), c) === (as === 'button')
}

/** Does `buttons` or `collapsed` name `blockId` (so every copy of that block)? */
function namesBlockId(blockId: string, r: { collapsed: string[], buttons: string[] }): boolean {
  return r.buttons.includes(blockId) || r.collapsed.includes(blockId)
}

/**
 * The leaves (plan-order index) that need a fresh pane id: the tapped one, and — when a list
 * names its block id — the other copies of that block. Leaves with an id are skipped.
 */
function leavesNeedingId(leaves: LayoutLeaf[], tapped: number, namesBlock: boolean): number[] {
  const blockId = leaves[tapped]!.blockId
  const wanted = (l: LayoutLeaf, k: number) => k === tapped || (namesBlock && l.blockId === blockId)
  return leaves.flatMap((l, k) => (!l.id && wanted(l, k) ? [k] : []))
}

/** The pane ids of the other copies of the tapped leaf's block. */
function copyIds(leaves: LayoutLeaf[], tapped: number, paneId: (k: number) => string | undefined): string[] {
  const blockId = leaves[tapped]!.blockId
  return leaves
    .map((l, k) => (k !== tapped && l.blockId === blockId ? paneId(k) : undefined))
    .filter((id): id is string => !!id)
}

/** `v` with the pane `own` out of `collapsed` and in / out of `buttons`; a block id gives way to `copies`. */
function withShownAs(v: SizeView, blockId: string, own: string, copies: string[], as: 'block' | 'button'): SizeView {
  const collapsed = swapBlockId(v.collapsed, blockId, copies).filter(id => id !== own)
  const swapped = swapBlockId(v.buttons, blockId, copies).filter(id => id !== own)
  return { ...v, collapsed, buttons: as === 'button' ? [...swapped, own] : swapped }
}

/** `list` without `blockId`, plus `copies` in its place when it named `blockId`. */
function swapBlockId(list: string[], blockId: string, copies: string[]): string[] {
  if (!list.includes(blockId)) return list
  return [...new Set([...list.filter(id => id !== blockId), ...copies])]
}

/**
 * Show the leaf at `path` as a block or as a button at `width` (#5735). The lists name it by
 * its pane id: a leaf without one gets a fresh id (no pane id or block id in the tree uses it),
 * set at every size at once (`editEverySize`), so the widths saved per size survive. When a
 * list names its block id at that width, the other copies get an id too and take that entry's
 * place there, so they stay as they were. Then `editAtWidth` adds / removes the pane id in
 * `buttons` and takes it out of `collapsed` (folded wins over a button, #5675). Already shown
 * that way (or not a leaf) ⇒ same reference.
 */
export function setShownAs(
  tree: LayoutTree,
  path: NodePath,
  width: number,
  as: 'block' | 'button',
  makeId: () => string = randomPaneId,
): LayoutTree {
  const leaf = leafAt(tree.root, path)
  if (!leaf) return tree
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), width)
  if (isShownAs(leaf, r, as)) return tree

  const leaves = leavesInOrder(tree.root)
  const tapped = leaves.indexOf(leaf)
  const namesBlock = namesBlockId(leaf.blockId, r)
  const known = knownIds(tree.root)
  const ids = new Map(leavesNeedingId(leaves, tapped, namesBlock).map(k => [k, uniqueId(known, makeId)] as const))
  const t1 = ids.size ? editEverySize(tree, root => withLeafIds(root, ids))! : tree

  const paneId = (k: number) => ids.get(k) ?? leaves[k]!.id
  const copies = copyIds(leaves, tapped, paneId)
  return editAtWidth(t1, width, v => withShownAs(v, leaf.blockId, paneId(tapped)!, copies, as))
}

/** The leaves under `root` in plan order, not entering nested boxes (a saved block inside stays whole). */
function ownLeaves(root: LayoutNode): LayoutLeaf[] {
  if (root.type === 'leaf') return [root]
  return root.type === 'split' ? root.children.flatMap(ownLeaves) : []
}

/** A copy of `root` where own leaf `k` (see `ownLeaves`) takes `ids[k]`, or loses its id when that is undefined. */
function withOwnLeafIds(root: LayoutNode, ids: (string | undefined)[]): LayoutNode {
  let k = 0
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.type === 'split') return { ...n, children: n.children.map(walk) }
    if (n.type !== 'leaf') return n
    const { id: _drop, ...rest } = n
    const id = ids[k++]
    return id ? { ...rest, id } : rest
  }
  return walk(root)
}

/** `node`'s outer size fields only. */
function outerSize(node: LayoutNode): { defaultSize?: number, minSize?: number } {
  return {
    ...(node.defaultSize !== undefined ? { defaultSize: node.defaultSize } : {}),
    ...(node.minSize !== undefined ? { minSize: node.minSize } : {}),
  }
}

/** Every id a breakpoint names in `buttons`, `collapsed` or as a `variants` key. */
function namedIds(breakpoints: LayoutBreakpoint[]): Set<string> {
  return new Set(breakpoints.flatMap(bp => [...(bp.buttons ?? []), ...(bp.collapsed ?? []), ...Object.keys(bp.variants ?? {})]))
}

/** `list` with each `old` id of `fresh` followed by its new id. */
function listWithFresh(list: string[], fresh: Map<string, string>): string[] {
  return list.flatMap(id => [id, ...[fresh.get(id)].filter((x): x is string => !!x)])
}

/** `variants` where each `old` key of `fresh` also sets its new id to the same variant. */
function variantsWithFresh(variants: Record<string, string>, fresh: Map<string, string>): Record<string, string> {
  const added = [...fresh].filter(([old]) => old in variants).map(([old, id]) => [id, variants[old]!] as const)
  return { ...variants, ...Object.fromEntries(added) }
}

/** `bp` where every list naming an `old` id of `fresh` also names its new id (next to it). */
function withFreshIds(bp: LayoutBreakpoint, fresh: Map<string, string>): LayoutBreakpoint {
  const next = { ...bp }
  for (const key of ['buttons', 'collapsed'] as const) {
    const list = next[key]
    if (list) next[key] = listWithFresh(list, fresh)
  }
  if (next.variants) next.variants = variantsWithFresh(next.variants, fresh)
  return next
}

/** `tree` with `withFreshIds` run on every breakpoint (same reference when nothing is fresh). */
function treeWithFreshIds(tree: LayoutTree, fresh: Map<string, string>): LayoutTree {
  if (!fresh.size || !tree.breakpoints) return tree
  return { ...tree, breakpoints: tree.breakpoints.map(bp => withFreshIds(bp, fresh)) }
}

/** Every pane id and block id in `root` outside the node at `path`. */
function idsOutside(root: LayoutNode, path: NodePath): Set<string> {
  const outside = replaceAt(root, path, null)
  return outside ? knownIds(outside) : new Set<string>()
}

/**
 * The id each own leaf of an unlinked box takes (see `unlinkNested`): undefined when no list
 * names it, the same when no leaf outside uses it, else a fresh one recorded in `fresh`.
 */
function unlinkedIds(leaves: LayoutLeaf[], named: Set<string>, outsideIds: Set<string>, makeFresh: (old: string) => string): (string | undefined)[] {
  return leaves.map((leaf) => {
    if (!leaf.id || !named.has(leaf.id)) return undefined
    return outsideIds.has(leaf.id) ? makeFresh(leaf.id) : leaf.id
  })
}

/** `root` with the nested box at `path` replaced by its sub-root (own leaf ids `ids`, the box's outer size). */
function unlinkAt(root: LayoutNode, path: NodePath, ids: (string | undefined)[]): LayoutNode {
  const at = getNode(root, path)
  if (at?.type !== 'nested') return root
  const { defaultSize: _d, minSize: _m, ...bare } = withOwnLeafIds(at.layout.root, ids)
  return replaceAt(root, path, { ...bare, ...outerSize(at) } as LayoutNode) ?? root
}

/**
 * Unlink the saved block (nested box) at `path` on this page (#6094): it becomes its
 * sub-layout's root, with the box's outer size (or none), at every size at once
 * (`editEverySize`), so the widths set per size survive. The pane ids of its own leaves
 * (not those inside a saved block it holds, which stays linked) are decided once: an id
 * no breakpoint names is dropped; a named one is kept; a named one a leaf outside also
 * uses gets a fresh id, added next to the old one in every `buttons` / `collapsed` /
 * `variants` that names it. Not a nested box at `path` ⇒ same reference.
 */
export function unlinkNested(tree: LayoutTree, path: NodePath, makeId: () => string = randomPaneId): LayoutTree {
  const node = getNode(tree.root, path)
  if (node?.type !== 'nested') return tree

  const known = knownIds(tree.root)
  const fresh = new Map<string, string>()
  const makeFresh = (old: string) => {
    const id = uniqueId(known, makeId)
    fresh.set(old, id)
    return id
  }
  const named = namedIds(prepareTiers(tree).breakpoints ?? [])
  const ids = unlinkedIds(ownLeaves(node.layout.root), named, idsOutside(tree.root, path), makeFresh)
  return treeWithFreshIds(editEverySize(tree, root => unlinkAt(root, path, ids))!, fresh)
}

/** How one child of a dragged row ends: a block, a button, or no state (a sub-split, a nested box, a folded block). */
export type RowChildAs = 'block' | 'button' | undefined

/**
 * A pane-id maker that hands out the same id for the same key (#5795): one per drag, so every
 * step of one drag that gives a leaf a fresh pane id gives it the same one.
 */
export function memoPaneIds(makeId: () => string = randomPaneId): (key: string) => string {
  const ids = new Map<string, string>()
  return (key) => {
    if (!ids.has(key)) ids.set(key, makeId())
    return ids.get(key)!
  }
}

/** Does any child of the split `node` get a state `as` that differs from how it is drawn in `r`? */
export function rowAsDiffers(node: LayoutNode | null | undefined, as: readonly RowChildAs[], r: { collapsed: string[], buttons: string[] }): boolean {
  if (node?.type !== 'split') return false
  return node.children.some((c, i) => {
    const a = as[i]
    return !!a && c.type === 'leaf' && !isShownAs(c, r, a)
  })
}

/**
 * Save a drag of the row at `path` (#5795) with a state per child (`as`): first `setShownAs` at
 * `width` for every child whose state changed (pane ids are made per child through
 * `makeId("<i>:<n>")`, so one memo keeps them for the whole drag), then the shares: a child that
 * is a button (or only buttons) keeps the share it had, the others split what is left in
 * proportion to their drawn `sizes`. So « Bloc » afterwards gives the old width back. The new
 * shares count at `width` like every edit (`editAtWidth`).
 */
export function resizeRow(
  tree: LayoutTree,
  width: number,
  path: NodePath,
  sizes: number[],
  as: readonly RowChildAs[],
  makeId: (key: string) => string = () => randomPaneId(),
): LayoutTree {
  let t = tree
  as.forEach((a, i) => {
    if (!a) return
    let n = 0
    t = setShownAs(t, [...path, i], width, a, () => makeId(`${i}:${n++}`))
  })
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), width)
  const split = getNode(r.root, path)
  if (split?.type !== 'split') return t
  return editAtWidth(t, width, v => ({ ...v, root: applySizes(v.root, path, rowShares(split, sizes, r)) }))
}

/** The row's new shares: buttons keep theirs, the panes split the rest by their drawn sizes. */
function rowShares(split: LayoutSplit, sizes: number[], r: { collapsed: string[], buttons: string[] }): number[] {
  const kids = split.children
  const prev = kids.map(c => c.defaultSize ?? 100 / kids.length)
  const c = new Set(r.collapsed)
  const b = new Set(r.buttons)
  const kept = kids.map(k => isSubtreeButtons(k, c, b))
  const sum = (pick: (i: number) => number) => kids.reduce((s, _k, i) => s + pick(i), 0)
  const room = sum(i => prev[i]!) - sum(i => (kept[i] ? prev[i]! : 0))
  const drawn = sum(i => (kept[i] ? 0 : Math.max(0, sizes[i] ?? 0)))
  const panes = kept.filter(k => !k).length
  return kids.map((_k, i) => {
    if (kept[i]) return prev[i]!
    return drawn > 0 ? (Math.max(0, sizes[i] ?? 0) / drawn) * room : room / panes
  })
}
