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
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { deriveSizing } from './layout-viability'

/** The effective layout view at one container width — what the renderer draws. */
export interface ResolvedLayout {
  /** The arrangement to render (base root, or a breakpoint's `root` override). */
  root: LayoutNode
  /** `blockId`s collapsed to a gutter tab at this width. */
  collapsed: string[]
  /**
   * Pane ids or block ids shown as a button at this width (#5675). May name a
   * folded leaf — use `isLeafButton` per leaf, which lets folded win.
   */
  buttons: string[]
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

/**
 * A leaf is drawn as a button when the `buttons` list names its pane id or its
 * block id (#5675) — unless it is folded at that width (folded wins, whichever id
 * each list uses).
 */
export function isLeafButton(leaf: LayoutLeaf, buttonIds: Set<string>, collapsedIds: Set<string>): boolean {
  return !isLeafCollapsed(leaf, collapsedIds)
    && ((!!leaf.id && buttonIds.has(leaf.id)) || buttonIds.has(leaf.blockId))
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
  const active = activeBreakpoints(tree, clampWidth(width))
  const pick = <T>(read: (b: LayoutBreakpoint) => T | undefined) => largestWith(active, read)
  return {
    root: pick(b => b.root) ?? tree.root,
    collapsed: copyList(pick(b => b.collapsed)),
    // #5675: raw list, not filtered by folds — only `isLeafButton` can match ids per leaf.
    buttons: copyList(pick(b => b.buttons)),
    variants: { ...pick(b => b.variants) },
    ...collapseStyleOf(pick(b => b.collapseStyle)),
    activeBreakpoint: largestMinWidth(active),
  }
}

/** The breakpoints authored at or below width `w`, ascending so "largest" is last. */
function activeBreakpoints(tree: LayoutTree, w: number): LayoutBreakpoint[] {
  return (tree.breakpoints ?? [])
    .filter(b => Number.isFinite(b.minWidth) && b.minWidth >= 0 && b.minWidth <= w)
    .sort((a, b) => a.minWidth - b.minWidth)
}

/** The largest active breakpoint that *defines* a given field wins it. */
function largestWith<T>(active: LayoutBreakpoint[], read: (b: LayoutBreakpoint) => T | undefined): T | undefined {
  for (let i = active.length - 1; i >= 0; i--) {
    const v = read(active[i]!)
    if (v !== undefined) return v
  }
  return undefined
}

/** A copy of `list`, or `[]` when absent. */
const copyList = (list: string[] | undefined): string[] => [...(list ?? [])]

/** `{ collapseStyle }` when authored, else nothing (the resolved view stays faithful). */
const collapseStyleOf = (style: LayoutCollapseStyle | undefined): { collapseStyle?: LayoutCollapseStyle } =>
  (style !== undefined ? { collapseStyle: style } : {})

/** The winning (largest) active checkpoint's `minWidth`, or null on the base. */
const largestMinWidth = (active: LayoutBreakpoint[]): number | null => active.at(-1)?.minWidth ?? null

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
// A published layout is drawn at every size BAND at once so the server can emit the
// arrangement as container-query rules instead of measuring first. A band is a width
// range between two breakpoints, named by its lower edge (`layoutBands`). Without the
// tree's `exactBreakpoints` mark the bands are the four fixed tiers and authored
// checkpoints are FLOORED to a tier (`snapBreakpoints`); with it (#5576) each checkpoint
// counts at its own rounded width. A checkpoint `root` keeps only its pane sizes
// (`normalizeTierRoots`) — the rest always comes from the main root, so one DOM tree
// serves every band.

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
  return { ...tree, breakpoints: mergeBreakpoints(list, snapTier) }
}

/** The widest band edge the points editor works with (#5577). */
const EDITOR_MAX_EDGE = 960

/**
 * The tree the points editor edits (#5577), always with exact edges: an unmarked tree is
 * snapped (`snapBreakpoints`) and marked, so its edges stay 480 / 720 / 960; a marked
 * tree keeps its rounded widths, a checkpoint above 960 merged at 960. No checkpoints ⇒
 * the tree as-is (same reference).
 */
export function toEditorBands(tree: LayoutTree): LayoutTree {
  const list = tree.breakpoints ?? []
  if (list.length === 0) return tree
  if (!tree.exactBreakpoints) return { ...snapBreakpoints(tree), exactBreakpoints: true }
  return { ...tree, breakpoints: mergeBreakpoints(list, w => Math.min(exactEdge(w), EDITOR_MAX_EDGE)) }
}

/** A marked tree's band edge for a checkpoint: its rounded width (below 0.5 ⇒ 0). */
function exactEdge(w: number): number {
  return Math.round(w)
}

/**
 * The exact-width twin of `snapBreakpoints` (#5576): every checkpoint is moved to its
 * rounded width and checkpoints on the same width merge field by field, the same way.
 */
function exactBreakpointsOf(tree: LayoutTree): LayoutTree {
  const list = tree.breakpoints ?? []
  if (list.length === 0) return tree
  return { ...tree, breakpoints: mergeBreakpoints(list, exactEdge) }
}

/** Group checkpoints by `edgeOf(minWidth)`, merge each group, sort ascending. */
function mergeBreakpoints(list: LayoutBreakpoint[], edgeOf: (w: number) => number): LayoutBreakpoint[] {
  const merged = [...groupBy(list, edgeOf)].map(([edge, group]) => mergeGroup(edge, group))
  return merged.sort((a, b) => a.minWidth - b.minWidth)
}

/** Checkpoints bucketed by the band edge their `minWidth` maps to. */
function groupBy(list: LayoutBreakpoint[], edgeOf: (w: number) => number): Map<number, LayoutBreakpoint[]> {
  const groups = new Map<number, LayoutBreakpoint[]>()
  for (const bp of list) {
    const e = edgeOf(bp.minWidth)
    groups.set(e, [...(groups.get(e) ?? []), bp])
  }
  return groups
}

/** One checkpoint at `edge`: defined fields merged, higher original `minWidth` winning. */
function mergeGroup(edge: number, group: LayoutBreakpoint[]): LayoutBreakpoint {
  const sorted = group.slice().sort((a, b) => a.minWidth - b.minWidth)
  const defined = sorted.map(bp => Object.fromEntries(Object.entries(bp).filter(([, v]) => v !== undefined)))
  return { ...Object.assign({}, ...defined), minWidth: edge } as LayoutBreakpoint
}

/**
 * The band edges a layout is drawn at (#5576), ascending, always starting with `0`.
 * Unmarked: the four tiers `[0, 480, 720, 960]`, whatever was authored. Marked
 * (`exactBreakpoints`): `0` plus each distinct rounded `minWidth` above 0.
 */
export function layoutBands(tree: LayoutTree): number[] {
  if (!tree.exactBreakpoints) return [...ALL_TIERS]
  const edges = new Set((tree.breakpoints ?? []).map(bp => exactEdge(bp.minWidth)).filter(e => e > 0))
  return [0, ...[...edges].sort((a, b) => a - b)]
}

/** The band a width falls in: the largest edge `<= width`, else the first band. */
export function bandAt(bands: readonly number[], width: number): number {
  let band = bands[0] ?? 0
  for (const e of bands) if (width >= e) band = e
  return band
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

/** Move checkpoints to their band (tier, or exact width when marked), then make their roots sizes-only. */
export function prepareTiers(tree: LayoutTree): LayoutTree {
  return normalizeTierRoots(bandBreakpoints(tree))
}

/** `snapBreakpoints`, or its exact-width twin for a marked tree. */
function bandBreakpoints(tree: LayoutTree): LayoutTree {
  return tree.exactBreakpoints ? exactBreakpointsOf(tree) : snapBreakpoints(tree)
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

/** One base leaf that folds at one or more bands. */
export interface PlanFold {
  /** The base leaf (by reference — `plan.root`'s own object). */
  leaf: LayoutLeaf
  /** `findPlanPath(plan.root, leaf).join('.')`. */
  key: string
  /** The enclosing nested-app label, if any. */
  label?: string
  recipe: LayoutCollapseRecipe
  /** The band edges this leaf is folded at, ascending. */
  tiers: number[]
}

/** One base leaf drawn as a button at one or more bands (#5687). Folded wins over button. */
export interface PlanButton {
  /** The base leaf (by reference — `plan.root`'s own object). */
  leaf: LayoutLeaf
  /** `findPlanPath(plan.root, leaf).join('.')`. */
  key: string
  /** The enclosing nested-app label, if any. */
  label?: string
  /** The band edges this leaf is a button at, ascending. */
  tiers: number[]
}

/** Everything a renderer needs to draw a layout at every band without measuring. */
export interface LayoutTierPlan {
  /** The band edges (`layoutBands`), ascending, starting with `0`. */
  tiers: number[]
  /** The main arrangement (the input tree's `root`, same object). */
  root: LayoutNode
  /** Collapsed ids per band edge. */
  collapsed: Record<number, string[]>
  /** Authored collapse motion per band edge (undefined = default). */
  collapseStyle: Record<number, LayoutCollapseStyle | undefined>
  /** Per split (keyed by `findPlanPath(root, split).join('.')`, root = `''`) → child sizes per band edge. */
  sizes: Map<string, Record<number, number[]>>
  /** Leaves folded at some band, in `partitionCollapsed` order. */
  folds: PlanFold[]
  /** Raw `buttons` ids per band edge (#5687) — match per leaf with `isLeafButton`. */
  buttonIds: Record<number, string[]>
  /** Leaves drawn as a button at some band (#5687), in walk order. */
  buttons: PlanButton[]
  /** Band edges whose checkpoint `root` was a different shape and was ignored. */
  ignoredShapeTiers: number[]
}

/** Resolve a layout at every size band (#4772, #5576). Pure. */
export function planLayoutTiers(tree: LayoutTree): LayoutTierPlan {
  const bands = layoutBands(tree)
  const snapped = bandBreakpoints(tree)
  const root = snapped.root
  const ignoredShapeTiers = (snapped.breakpoints ?? [])
    .filter(bp => bp.root && !isSameShape(bp.root, root))
    .map(bp => bp.minWidth)
  const prepared = normalizeTierRoots(snapped)

  const collapsed: Record<number, string[]> = {}
  const buttonIds: Record<number, string[]> = {}
  const collapseStyle: Record<number, LayoutCollapseStyle | undefined> = {}
  const sizes = new Map<string, Record<number, number[]>>()

  // `resolvedNode` is always the same shape as `baseNode` (prepare dropped every other shape).
  function walkSizes(resolvedNode: LayoutNode, baseNode: LayoutNode, t: number) {
    const kids = planChildren(resolvedNode)
    if (resolvedNode.type === 'split') recordSizes(baseNode, kids, t)
    const baseKids = planChildren(baseNode)
    kids.forEach((c, i) => walkSizes(c, baseKids[i]!, t))
  }
  function recordSizes(baseSplit: LayoutNode, kids: LayoutNode[], t: number) {
    const key = (findPlanPath(root, baseSplit) ?? []).join('.')
    const entry = sizes.get(key) ?? {}
    entry[t] = kids.map(c => c.defaultSize ?? 100 / kids.length)
    sizes.set(key, entry)
  }

  for (const t of bands) {
    const r = resolveLayoutAtWidth(prepared, t)
    collapsed[t] = r.collapsed
    buttonIds[t] = r.buttons
    collapseStyle[t] = r.collapseStyle
    walkSizes(r.root, root, t)
  }

  const folds: PlanFold[] = leavesWithLabel(root)
    .map(({ leaf, label }) => ({
      leaf,
      key: (findPlanPath(root, leaf) ?? []).join('.'),
      ...(label ? { label } : {}),
      recipe: normalizeCollapseRecipe(leaf.collapse),
      tiers: bands.filter(t => isLeafCollapsed(leaf, new Set(collapsed[t]))),
    }))
    .filter(f => f.tiers.length > 0)

  const buttons: PlanButton[] = leavesWithLabel(root)
    .map(({ leaf, label }) => ({
      leaf,
      key: (findPlanPath(root, leaf) ?? []).join('.'),
      ...(label ? { label } : {}),
      tiers: bands.filter(t => isLeafButton(leaf, new Set(buttonIds[t]), new Set(collapsed[t]))),
    }))
    .filter(b => b.tiers.length > 0)

  return { tiers: bands, root, collapsed, collapseStyle, sizes, folds, buttonIds, buttons, ignoredShapeTiers }
}

/**
 * Is `node` drawn as nothing of its own at one band (#5687)? A leaf is away when it is
 * folded or a button; a split when every child is. Equals `isSubtreeCollapsed` when the
 * button set is empty.
 */
export function isSubtreeAway(node: LayoutNode, collapsedIds: Set<string>, buttonIds: Set<string>): boolean {
  if (collapsedIds.size + buttonIds.size === 0) return false
  // A split is away when every child is — i.e. when every leaf under it is.
  return leavesWithLabel(node).every(({ leaf }) => isLeafCollapsed(leaf, collapsedIds) || isLeafButton(leaf, buttonIds, collapsedIds))
}

/**
 * Is every leaf under `node` drawn as a button at one width (#5735)? A folded leaf is not a
 * button (folded wins), unlike `isSubtreeAway`. Empty sets ⇒ false.
 */
export function isSubtreeButtons(node: LayoutNode, collapsedIds: Set<string>, buttonIds: Set<string>): boolean {
  if (buttonIds.size === 0) return false
  return leavesWithLabel(node).every(({ leaf }) => isLeafButton(leaf, buttonIds, collapsedIds))
}

/** The plan fields the per-node band helpers read. */
type BandPlan = Pick<LayoutTierPlan, 'tiers' | 'collapsed' | 'buttonIds'>

/** The bands at which `node` is away (folded or all buttons) → its wrapper hides there (#5687). */
export function awayTiers(node: LayoutNode, plan: BandPlan): number[] {
  return plan.tiers.filter(t => isSubtreeAway(node, new Set(plan.collapsed[t]), new Set(plan.buttonIds[t] ?? [])))
}

/** A button drawn in `node`'s place, with the bands it shows at. */
export interface HoistedButton {
  leaf: LayoutLeaf
  /** `findPlanPath(plan.root, leaf).join('.')` (or the walk index when `plan.root` is absent). */
  key: string
  tiers: number[]
}

/**
 * The buttons drawn in `node`'s place in its parent (#5687): every leaf under `node`, in
 * walk order, at the bands where it is a button AND the whole of `node` is away. At the
 * other bands `node` is drawn and its own split draws those buttons, so every block is
 * drawn exactly once per band. Leaves with no such band are dropped.
 */
export function hoistedButtons(node: LayoutNode, plan: BandPlan & { root?: LayoutNode }): HoistedButton[] {
  const sets = plan.tiers.map(t => ({ t, c: new Set(plan.collapsed[t]), b: new Set(plan.buttonIds[t] ?? []) }))
  const away = sets.filter(s => s.b.size > 0 && isSubtreeAway(node, s.c, s.b))
  if (!away.length) return []
  return leavesWithLabel(node)
    .map(({ leaf }, i) => ({
      leaf,
      key: plan.root ? (findPlanPath(plan.root, leaf) ?? [i]).join('.') : String(i),
      tiers: away.filter(s => isLeafButton(leaf, s.b, s.c)).map(s => s.t),
    }))
    .filter(b => b.tiers.length > 0)
}

// --- One given width (#5689) ---------------------------------------------------
//
// The editors draw a layout at a chosen `width` (« Aperçu », the full-screen editor). The
// width is known, so there are no bands: one width's resolution reads like a one-band plan,
// and the per-node band helpers above (`hoistedButtons`, `isSubtreeAway`) answer for it.

/** One width's resolution as a one-band plan (band `0`) for `hoistedButtons` (#5689). */
export function widthBandPlan(resolved: Pick<ResolvedLayout, 'collapsed' | 'buttons'>): BandPlan {
  return { tiers: [0], collapsed: { 0: [...resolved.collapsed] }, buttonIds: { 0: [...resolved.buttons] } }
}

/** Is any leaf under `node` drawn as a button at this width (folded wins)? (#5689) */
export function hasButtonAt(node: LayoutNode, resolved: Pick<ResolvedLayout, 'collapsed' | 'buttons'>): boolean {
  if (!resolved.buttons.length) return false
  const b = new Set(resolved.buttons)
  const c = new Set(resolved.collapsed)
  return leavesWithLabel(node).some(({ leaf }) => isLeafButton(leaf, b, c))
}

/**
 * Each node's width (px) when `root` is drawn `width` wide (#5689) — decides whether a split
 * with a button is below its own stack width there (then it is a column, as on the published
 * page). A vertical split, or a horizontal one below its soft floor (stacked), gives each child
 * its whole width; side by side, the children drawn as a pane share it by their sizes (a child
 * that is only buttons takes none). The buttons' own width is not counted.
 *
 * `gap` (#5851): the layout gap in px. The root is `width - 2·gap` (the outer padding), and a
 * side-by-side row shares its width minus one gap between each two drawn children. `0` (the
 * default) counts no gaps.
 */
export function nodeWidthsAt(
  root: LayoutNode,
  width: number,
  resolved: Pick<ResolvedLayout, 'collapsed' | 'buttons'>,
  registry: CroutonLayoutBlockRegistry,
  gap = 0,
): Map<LayoutNode, number> {
  const out = new Map<LayoutNode, number>()
  const away = (ch: LayoutNode) => isSubtreeAway(ch, new Set(resolved.collapsed), new Set(resolved.buttons))
  const walk = (node: LayoutNode, w: number): void => {
    out.set(node, w)
    const widths = childWidthsAt(node, w, away, registry, gap)
    planChildren(node).forEach((ch, i) => walk(ch, widths[i]!))
  }
  walk(root, Math.max(0, width - 2 * gap))
  return out
}

/** `node`'s children's widths when it is `w` wide (`nodeWidthsAt`): stacked → all `w`, else shared. */
function childWidthsAt(node: LayoutNode, w: number, away: (n: LayoutNode) => boolean, registry: CroutonLayoutBlockRegistry, gap: number): number[] {
  if (node.type !== 'split') return [w]
  if (node.direction === 'vertical' || w < Math.round(deriveSizing(node, registry).softMinWidth)) return node.children.map(() => w)
  return sharedWidths(node, w, away, gap)
}

/** Side by side: the panes share `w` minus their gaps by their sizes; a buttons-only child takes none. */
function sharedWidths(split: LayoutSplit, w: number, away: (n: LayoutNode) => boolean, gap: number): number[] {
  const n = split.children.length
  const shares = split.children.map(ch => (away(ch) ? 0 : (ch.defaultSize ?? 100 / n)))
  const drawn = split.children.filter(ch => !away(ch)).length
  const room = Math.max(0, w - gap * Math.max(0, drawn - 1))
  const total = shares.reduce((a, s) => a + s, 0) || 1
  return shares.map(s => (room * s) / total)
}

// --- Band rules (#4866, #5576) --------------------------------------------------
//
// The published path draws every band at once and lets CSS pick. The responsive
// renderer's host is a named container (`container: <id> / inline-size`, the id from
// `useId()`), and it draws ONE small `<style>` from `layoutBandCss(id, bands)`: per band,
// a container query that points the classes below at that band's inline vars. The rules
// are global, so every class name carries the id. The text holds only the id and
// numbers — never saved strings, and none of `< > & " '`, which Vue's server would
// escape (the hydration bug that removed #2567's per-split style).
//
//   `g-<id>`        a view-mode pane's flex-grow, from its inline `--g-<edge>` vars
//   `k-<id>`        a horizontal view split's `--stack-at`, from its `--s-<edge>` vars
//   `r-<id>`        a vertical view split's row tracks, from its `--r-<edge>` vars
//   `h-<id>-<edge>` hides an element in exactly that band (only ever hides)

/**
 * The rules for one layout's bands. Band 0 is `not (min-width: B)`, a middle band
 * `(min-width: A) and (not (min-width: B))`, the last `(min-width: A)` — so a half
 * pixel (850.5 with an edge at 851) belongs to the smaller band. One band ⇒ bare rules.
 */
export function layoutBandCss(id: string, bands: readonly number[]): string {
  const rules = (a: number) =>
    `.g-${id}{flex-grow:var(--g-${a})}.k-${id}{--stack-at:var(--s-${a})}.r-${id}{grid-template-rows:var(--r-${a})}.h-${id}-${a}{display:none}`
  if (bands.length <= 1) return rules(bands[0] ?? 0)
  return bands.map((a, i) => `@container ${id} ${bandQuery(bands, i)}{${rules(a)}}`).join('')
}

/** Band `i`'s container condition (`bands.length > 1`): `[bands[i], bands[i+1])`. */
function bandQuery(bands: readonly number[], i: number): string {
  const a = bands[i]!
  const b = bands[i + 1]
  if (i === 0) return `(not (min-width: ${b}px))`
  return b === undefined ? `(min-width: ${a}px)` : `(min-width: ${a}px) and (not (min-width: ${b}px))`
}

/**
 * The class of a horizontal split (by its plan path) that draws buttons (#5687); its panes
 * add `-p`, its button groups `-g`. Numbers + id only, like the band classes.
 */
export function stackClass(id: string, key: readonly number[]): string {
  return `t-${id}-r${key.join('-')}`
}

/** One row of a stacked row with a button (#5878): a button group, or a shown pane by its height kind. */
export type StackedRowEntry = 'button' | 'hug' | 'fill'

/**
 * The row tracks of a stacked row that draws a button, in order (#5878) — one pure rule
 * for the published page (`stackedButtonCss`) and a given width (`LayoutRenderer`'s
 * `widthGridStyle`). A button group is `auto`; a `hug` pane `minmax(0, max-content)` (its
 * content, or less when the box is full — then it scrolls inside); a `fill` pane
 * `minmax(<100/(n+1)>%, 1fr)` when a `hug` pane is shown too (`n` = the shown panes, buttons
 * not counted), so a long block cannot squeeze it to nothing, else `minmax(0, 1fr)` (the fill
 * panes share the box). `'none'` for an empty list.
 */
export function stackedRowTracks(entries: readonly StackedRowEntry[]): string {
  const n = entries.filter(e => e !== 'button').length
  const hasHug = entries.includes('hug')
  const floor = Number((100 / (n + 1)).toFixed(4))
  const tracks = entries.map((e) => {
    if (e === 'button') return 'auto'
    if (e === 'hug') return 'minmax(0, max-content)'
    return hasHug ? `minmax(${floor}%, 1fr)` : 'minmax(0, 1fr)'
  })
  return tracks.length ? tracks.join(' ') : 'none'
}

/**
 * A stacked row in a fixed-height box (#5687, #5878). At every band where a horizontal
 * split is stacked (its width below the band's stack threshold `stackAt` — the same number
 * as its `--s-<edge>`), the split becomes a column:
 * - at a band where it draws a button: a one-column grid (`align-content: start`) whose rows
 *   are `stackedRowTracks` — each group of consecutive buttons one wrapping row (its own
 *   height, its place in the order, the layout gap between buttons, no padding), a `hug`
 *   pane as tall as its content, a `fill` pane the rest. A group hidden at the band
 *   (`h-<id>-<edge>`, no button there) and a hidden pane stay out of the rows;
 * - at a band without a button: a nowrap flex column — a `hug` pane (`-h`) `flex: 0 0 auto`,
 *   a `fill` pane `flex: 1 0 auto` (from its inline `min-height`), both at most the box.
 * So a short block no longer stretches over empty space; a long one scrolls inside. The
 * split's own width is read from its nearest container (its pane, or the plan root's
 * wrapper), so this is CSS only. Side by side nothing applies. Only for `bounded`.
 */
export function stackedButtonCss(
  id: string,
  plan: Pick<LayoutTierPlan, 'tiers' | 'collapsed' | 'buttonIds' | 'root'>,
  stackAt: (split: LayoutSplit, tier: number) => number,
  isHug: (node: LayoutNode) => boolean,
): string {
  const out: string[] = []
  const walk = (node: LayoutNode, key: number[]): void => {
    planChildren(node).forEach((c, i) => walk(c, [...key, i]))
    if (node.type !== 'split' || node.direction !== 'horizontal') return
    const childButtons = node.children.map(c => hoistedButtons(c, plan))
    const n = stackClass(id, key)
    plan.tiers.forEach((t, i) => {
      const withButton = childButtons.some(bs => bs.some(b => b.tiers.includes(t)))
      const inner = `@container (not (min-width: ${stackAt(node, t)}px)){` + (withButton
        ? `.${n}{display:grid!important;grid-template-columns:minmax(0,1fr)!important;grid-template-rows:${stackedRowTracks(stackedRowsAt(node, plan, t, childButtons, isHug))}!important;align-content:start!important}`
          + `.${n}-p{min-height:0!important;max-height:none!important}`
          + `.${n}-g:not(.h-${id}-${t}){display:flex!important;flex:0 0 auto;flex-wrap:wrap;align-items:flex-start;gap:var(--ui-layout-gap);padding:0}}`
        : `.${n}{flex-direction:column!important;flex-wrap:nowrap!important}`
          + `.${n}-p{flex:1 0 auto!important;max-height:100%!important}`
          + `.${n}-h{flex:0 0 auto!important}}`)
      out.push(plan.tiers.length > 1 ? `@container ${id} ${bandQuery(plan.tiers, i)}{${inner}}` : inner)
    })
  }
  walk(plan.root, [])
  return out.join('')
}

/**
 * A horizontal split's rows at band `t`, in DOM order (#5878): a run of consecutive away
 * children that shows a button at `t` is one `'button'` (at the run's start, like the
 * renderer's button group), a child that is not away is `'hug'` or `'fill'`. Away children
 * are hidden there, so they are no row of their own.
 */
function stackedRowsAt(
  split: LayoutSplit,
  plan: BandPlan,
  t: number,
  childButtons: HoistedButton[][],
  isHug: (node: LayoutNode) => boolean,
): StackedRowEntry[] {
  const c = new Set(plan.collapsed[t])
  const b = new Set(plan.buttonIds[t] ?? [])
  const away = split.children.map(child => isSubtreeAway(child, c, b))
  // Each away child's run start; the runs where some child shows a button at `t`.
  const starts = away.map((_, j) => awayRunStart(away, j))
  const withButton = new Set(starts.filter((_, j) => away[j] && childButtons[j]!.some(h => h.tiers.includes(t))))
  const buttonHere = (j: number): StackedRowEntry[] => (starts[j] === j && withButton.has(j) ? ['button'] : [])
  return split.children.flatMap((child, j): StackedRowEntry[] => (away[j] ? buttonHere(j) : [isHug(child) ? 'hug' : 'fill']))
}

/** The first child of the run of consecutive away children that child `j` belongs to. */
function awayRunStart(away: readonly boolean[], j: number): number {
  let s = j
  while (s > 0 && away[s - 1]) s--
  return s
}

/** The hide classes for `edges` (ascending, de-duplicated), space-joined (`''` for none). */
export function hideClasses(id: string, edges: readonly number[]): string {
  return [...new Set(edges)].sort((a, b) => a - b).map(e => `h-${id}-${e}`).join(' ')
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

/**
 * A horizontal split's stack threshold at one band, in px (its `--s-<edge>`): the soft floor
 * of the children visible there (`0` when none is). A button's block still counts (#5687).
 */
export function splitStackAt(split: LayoutSplit, collapsedIds: string[], registry: CroutonLayoutBlockRegistry): number {
  const kids = tierVisibleChildren(split, collapsedIds)
  return kids.length ? Math.round(deriveSizing({ ...split, children: kids }, registry).softMinWidth) : 0
}

/** List the blocks placed in a layout root (for the authoring controls). */
export function listBlocks(root: LayoutNode | null, contextLabel?: string): CollapsedPane[] {
  if (!root) return []
  if (root.type === 'leaf') return [{ blockId: root.blockId, ...(contextLabel ? { label: contextLabel } : {}), recipe: normalizeCollapseRecipe(root.collapse) }]
  if (root.type === 'nested') return listBlocks(root.layout.root, root.label ?? contextLabel)
  return root.children.flatMap(c => listBlocks(c, contextLabel))
}
