/**
 * Big-to-small size editing (#5560) — the editor's rule on top of the saved
 * min-width format (`layout-responsive.ts`, unchanged).
 *
 * « Très large » (960) is the base. An edit at a size counts for that size and the
 * smaller sizes that had nothing of their own, per field: widths, folds, variants
 * and collapse style each follow their own chain. A bigger size is never touched.
 *
 * Internally every function works on a "per-size view": the layout resolved at each
 * of the four tiers. The result is written back in today's format — `tree.root`
 * carries the smallest size's widths, and a checkpoint holds only the fields that
 * differ from the next smaller size. No differences ⇒ no `breakpoints` key. Every
 * other key of the tree is kept.
 *
 * Pure (no Vue, no DOM).
 */
import type { LayoutBreakpoint, LayoutCollapseStyle, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { DEFAULT_COLLAPSE_STYLE } from '@fyit/crouton-core/app/types/layout'
import { ALL_TIERS, isSameShape, prepareTiers, resolveLayoutAtWidth, type LayoutTier } from './layout-responsive'

/** The layout as one size draws it. */
export interface SizeView {
  root: LayoutNode
  collapsed: string[]
  variants: Record<string, string>
  collapseStyle?: LayoutCollapseStyle
}

export type SizeField = 'sizes' | 'collapsed' | 'variants' | 'collapseStyle'
const FIELDS: SizeField[] = ['sizes', 'collapsed', 'variants', 'collapseStyle']

type Views = Record<LayoutTier, SizeView>

/** The next bigger tier, or null for 960. */
function biggerOf(t: LayoutTier): LayoutTier | null {
  const i = ALL_TIERS.indexOf(t)
  return i < ALL_TIERS.length - 1 ? ALL_TIERS[i + 1]! : null
}

/** The tiers below `t`, biggest first. */
function smallerThan(t: LayoutTier): LayoutTier[] {
  return ALL_TIERS.filter(s => s < t).slice().reverse() as LayoutTier[]
}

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

/** The layout resolved at each of the four sizes. */
function viewsOf(tree: LayoutTree): Views {
  const prepared = prepareTiers(tree)
  const views = {} as Views
  for (const t of ALL_TIERS) {
    const r = resolveLayoutAtWidth(prepared, t)
    views[t] = withStyle({ root: r.root, collapsed: r.collapsed, variants: r.variants }, r.collapseStyle)
  }
  return views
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

/** The checkpoint at `t`: only the fields where `v` differs from the next smaller size. */
function tierCheckpoint(t: LayoutTier, v: SizeView, prev: SizeView, tree: LayoutTree): LayoutBreakpoint {
  const bp: LayoutBreakpoint = { minWidth: t }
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

/** Write the four views back in the saved min-width format (see the file header). */
function writeBack(tree: LayoutTree, views: Views): LayoutTree {
  const checkpoints = ALL_TIERS.map((t, i) => (i === 0
    ? baseCheckpoint(views[t], tree)
    : tierCheckpoint(t, views[t], views[ALL_TIERS[i - 1]!], tree)))
  return withBreakpoints(tree, withSizes(tree.root, views[0].root), checkpoints.filter(bp => Object.keys(bp).length > 1))
}

/** Carry one changed field down from `tier` while each smaller size followed its bigger one. */
function carryField(tree: LayoutTree, before: Views, after: Views, tier: LayoutTier, f: SizeField): void {
  for (const s of smallerThan(tier)) {
    if (!RULES[f].same(before[s], before[biggerOf(s)!], tree)) return
    after[s] = RULES[f].take(after[s], after[tier])
  }
}

/** `views` after `edited` replaced the view at `tier`, carried down per field. */
function carryDown(tree: LayoutTree, before: Views, tier: LayoutTier, edited: SizeView): Views {
  const after: Views = { ...before, [tier]: edited }
  FIELDS.filter(f => !RULES[f].same(before[tier], edited, tree)).forEach(f => carryField(tree, before, after, tier, f))
  return after
}

/**
 * Apply `edit` to the view at `tier`; each field it changed carries down to the smaller
 * sizes that followed `tier` for that field. Bigger sizes are never touched.
 */
export function editAtSize(tree: LayoutTree, tier: LayoutTier, edit: (view: SizeView) => SizeView): LayoutTree {
  const before = viewsOf(tree)
  return writeBack(tree, carryDown(tree, before, tier, edit({ ...before[tier] })))
}

/** The sizes that differ from their next bigger size (960 never). */
export function sizesWithOwn(tree: LayoutTree): LayoutTier[] {
  const views = viewsOf(tree)
  const differs = (t: LayoutTier, big: LayoutTier) => FIELDS.some(f => !RULES[f].same(views[t], views[big], tree))
  return ALL_TIERS.filter((t) => {
    const big = biggerOf(t)
    return big !== null && differs(t, big)
  }) as LayoutTier[]
}

/** `tier` follows the next bigger size again, per field; smaller sizes that followed it go along. 960: no-op. */
export function resetSize(tree: LayoutTree, tier: LayoutTier): LayoutTree {
  const big = biggerOf(tier)
  if (big === null) return tree
  const before = viewsOf(tree)
  const edited = FIELDS.reduce((v, f) => RULES[f].take(v, before[big]), { ...before[tier] })
  return writeBack(tree, carryDown(tree, before, tier, edited))
}

/** The same layout in the tidy form: only real differences kept. Changes no size. */
export function rewriteUnchanged(tree: LayoutTree): LayoutTree {
  return writeBack(tree, viewsOf(tree))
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
