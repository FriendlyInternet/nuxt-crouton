/**
 * The explicit responsiveness layer (WS5, #874) — pure precedence logic for
 * authored breakpoints, the companion to the intrinsic container-query layer the
 * renderer applies in CSS.
 *
 * Two complementary layers make a layout responsive:
 *  - *Intrinsic* — every region reflows to ITS OWN width via container queries,
 *    recursively (the block-authoring `@container` rule; lives in the renderer's
 *    CSS, not here). It needs no data.
 *  - *Explicit* — `LayoutTree.breakpoints`: min-width checkpoints authored "by
 *    demonstration" that LOCK UPWARD. This module resolves them. The editor
 *    authors big-to-small on top of this format (`layout-sizes.ts`, #5560).
 *
 * **Precedence model** (the contract under Test sign-off, #774): at a container
 * width `W`, each overridable field is resolved INDEPENDENTLY, last-wins — it
 * takes the value from the *largest* breakpoint whose `minWidth <= W` that
 * defines it, otherwise the base default. So `collapsed` set at 600px and a
 * `variant` set at 1024px compose without re-stating each other; and a later
 * breakpoint that redefines a field fully replaces it (a snapshot, not a merge),
 * so `collapsed: []` at desktop genuinely means "nothing collapsed here".
 *
 * Intrinsic vs explicit: the explicit layer picks the macro arrangement (which
 * panes, what's collapsed, which widget variant) for the layout's own container
 * width; the intrinsic layer then reflows the content INSIDE each chosen pane.
 * They compose — explicit selects structure, intrinsic reflows within it.
 *
 * Pure (no Vue, no DOM) so the precedence is unit-testable without a browser.
 */
import type { LayoutBreakpoint, LayoutCollapseRecipe, LayoutCollapseStyle, LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { DEFAULT_COLLAPSE_STYLE, isLayoutCollapseStyle, normalizeCollapseRecipe } from '@fyit/crouton-core/app/types/layout'

/** The effective layout view at one container width — what the renderer draws. */
export interface ResolvedLayout {
  /** The arrangement to render (base root, or a breakpoint's `root` override). */
  root: LayoutNode
  /** `blockId`s collapsed to a gutter tab at this width. */
  collapsed: string[]
  /** Per-block widget variant overrides (`blockId` → variant) at this width. */
  variants: Record<string, string>
  /**
   * Resolved collapse motion (WS6, #875) for collapsed panes, if any active breakpoint
   * authored one. Stays faithful to what was authored (undefined when none) — consumers
   * call `normalizeCollapseStyle` to fold absent → `DEFAULT_COLLAPSE_STYLE`.
   */
  collapseStyle?: LayoutCollapseStyle
  /** The winning (largest active) checkpoint's `minWidth`, or null when on the base. */
  activeBreakpoint: number | null
}

/** Container width is the only axis; clamp junk (negative / NaN) to 0 → base. */
function clampWidth(width: number): number {
  return Number.isFinite(width) && width > 0 ? width : 0
}

/**
 * Fold a resolved/authored collapse-style value into a known `LayoutCollapseStyle`
 * (WS6, #875): a recognised style passes through; absent or unknown ⇒
 * `DEFAULT_COLLAPSE_STYLE` (`gutter-tabs`). The renderer always has a concrete motion.
 */
export function normalizeCollapseStyle(value: string | undefined): LayoutCollapseStyle {
  return isLayoutCollapseStyle(value) ? value : DEFAULT_COLLAPSE_STYLE
}

/**
 * Is every leaf under `node` in the collapsed set? Used by the in-place renderer to
 * decide whether a splitter panel should collapse and hand its space back to siblings:
 * a `split` only collapses when *all* its children are collapsed, so a half-collapsed
 * split keeps its slot. Recurses through nested sub-layouts. Empty set ⇒ false.
 */
/** A leaf is hidden when the list names its own pane id or its block id (#2490). */
export function isLeafCollapsed(leaf: LayoutLeaf, collapsedIds: Set<string>): boolean {
  return (!!leaf.id && collapsedIds.has(leaf.id)) || collapsedIds.has(leaf.blockId)
}

export function isSubtreeCollapsed(node: LayoutNode, collapsedIds: Set<string>): boolean {
  if (collapsedIds.size === 0) return false
  if (node.type === 'leaf') return isLeafCollapsed(node, collapsedIds)
  if (node.type === 'nested') return isSubtreeCollapsed(node.layout.root, collapsedIds)
  return node.children.every(c => isSubtreeCollapsed(c, collapsedIds))
}

/**
 * Resolve the effective layout at a container width, applying the authored
 * breakpoints' min-width-locks-upward precedence over the base tree.
 */
export function resolveLayoutAtWidth(tree: LayoutTree, width: number): ResolvedLayout {
  const w = clampWidth(width)

  // Active = authored at or below this width; ascending so "largest" is last.
  const active = (tree.breakpoints ?? [])
    .filter(b => Number.isFinite(b.minWidth) && b.minWidth >= 0 && b.minWidth <= w)
    .slice()
    .sort((a, b) => a.minWidth - b.minWidth)

  // The largest active breakpoint that *defines* a given field wins it.
  function largestWith<T>(read: (b: LayoutBreakpoint) => T | undefined): T | undefined {
    for (let i = active.length - 1; i >= 0; i--) {
      const v = read(active[i]!)
      if (v !== undefined) return v
    }
    return undefined
  }

  const rootOverride = largestWith(b => b.root)
  const collapsed = largestWith(b => b.collapsed)
  const variants = largestWith(b => b.variants)
  const collapseStyle = largestWith(b => b.collapseStyle)

  return {
    root: rootOverride ?? tree.root,
    collapsed: collapsed ? [...collapsed] : [],
    variants: variants ? { ...variants } : {},
    ...(collapseStyle !== undefined ? { collapseStyle } : {}),
    activeBreakpoint: active.length ? active[active.length - 1]!.minWidth : null,
  }
}

/** A pane that's been collapsed out of the tree → rendered as a tucked affordance. */
export interface CollapsedPane {
  blockId: string
  /** The enclosing nested-app label, when the block lives inside a `nested` node. */
  label?: string
  /** How this pane tucks (#852) — edge + affordance, normalized from the leaf's `collapse`. */
  recipe: LayoutCollapseRecipe
}

/** Pull the size fields off a node (preserved when a single survivor collapses up). */
function sizeOf(node: LayoutNode): { defaultSize?: number, minSize?: number } {
  return {
    ...(node.defaultSize !== undefined ? { defaultSize: node.defaultSize } : {}),
    ...(node.minSize !== undefined ? { minSize: node.minSize } : {}),
  }
}

/**
 * Split a layout into the still-visible tree and the panes that were collapsed
 * (for a gutter rail). A leaf whose `blockId` is in `collapsedIds` is pulled out;
 * a split with a single survivor collapses up into that survivor (mirroring the
 * edit transforms), so the visible tree stays a clean, gap-free layout. Recurses
 * into `nested` sub-layouts, tagging any collapsed block found inside with the
 * enclosing app's label. Returns `visible: null` when everything collapsed.
 *
 * No-op (returns the input root by reference) when `collapsedIds` is empty.
 */
export function partitionCollapsed(
  root: LayoutNode | null,
  collapsedIds: string[],
): { visible: LayoutNode | null, collapsed: CollapsedPane[] } {
  if (!root || collapsedIds.length === 0) return { visible: root, collapsed: [] }
  const set = new Set(collapsedIds)
  const collapsed: CollapsedPane[] = []

  function walk(node: LayoutNode, contextLabel?: string): LayoutNode | null {
    if (node.type === 'leaf') {
      if (isLeafCollapsed(node, set)) {
        collapsed.push({ blockId: node.blockId, ...(contextLabel ? { label: contextLabel } : {}), recipe: normalizeCollapseRecipe(node.collapse) })
        return null
      }
      return node
    }

    if (node.type === 'nested') {
      // The app boundary; collapsed blocks inside it carry the app's label.
      const innerRoot = walk(node.layout.root, node.label ?? contextLabel)
      if (!innerRoot) return null
      return { ...node, layout: { ...node.layout, root: innerRoot } }
    }

    // split
    const kids = node.children.map(c => walk(c, contextLabel)).filter((c): c is LayoutNode => c !== null)
    if (kids.length === 0) return null
    if (kids.length === 1) return { ...kids[0]!, ...sizeOf(node) }
    return { ...node, children: kids }
  }

  return { visible: walk(root), collapsed }
}

// --- Authoring transforms (pure; the breakpoint author component is the UI) ---

/**
 * Add or update the breakpoint at `minWidth`, shallow-merging `patch` into it
 * (creating it when absent), and keep the list sorted ascending. Immutable —
 * returns a new tree. This is the "author a checkpoint by demonstration" edit:
 * the component computes the collapsed set / variants / arrangement at the
 * current width and writes them here.
 */
export function patchBreakpoint(
  tree: LayoutTree,
  minWidth: number,
  patch: Partial<Omit<LayoutBreakpoint, 'minWidth'>> = {},
): LayoutTree {
  const list = (tree.breakpoints ?? []).slice()
  const idx = list.findIndex(b => b.minWidth === minWidth)
  if (idx >= 0) list[idx] = { ...list[idx]!, ...patch }
  else list.push({ minWidth, ...patch })
  list.sort((a, b) => a.minWidth - b.minWidth)
  return { ...tree, breakpoints: list }
}

/** Remove the breakpoint at `minWidth`; drops the field entirely when none remain. */
export function removeBreakpoint(tree: LayoutTree, minWidth: number): LayoutTree {
  const list = (tree.breakpoints ?? []).filter(b => b.minWidth !== minWidth)
  if (list.length === 0) {
    const { breakpoints: _omit, ...rest } = tree
    return rest
  }
  return { ...tree, breakpoints: list }
}

/** Toggle a `blockId`'s membership in a breakpoint's collapsed set (upserts the bp). */
export function toggleCollapsed(tree: LayoutTree, minWidth: number, blockId: string): LayoutTree {
  const current = (tree.breakpoints ?? []).find(b => b.minWidth === minWidth)?.collapsed ?? []
  const collapsed = current.includes(blockId)
    ? current.filter(id => id !== blockId)
    : [...current, blockId]
  return patchBreakpoint(tree, minWidth, { collapsed })
}

/** Set (or clear, when `variant` is falsy) a block's widget variant at a breakpoint. */
export function setVariant(tree: LayoutTree, minWidth: number, blockId: string, variant: string): LayoutTree {
  const current = { ...((tree.breakpoints ?? []).find(b => b.minWidth === minWidth)?.variants ?? {}) }
  if (variant) current[blockId] = variant
  else delete current[blockId]
  return patchBreakpoint(tree, minWidth, { variants: current })
}

/**
 * Set the collapse motion at a breakpoint (WS6, #875), or clear it (empty / unknown
 * value) so the breakpoint falls back to `DEFAULT_COLLAPSE_STYLE`. Upserts the
 * checkpoint. The chosen style applies to every pane collapsed at that breakpoint.
 */
export function setCollapseStyle(tree: LayoutTree, minWidth: number, style: string): LayoutTree {
  const collapseStyle = isLayoutCollapseStyle(style) ? style : undefined
  return patchBreakpoint(tree, minWidth, { collapseStyle })
}

/**
 * The leaf OBJECTS `partitionCollapsed` pulls out, in the same walk order (#4772) —
 * so `partitionCollapsed(root, ids).collapsed[i]` describes `foldedLeaves(root, ids)[i]`.
 * The drawer uses this to open the folded pane itself (its config, variant, store
 * binding), not just its block id. Empty `collapsedIds` ⇒ `[]`.
 */
export function foldedLeaves(root: LayoutNode | null, collapsedIds: string[]): LayoutLeaf[] {
  if (!root || collapsedIds.length === 0) return []
  const set = new Set(collapsedIds)
  const out: LayoutLeaf[] = []
  function walk(node: LayoutNode) {
    if (node.type === 'leaf') {
      if (isLeafCollapsed(node, set)) out.push(node)
      return
    }
    if (node.type === 'nested') return walk(node.layout.root)
    node.children.forEach(walk)
  }
  walk(root)
  return out
}

// --- Size tiers (#4772) -------------------------------------------------------
//
// A published layout is drawn at four fixed size tiers so the server can emit the
// arrangement as container-query classes instead of measuring first. Authored
// checkpoints are FLOORED to a tier (`snapBreakpoints`), and a checkpoint `root`
// keeps only its pane sizes (`normalizeTierRoots`) — the rest always comes from the
// main root, so one DOM tree serves every tier.

/** The size tiers above Narrow (px). */
export const LAYOUT_TIERS = [480, 720, 960] as const
/** Every tier, Narrow (`0`) first. */
export const ALL_TIERS = [0, 480, 720, 960] as const
export type LayoutTier = (typeof ALL_TIERS)[number]

/** The largest tier `<= w`, else `0` (Narrow). */
export function snapTier(w: number): LayoutTier {
  let tier: LayoutTier = 0
  for (const t of LAYOUT_TIERS) if (w >= t) tier = t
  return tier
}

/**
 * Floor every checkpoint to its tier and merge checkpoints that land on the same
 * tier, field by field (the higher original `minWidth` wins a field it defines; a
 * field it leaves `undefined` keeps the lower one's). Returns a new tree sorted
 * ascending; `tree.root` is kept by reference. No checkpoints ⇒ the tree as-is.
 */
export function snapBreakpoints(tree: LayoutTree): LayoutTree {
  const list = tree.breakpoints ?? []
  if (list.length === 0) return tree
  const merged = [...groupByTier(list)].map(([tier, group]) => mergeTierGroup(tier, group))
  merged.sort((a, b) => a.minWidth - b.minWidth)
  return { ...tree, breakpoints: merged }
}

/** Checkpoints bucketed by the tier their `minWidth` floors to. */
function groupByTier(list: LayoutBreakpoint[]): Map<LayoutTier, LayoutBreakpoint[]> {
  const groups = new Map<LayoutTier, LayoutBreakpoint[]>()
  for (const bp of list) {
    const t = snapTier(bp.minWidth)
    groups.set(t, [...(groups.get(t) ?? []), bp])
  }
  return groups
}

/** One checkpoint at `tier`: defined fields merged, higher original `minWidth` winning. */
function mergeTierGroup(tier: LayoutTier, group: LayoutBreakpoint[]): LayoutBreakpoint {
  const sorted = group.slice().sort((a, b) => a.minWidth - b.minWidth)
  const defined = sorted.map(bp => Object.fromEntries(Object.entries(bp).filter(([, v]) => v !== undefined)))
  return { ...Object.assign({}, ...defined), minWidth: tier } as LayoutBreakpoint
}

/** A node's child nodes in plan order: a split's children, a nested node's sub-root. */
function planChildren(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  return node.type === 'nested' ? [node.layout.root] : []
}

/** The fields that make two nodes "the same pane" at their own level. */
function nodeSignature(n: LayoutNode): string {
  if (n.type === 'leaf') return `leaf|${n.id ?? ''}|${n.blockId}`
  return n.type === 'split' ? `split|${n.direction}` : 'nested'
}

/**
 * Same arrangement? Same node types all the way down; leaves match on `id` +
 * `blockId`; splits on `direction` + child count; nested on their sub-root.
 */
export function isSameShape(a: LayoutNode, b: LayoutNode): boolean {
  const ak = planChildren(a)
  const bk = planChildren(b)
  return nodeSignature(a) === nodeSignature(b)
    && ak.length === bk.length
    && ak.every((c, i) => isSameShape(c, bk[i]!))
}

/** A deep copy of `main` that takes only `defaultSize` from the same-shape `sized` node. */
function withSizesFrom(main: LayoutNode, sized: LayoutNode): LayoutNode {
  const { defaultSize: _drop, ...rest } = main
  const size = sized.defaultSize !== undefined ? { defaultSize: sized.defaultSize } : {}
  if (main.type === 'leaf') return structuredCloneSafe({ ...rest, ...size } as LayoutNode)
  if (main.type === 'nested') {
    const inner = sized.type === 'nested' ? withSizesFrom(main.layout.root, sized.layout.root) : structuredCloneSafe(main.layout.root)
    return { ...structuredCloneSafe(rest as LayoutNode), ...size, layout: { ...structuredCloneSafe(main.layout), root: inner } } as LayoutNode
  }
  const kids = main.children.map((c, i) => withSizesFrom(c, (sized as typeof main).children[i]!))
  return { ...(rest as Omit<typeof main, 'defaultSize'>), ...size, children: kids }
}

/** JSON-shaped deep copy (layout trees are plain data). */
function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

/**
 * Make every checkpoint `root` a sizes-only override (#4772): a same-shape root
 * becomes the MAIN root with that root's pane sizes; a different shape is dropped
 * (the checkpoint keeps its other fields). Never mutates the input.
 */
export function normalizeTierRoots(tree: LayoutTree): LayoutTree {
  if (!tree.breakpoints?.length) return tree
  return {
    ...tree,
    breakpoints: tree.breakpoints.map((bp) => {
      if (!bp.root) return { ...bp }
      if (isSameShape(bp.root, tree.root)) return { ...bp, root: withSizesFrom(tree.root, bp.root) }
      const { root: _drop, ...rest } = bp
      return rest
    }),
  }
}

/** Snap checkpoints to tiers, then make their roots sizes-only. */
export function prepareTiers(tree: LayoutTree): LayoutTree {
  return normalizeTierRoots(snapBreakpoints(tree))
}

/**
 * The path to `node` (matched by reference) under `root`: split children are
 * `[i, …]`, a nested node's sub-root is step `0`. `[]` = the root itself; null = absent.
 */
export function findPlanPath(root: LayoutNode, node: LayoutNode): number[] | null {
  if (root === node) return []
  const kids = planChildren(root)
  for (let i = 0; i < kids.length; i++) {
    const p = findPlanPath(kids[i]!, node)
    if (p) return [i, ...p]
  }
  return null
}

/** Every base leaf with its enclosing nested label, in `partitionCollapsed` walk order. */
function leavesWithLabel(node: LayoutNode, contextLabel?: string): { leaf: LayoutLeaf, label?: string }[] {
  if (node.type === 'leaf') return [{ leaf: node, ...(contextLabel ? { label: contextLabel } : {}) }]
  const label = node.type === 'nested' ? (node.label ?? contextLabel) : contextLabel
  return planChildren(node).flatMap(c => leavesWithLabel(c, label))
}

/** One base leaf that folds at one or more tiers. */
export interface PlanFold {
  /** The base leaf (by reference — `plan.root`'s own object). */
  leaf: LayoutLeaf
  /** `findPlanPath(plan.root, leaf).join('.')`. */
  key: string
  /** The enclosing nested-app label, if any. */
  label?: string
  recipe: LayoutCollapseRecipe
  /** The tiers this leaf is folded at, ascending. */
  tiers: LayoutTier[]
}

/** Everything a renderer needs to draw a layout at every tier without measuring. */
export interface LayoutTierPlan {
  tiers: typeof ALL_TIERS
  /** The main arrangement (the input tree's `root`, same object). */
  root: LayoutNode
  /** Collapsed ids per tier. */
  collapsed: Record<LayoutTier, string[]>
  /** Authored collapse motion per tier (undefined = default). */
  collapseStyle: Record<LayoutTier, LayoutCollapseStyle | undefined>
  /** Per split (keyed by `findPlanPath(root, split).join('.')`, root = `''`) → child sizes per tier. */
  sizes: Map<string, Record<LayoutTier, number[]>>
  /** Leaves folded at some tier, in `partitionCollapsed` order. */
  folds: PlanFold[]
  /** Tiers whose checkpoint `root` was a different shape and was ignored. */
  ignoredShapeTiers: LayoutTier[]
}

/** Resolve a layout at every size tier (#4772). Pure. */
export function planLayoutTiers(tree: LayoutTree): LayoutTierPlan {
  const snapped = snapBreakpoints(tree)
  const root = snapped.root
  const ignoredShapeTiers = (snapped.breakpoints ?? [])
    .filter(bp => bp.root && !isSameShape(bp.root, root))
    .map(bp => bp.minWidth as LayoutTier)
  const prepared = normalizeTierRoots(snapped)

  const collapsed = {} as Record<LayoutTier, string[]>
  const collapseStyle = {} as Record<LayoutTier, LayoutCollapseStyle | undefined>
  const sizes = new Map<string, Record<LayoutTier, number[]>>()

  // `resolvedNode` is always the same shape as `baseNode` (prepare dropped every other shape).
  function walkSizes(resolvedNode: LayoutNode, baseNode: LayoutNode, t: LayoutTier) {
    const kids = planChildren(resolvedNode)
    if (resolvedNode.type === 'split') recordSizes(baseNode, kids, t)
    const baseKids = planChildren(baseNode)
    kids.forEach((c, i) => walkSizes(c, baseKids[i]!, t))
  }
  function recordSizes(baseSplit: LayoutNode, kids: LayoutNode[], t: LayoutTier) {
    const key = (findPlanPath(root, baseSplit) ?? []).join('.')
    const entry = sizes.get(key) ?? ({} as Record<LayoutTier, number[]>)
    entry[t] = kids.map(c => c.defaultSize ?? 100 / kids.length)
    sizes.set(key, entry)
  }

  for (const t of ALL_TIERS) {
    const r = resolveLayoutAtWidth(prepared, t)
    collapsed[t] = r.collapsed
    collapseStyle[t] = r.collapseStyle
    walkSizes(r.root, root, t)
  }

  const folds: PlanFold[] = leavesWithLabel(root)
    .map(({ leaf, label }) => ({
      leaf,
      key: (findPlanPath(root, leaf) ?? []).join('.'),
      ...(label ? { label } : {}),
      recipe: normalizeCollapseRecipe(leaf.collapse),
      tiers: ALL_TIERS.filter(t => isLeafCollapsed(leaf, new Set(collapsed[t]))) as LayoutTier[],
    }))
    .filter(f => f.tiers.length > 0)

  return { tiers: ALL_TIERS, root, collapsed, collapseStyle, sizes, folds, ignoredShapeTiers }
}

// --- Tier classes (#4866) -----------------------------------------------------
//
// The published path draws every tier at once and lets CSS pick: Tailwind container
// queries on the named container `layout` (the responsive renderer's host). Tailwind
// only generates classes it finds written out IN FULL in the source — so every class
// below is a literal. Never build one with a template string.

/** Hide an element in exactly one tier's width range (only ever hides — never pair with `hidden`). */
export const TIER_HIDE_CLASS: Record<LayoutTier, string> = {
  0: '@max-[480px]/layout:hidden',
  480: '@min-[480px]/layout:@max-[720px]/layout:hidden',
  720: '@min-[720px]/layout:@max-[960px]/layout:hidden',
  960: '@min-[960px]/layout:hidden',
}

/** A view-mode pane's flex-grow per tier, read from its inline `--g-<t>` vars. */
export const TIER_GROW_CLASS = 'grow-(--g-0) @min-[480px]/layout:grow-(--g-480) @min-[720px]/layout:grow-(--g-720) @min-[960px]/layout:grow-(--g-960)'

/** A horizontal view split's stack threshold per tier, read from its inline `--s-<t>` vars. */
export const TIER_STACK_CLASS = '[--stack-at:var(--s-0)] @min-[480px]/layout:[--stack-at:var(--s-480)] @min-[720px]/layout:[--stack-at:var(--s-720)] @min-[960px]/layout:[--stack-at:var(--s-960)]'

/** A vertical view split's row tracks per tier, read from its inline `--r-<t>` vars. */
export const TIER_ROWS_CLASS = '[grid-template-rows:var(--r-0)] @min-[480px]/layout:[grid-template-rows:var(--r-480)] @min-[720px]/layout:[grid-template-rows:var(--r-720)] @min-[960px]/layout:[grid-template-rows:var(--r-960)]'

/** The hide classes for `tiers`, in `ALL_TIERS` order, space-joined (`''` for none). */
export function hideClasses(tiers: readonly LayoutTier[]): string {
  return ALL_TIERS.filter(t => tiers.includes(t)).map(t => TIER_HIDE_CLASS[t]).join(' ')
}

/**
 * A split's children as they are visible at one tier: each child with that tier's
 * collapsed panes pulled out (`partitionCollapsed`), wholly-folded children dropped.
 * Per-tier stack thresholds and row tracks are computed from this list.
 */
export function tierVisibleChildren(split: LayoutSplit, collapsedIds: string[]): LayoutNode[] {
  return split.children
    .map(c => partitionCollapsed(c, collapsedIds).visible)
    .filter((c): c is LayoutNode => c !== null)
}

/** List the blocks placed in a layout root (for the authoring controls). */
export function listBlocks(root: LayoutNode | null, contextLabel?: string): CollapsedPane[] {
  if (!root) return []
  if (root.type === 'leaf') return [{ blockId: root.blockId, ...(contextLabel ? { label: contextLabel } : {}), recipe: normalizeCollapseRecipe(root.collapse) }]
  if (root.type === 'nested') return listBlocks(root.layout.root, root.label ?? contextLabel)
  return root.children.flatMap(c => listBlocks(c, contextLabel))
}
