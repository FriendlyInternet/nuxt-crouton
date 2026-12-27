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
 */
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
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

/** One note per outermost row whose drawn children go below each other at width `w`. */
function stackNotesAt(tree: LayoutTree, w: number, registry: CroutonLayoutBlockRegistry, minWidthFor: MinWidthResolver): string[] {
  const r = resolveLayoutAtWidth(prepareTiers(tree), w)
  const visible = partitionCollapsed(r.root, r.collapsed).visible
  if (!visible) return []
  // The default layout gap (#5851): a site that sets another `--ui-layout-gap` can be a few px off.
  const widths = nodeWidthsAt(visible, w, r, registry, LAYOUT_GAP_FALLBACK)
  const b = new Set(r.buttons)
  const c = new Set(r.collapsed)
  const label = (child: LayoutNode) => leavesOf(child)
    .filter(leaf => !isLeafButton(leaf, b, c))
    .map(leaf => registry[leaf.blockId]?.name ?? leaf.blockId)
    .join(' + ')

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
