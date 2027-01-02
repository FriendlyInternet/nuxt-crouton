/**
 * Placement check for an agent-authored layout (#3982, #5821) — the gate the MCP
 * `add_layout` tool runs before a layout block lands in a live page. It follows
 * what the published page really does with the layout:
 *
 * - `errors` (refuse, `ok: false`) only for what can't be drawn: input that
 *   `parseLayoutTree` rejects, and a leaf (main or breakpoint `root`) naming an
 *   unregistered block.
 * - `warnings` (never refuse) for what the page ignores: a `buttons` / `collapsed`
 *   id that is no pane id and no block id of the main `root` (nested leaves
 *   included), and a breakpoint `root` with another shape (`ignoredShapeTiers` —
 *   at a width only the sizes may differ).
 * - `notes` (information) per target width: the blocks of the outermost row that
 *   goes below each other there. Resolved as the page does: `resolveLayoutAtWidth`
 *   on `prepareTiers`, folded blocks dropped (`partitionCollapsed`), each node's
 *   width from `nodeWidthsAt`, then `splitStacks` (a button's block still counts
 *   for the threshold, but buttons are not named and don't count as a drawn child).
 *
 * Known limit: `nodeWidthsAt` shares a row's width by size and ignores smallest
 * widths, so a row inside a row can stack on the page without a note. Pure.
 *
 * `newlyStacked` (#6149) compares two layouts for the page tools' `edit_page replace`
 * (it shares `resolveAt` with the notes):
 * the pairs of drawn blocks the change pushed below each other. Same known limit:
 * `nodeWidthsAt` shares by size and ignores smallest widths, so very uneven sizes
 * around an inner row can give a different answer than the page.
 */
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { parseLayoutTree } from './layout-serialize'
import { LAYOUT_GAP_FALLBACK } from './layout-gap'
import { minWidthResolver, splitStacks, type MinWidthResolver } from './layout-viability'
import {
  isLeafButton,
  isSubtreeAway,
  nodeWidthsAt,
  partitionCollapsed,
  planLayoutTiers,
  prepareTiers,
  resolveLayoutAtWidth,
} from './layout-responsive'

export interface LayoutPlacementResult {
  ok: boolean
  /** The sanitised tree, when it parsed. */
  tree?: LayoutTree
  /** Why it is refused: not a layout, or an unknown block. */
  errors: string[]
  /** Parts of the layout the page would ignore — never refuse. */
  warnings: string[]
  /** Per target width, the blocks that go below each other there (information). */
  notes: string[]
}

export const DEFAULT_PLACEMENT_WIDTHS = [1280, 768, 375]

/** A node's children for a walk: split children, or a nested layout's root. */
function childrenOf(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  if (node.type === 'nested') return [node.layout.root]
  return []
}

function collectBlockIds(node: LayoutNode, out: string[]): void {
  if (node.type === 'leaf') out.push(node.blockId)
  else for (const child of childrenOf(node)) collectBlockIds(child, out)
}

/** Every leaf's pane id (when set) and block id, nested leaves included. */
function collectPaneIds(node: LayoutNode, out: Set<string>): void {
  if (node.type === 'leaf') {
    if (node.id) out.add(node.id)
    out.add(node.blockId)
  }
  else for (const child of childrenOf(node)) collectPaneIds(child, out)
}

function leavesOf(node: LayoutNode): LayoutLeaf[] {
  if (node.type === 'leaf') return [node]
  return childrenOf(node).flatMap(leavesOf)
}

/** What the page would ignore: unknown `buttons` / `collapsed` names, other-shape breakpoint roots. */
function ignoredWarnings(tree: LayoutTree): string[] {
  const known = new Set<string>()
  collectPaneIds(tree.root, known)
  const names = (tree.breakpoints ?? []).flatMap(bp => unknownNames(bp, known))
  const shapes = planLayoutTiers(tree).ignoredShapeTiers.map(w =>
    `the arrangement from ${w}px is ignored: at a width only the sizes (defaultSize) can differ, the page keeps the main layout's blocks and order`)
  return [...names, ...shapes]
}

const NAME_LISTS = ['buttons', 'collapsed'] as const

/** One breakpoint's `buttons` / `collapsed` names that are not in the layout. */
function unknownNames(bp: LayoutBreakpoint, known: Set<string>): string[] {
  return NAME_LISTS.flatMap(list => (bp[list] ?? [])
    .filter(id => !known.has(id))
    .map(id => `${list} at ${bp.minWidth}px: "${id}" is not in this layout — the page ignores it`))
}

/** A layout as the page draws it at width `w`: folds dropped, node widths, button / folded sets, a child's label. */
interface ResolvedAt {
  /** The resolved root at `w`, folded blocks still in (for counting blocks). */
  root: LayoutNode
  visible: LayoutNode
  widths: Map<LayoutNode, number>
  buttons: Set<string>
  collapsed: Set<string>
  label: (child: LayoutNode) => string
}

function resolveAt(tree: LayoutTree, w: number, registry: CroutonLayoutBlockRegistry): ResolvedAt | null {
  const r = resolveLayoutAtWidth(prepareTiers(tree), w)
  const visible = partitionCollapsed(r.root, r.collapsed).visible
  if (!visible) return null
  // The default layout gap (#5851): a site that sets another `--ui-layout-gap` can be a few px off.
  const widths = nodeWidthsAt(visible, w, r, registry, LAYOUT_GAP_FALLBACK)
  const buttons = new Set(r.buttons)
  const collapsed = new Set(r.collapsed)
  const label = (child: LayoutNode) => leavesOf(child)
    .filter(leaf => !isLeafButton(leaf, buttons, collapsed))
    .map(leaf => registry[leaf.blockId]?.name ?? leaf.blockId)
    .join(' + ')
  return { root: r.root, visible, widths, buttons, collapsed, label }
}

/** One note per outermost row whose drawn children go below each other at width `w`. */
function stackNotesAt(tree: LayoutTree, w: number, registry: CroutonLayoutBlockRegistry, minWidthFor: MinWidthResolver): string[] {
  const at = resolveAt(tree, w, registry)
  if (!at) return []
  const { visible, widths, buttons: b, collapsed: c, label } = at

  const notes: string[] = []
  const walk = (node: LayoutNode): void => {
    if (node.type === 'split' && splitStacks(node, widths.get(node) ?? w, minWidthFor)) {
      const drawn = node.children.filter(ch => !isSubtreeAway(ch, c, b))
      if (drawn.length >= 2) {
        notes.push(`at ${w}px these go below each other: ${drawn.map(label).join(' / ')}`)
        return
      }
    }
    for (const child of childrenOf(node)) walk(child)
  }
  walk(visible)
  return notes
}

/** The path from `root` down to `target` (both included), or `[]` when it is not there. */
function pathTo(root: LayoutNode, target: LayoutNode): LayoutNode[] {
  if (root === target) return [root]
  for (const child of childrenOf(root)) {
    const p = pathTo(child, target)
    if (p.length) return [root, ...p]
  }
  return []
}

/** The nearest node holding both leaves: the last node both paths share. */
function commonNode(root: LayoutNode, a: LayoutNode, b: LayoutNode): LayoutNode | undefined {
  const pb = pathTo(root, b)
  return pathTo(root, a).filter((n, i) => pb[i] === n).pop()
}

/** A horizontal split (a row). */
function isRow(node: LayoutNode | undefined): node is LayoutSplit {
  return node !== undefined && node.type === 'split' && node.direction === 'horizontal'
}

type PairState = 'side' | 'stacked' | 'other'

/** How two drawn leaves sit at width `w`: by their nearest common split. */
function pairState(at: ResolvedAt, w: number, minWidthFor: MinWidthResolver, a: LayoutNode, b: LayoutNode): { state: PairState, split?: LayoutSplit } {
  const split = commonNode(at.visible, a, b)
  if (!isRow(split)) return { state: 'other' }
  return { state: splitStacks(split, at.widths.get(split) ?? w, minWidthFor) ? 'stacked' : 'side', split }
}

/** The drawn leaves of a resolved layout (not folded, not a button). */
function drawnLeaves(at: ResolvedAt): LayoutLeaf[] {
  return leavesOf(at.visible).filter(leaf => !isLeafButton(leaf, at.buttons, at.collapsed))
}

function countBy<T>(items: T[], key: (item: T) => string | undefined): Map<string, number> {
  const out = new Map<string, number>()
  for (const item of items) {
    const k = key(item)
    if (k !== undefined) out.set(k, (out.get(k) ?? 0) + 1)
  }
  return out
}

/**
 * Each drawn leaf of `after` with its drawn leaf in `before`: by pane `id` when that id
 * occurs once in both on the same `blockId`, else by `blockId` when it occurs once in
 * both, else none. Counted over each resolved root, folded blocks included.
 */
function matchLeaves(before: ResolvedAt, after: ResolvedAt): Map<LayoutLeaf, LayoutLeaf> {
  const b = indexLeaves(before.root)
  const a = indexLeaves(after.root)
  const bDrawn = new Set(drawnLeaves(before))
  const pick = (leaf: LayoutLeaf): LayoutLeaf | undefined => {
    const m = matchById(leaf, b, a) ?? matchByBlock(leaf, b, a)
    return m && bDrawn.has(m) ? m : undefined
  }
  const out = new Map<LayoutLeaf, LayoutLeaf>()
  for (const leaf of drawnLeaves(after)) {
    const m = pick(leaf)
    if (m) out.set(leaf, m)
  }
  return out
}

interface LeafIndex {
  all: LayoutLeaf[]
  ids: Map<string, number>
  blocks: Map<string, number>
}

/** A root's leaves (folded included) with how often each pane id and block id occurs. */
function indexLeaves(root: LayoutNode): LeafIndex {
  const all = leavesOf(root)
  return { all, ids: countBy(all, l => l.id), blocks: countBy(all, l => l.blockId) }
}

/** `key` occurs exactly once in every count. */
function uniqueIn(counts: Array<Map<string, number>>, key: string | undefined): boolean {
  return key !== undefined && counts.every(c => c.get(key) === 1)
}

/** The `before` leaf with the same pane id, when that id is unique on both sides and on the same block. */
function matchById(leaf: LayoutLeaf, b: LeafIndex, a: LeafIndex): LayoutLeaf | undefined {
  if (!uniqueIn([b.ids, a.ids], leaf.id)) return undefined
  const other = b.all.find(l => l.id === leaf.id)
  return other?.blockId === leaf.blockId ? other : undefined
}

/** The `before` leaf with the same block id, when that block occurs once on both sides. */
function matchByBlock(leaf: LayoutLeaf, b: LeafIndex, a: LeafIndex): LayoutLeaf | undefined {
  return uniqueIn([b.blocks, a.blocks], leaf.blockId) ? b.all.find(l => l.blockId === leaf.blockId) : undefined
}

/** The row of `after` that stacks a pair which sat side by side in `before`, if it does. */
function newlyStackedRow(b: ResolvedAt, a: ResolvedAt, w: number, minWidthFor: MinWidthResolver, was: [LayoutNode, LayoutNode], now: [LayoutNode, LayoutNode]): LayoutSplit | undefined {
  if (pairState(b, w, minWidthFor, ...was).state !== 'side') return undefined
  const after = pairState(a, w, minWidthFor, ...now)
  return after.state === 'stacked' ? after.split : undefined
}

/** Per stacking row of `after`, the leaves of the counted pairs in it. */
function countedPairs(b: ResolvedAt, a: ResolvedAt, w: number, minWidthFor: MinWidthResolver): Map<LayoutNode, Set<LayoutLeaf>> {
  const matched = [...matchLeaves(b, a)]
  const counted = new Map<LayoutNode, Set<LayoutLeaf>>()
  matched.forEach(([x, xb], i) => {
    for (const [y, yb] of matched.slice(i + 1)) {
      const row = newlyStackedRow(b, a, w, minWidthFor, [xb, yb], [x, y])
      if (row) addLeaves(counted, row, [x, y])
    }
  })
  return counted
}

function addLeaves(map: Map<LayoutNode, Set<LayoutLeaf>>, key: LayoutNode, leaves: LayoutLeaf[]): void {
  const set = map.get(key) ?? new Set<LayoutLeaf>()
  for (const leaf of leaves) set.add(leaf)
  map.set(key, set)
}

function blockName(registry: CroutonLayoutBlockRegistry, leaf: LayoutLeaf): string {
  return registry[leaf.blockId]?.name ?? leaf.blockId
}

/** One row's line: the counted leaves per child (` + ` inside, ` / ` between), empty children left out. */
function stackLine(split: LayoutSplit, counted: Set<LayoutLeaf>, w: number, registry: CroutonLayoutBlockRegistry): string {
  const names = split.children
    .map(ch => leavesOf(ch).filter(l => counted.has(l)).map(l => blockName(registry, l)).join(' + '))
    .filter(Boolean)
  return `at ${w}px your change makes these go below each other, they sat side by side before: ${names.join(' / ')}`
}

/** The lines at one width: per row of `after` that stacks pairs which sat side by side in `before`. */
function newlyStackedAt(before: LayoutTree, after: LayoutTree, w: number, registry: CroutonLayoutBlockRegistry, minWidthFor: MinWidthResolver): string[] {
  const b = resolveAt(before, w, registry)
  const a = resolveAt(after, w, registry)
  if (!b || !a) return []
  const counted = countedPairs(b, a, w, minWidthFor)
  const lines: string[] = []
  const walk = (node: LayoutNode): void => {
    const set = counted.get(node)
    if (set && isRow(node)) lines.push(stackLine(node, set, w, registry))
    for (const child of childrenOf(node)) walk(child)
  }
  walk(a.visible)
  return lines
}

/**
 * The pairs of drawn blocks (not folded, not a button) that sat side by side in
 * `before` and go below each other in `after` (#6149), one line per width and
 * stacking row of `after`. A pair sits side by side when its nearest common split is
 * a horizontal split that does not stack there, and is stacked when that split does
 * stack — so a vertical split in `after` is never a line, and a pair in an inner row
 * is found whatever the outer row does. Blocks are matched by unique pane id (same
 * block), else by unique block id; a block only in `after` is never named. Either
 * side that `parseLayoutTree` rejects gives `[]`.
 */
export function newlyStacked(
  before: unknown,
  after: unknown,
  registry: CroutonLayoutBlockRegistry,
  targetWidths: number[] = DEFAULT_PLACEMENT_WIDTHS
): string[] {
  const b = parseLayoutTree(before)
  const a = parseLayoutTree(after)
  if (!b || !a) return []
  const minWidthFor = minWidthResolver(registry)
  return targetWidths.flatMap(w => newlyStackedAt(b, a, w, registry, minWidthFor))
}

export function checkLayoutForPlacement(
  input: unknown,
  registry: CroutonLayoutBlockRegistry,
  targetWidths: number[] = DEFAULT_PLACEMENT_WIDTHS
): LayoutPlacementResult {
  const tree = parseLayoutTree(input)
  if (!tree) return { ok: false, errors: ['not a valid layout'], warnings: [], notes: [] }

  const errors: string[] = []

  const ids: string[] = []
  collectBlockIds(tree.root, ids)
  for (const bp of tree.breakpoints ?? []) if (bp.root) collectBlockIds(bp.root, ids)
  const unknown = [...new Set(ids)].filter(id => !registry[id])
  for (const id of unknown) errors.push(`unknown block "${id}" (use list_layout_blocks)`)

  const warnings = ignoredWarnings(tree)

  const minWidthFor = minWidthResolver(registry)
  const notes: string[] = []
  for (const w of targetWidths) notes.push(...stackNotesAt(tree, w, registry, minWidthFor))

  return { ok: errors.length === 0, tree, errors, warnings, notes }
}
