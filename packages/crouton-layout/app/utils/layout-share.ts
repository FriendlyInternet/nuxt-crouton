/**
 * « Largeur » (#5763) — the share of its row a block takes, typed as a percent in the block's
 * settings. Pure (no Vue): the page editor's `Layout.vue` reads `leafShareAt` on the root as
 * it is drawn at the shown width, and saves `sizesForShare` with `applySizes` at the edit
 * width, as a splitter drag does.
 *
 * Rules:
 *  - a field only for a leaf whose direct parent is a horizontal split drawn side by side
 *    (`splitStacks`), the leaf neither a button nor folded, with a neighbour drawn as a pane
 *    (every child that is not `isSubtreeButtons` — the page editor draws a folded block as a
 *    pane);
 *  - the value is the leaf's share of the panes, rounded; the neighbour is the next pane, else
 *    the previous one, and only those two change (buttons keep their saved share);
 *  - least = `panelMinSizePct` rounded up, at least 5; most = what the pair holds minus the
 *    neighbour's least, rounded down. The parent's width comes from `nodeWidthsAt` with
 *    `collapsed: []` and only the leaves really drawn as a button;
 *  - every side-by-side row is drawn with the splitter (#5795), so the value is always kept
 *    between least and most (the splitter draws a pane at its least); the percent is of the
 *    panes, without the buttons.
 */
import type { LayoutLeaf, LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { getNode, type NodePath } from './layout-edit'
import {
  isLeafButton,
  isLeafCollapsed,
  isSubtreeButtons,
  nodeWidthsAt,
  type ResolvedLayout,
} from './layout-responsive'
import { minWidthResolver, panelMinSizePct, splitStacks } from './layout-viability'

/** The « Largeur » field for one leaf: percent of the panes in its row. */
export interface LeafShare {
  /** The share shown, a whole percent. */
  value: number
  /** The least the leaf may take (≥ 5). */
  least: number
  /** The most the leaf may take (the pair minus the neighbour's least). */
  most: number
  /** The block's `minWidth` (px), 0 when it has none. */
  minPx: number
  /** The path of the parent split. */
  parentPath: number[]
  /** The leaf's index in the parent. */
  index: number
  /** The neighbour's index in the parent (the one that gives or takes the room). */
  neighbour: number
}

type DrawnSets = Pick<ResolvedLayout, 'collapsed' | 'buttons'>

/** Round up / down with a small allowance, so 28.000000000000004 stays 28. */
const ceilPct = (x: number) => Math.ceil(x - 1e-6)
const floorPct = (x: number) => Math.floor(x + 1e-6)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Every leaf under `node`, through nested boxes. */
function leavesOf(node: LayoutNode): LayoutLeaf[] {
  if (node.type === 'leaf') return [node]
  if (node.type === 'nested') return leavesOf(node.layout.root)
  return node.children.flatMap(leavesOf)
}

/** Each child's saved share, or an even one. */
const shareOf = (children: LayoutNode[], i: number) => children[i]!.defaultSize ?? 100 / children.length

/** The folded and button sets, as `Set`s. */
interface Sets { c: Set<string>, b: Set<string> }

/** A side-by-side split. */
const isRow = (n: LayoutNode | null): n is LayoutSplit => n?.type === 'split' && n.direction === 'horizontal'

/** The horizontal split holding the node at `path`, or null. */
function rowOf(root: LayoutNode, path: NodePath): LayoutSplit | null {
  const parent = path.length > 0 ? getNode(root, path.slice(0, -1)) : null
  return isRow(parent) ? parent : null
}

/** The child at `index` when it is a leaf drawn as a pane (neither folded nor a button), else null. */
function drawnLeaf(parent: LayoutSplit, index: number, { c, b }: Sets): LayoutLeaf | null {
  const leaf = parent.children[index]!
  if (leaf.type !== 'leaf') return null
  return isLeafCollapsed(leaf, c) || isLeafButton(leaf, b, c) ? null : leaf
}

/** The leaf at `path` with its horizontal parent, when the leaf is drawn as a pane there; else null. */
function paneInRow(root: LayoutNode, path: NodePath, sets: Sets): { parent: LayoutSplit, leaf: LayoutLeaf } | null {
  const parent = rowOf(root, path)
  const leaf = parent ? drawnLeaf(parent, path[path.length - 1]!, sets) : null
  return leaf ? { parent: parent!, leaf } : null
}

/** The parent's width as the page editor draws it: folded blocks are panes, only real buttons take none. */
function drawnWidth(root: LayoutNode, parent: LayoutNode, width: number, { c, b }: Sets, registry: CroutonLayoutBlockRegistry, gap: number): number {
  const drawnButtons = leavesOf(root).filter(l => isLeafButton(l, b, c)).map(l => l.id ?? l.blockId)
  return nodeWidthsAt(root, width, { collapsed: [], buttons: drawnButtons }, registry, gap).get(parent) ?? 0
}

/** The next index after `index` for which `isPane` holds, else the previous one, else -1. */
function neighbourOf(count: number, index: number, isPane: (i: number) => boolean): number {
  const after = Array.from({ length: count - index - 1 }, (_, k) => index + 1 + k).find(isPane)
  if (after != null) return after
  return Array.from({ length: index }, (_, k) => index - 1 - k).find(isPane) ?? -1
}

/** A child's share when it is drawn as a pane, else 0. */
const paneShare = (kids: LayoutNode[], i: number, { c, b }: Sets) => (isSubtreeButtons(kids[i]!, c, b) ? 0 : shareOf(kids, i))

/** What the share sums need about one row. */
interface RowCtx { kids: LayoutNode[], index: number, neighbour: number, pw: number, minWidthFor: (id: string) => number, sets: Sets, gap: number }

/** Least, most and the shown value for the leaf in its row, or null when the pair cannot hold both leasts. */
function rangeOf({ kids, index, neighbour, pw, minWidthFor, sets, gap }: RowCtx): Pick<LeafShare, 'value' | 'least' | 'most'> | null {
  const paneSum = kids.reduce((sum, _k, i) => sum + paneShare(kids, i, sets), 0)
  // One gap per line, like the splitter (step 11b): the same floor as a drag stops at.
  const leastOf = (i: number) => Math.max(5, ceilPct(panelMinSizePct('horizontal', kids[i]!, pw, minWidthFor, gap, kids.length)))
  const least = leastOf(index)
  const most = floorPct(((shareOf(kids, index) + shareOf(kids, neighbour)) * 100) / paneSum - leastOf(neighbour))
  if (least > most) return null
  const raw = Math.round((shareOf(kids, index) * 100) / paneSum)
  return { least, most, value: clamp(raw, least, most) }
}

/** The field for a leaf drawn as a pane in a horizontal row, or null when the row stacks or has no pane neighbour. */
function shareInRow(root: LayoutNode, path: NodePath, found: { parent: LayoutSplit, leaf: LayoutLeaf }, width: number, registry: CroutonLayoutBlockRegistry, sets: Sets, gap: number): LeafShare | null {
  const { parent, leaf } = found
  const kids = parent.children
  const index = path[path.length - 1]!
  const pw = drawnWidth(root, parent, width, sets, registry, gap)
  const minWidthFor = minWidthResolver(registry)
  const neighbour = splitStacks(parent, pw, minWidthFor) ? -1 : neighbourOf(kids.length, index, i => !isSubtreeButtons(kids[i]!, sets.c, sets.b))
  if (neighbour < 0) return null
  const range = rangeOf({ kids, index, neighbour, pw, minWidthFor, sets, gap })
  if (!range) return null
  return { ...range, minPx: minWidthFor(leaf.blockId), parentPath: path.slice(0, -1), index, neighbour }
}

/**
 * The « Largeur » field for the leaf at `path` in `root` drawn `width` wide, or null when there is
 * no field. `gap` (#5851) is the layout gap in px: the row's width is worked out as the page draws
 * it (outer padding and the gaps between taken off), so the field is there only where the page
 * draws the row side by side.
 */
export function leafShareAt(
  root: LayoutNode,
  path: NodePath,
  width: number,
  resolved: DrawnSets,
  registry: CroutonLayoutBlockRegistry,
  gap = 0,
): LeafShare | null {
  const sets = { c: new Set(resolved.collapsed), b: new Set(resolved.buttons) }
  const found = paneInRow(root, path, sets)
  return found ? shareInRow(root, path, found, width, registry, sets, gap) : null
}

/** A typed value, rounded and kept between the field's least and most. */
export function clampShare(share: Pick<LeafShare, 'least' | 'most'>, v: number): number {
  return clamp(Math.round(v), share.least, share.most)
}

/**
 * The parent split's new sizes after typing `typed` (already kept between least and most):
 * only the leaf and its neighbour change, their sum stays; every other child keeps its share,
 * written out so a child with no saved size keeps its even share (as a drag saves it).
 */
export function sizesForShare(
  root: LayoutNode,
  share: Pick<LeafShare, 'parentPath' | 'index' | 'neighbour'>,
  typed: number,
  resolved: DrawnSets,
): number[] {
  const parent = getNode(root, share.parentPath)
  if (parent?.type !== 'split') return []
  const kids = parent.children
  const c = new Set(resolved.collapsed)
  const b = new Set(resolved.buttons)
  const paneSum = kids.reduce((sum, k, i) => sum + (isSubtreeButtons(k, c, b) ? 0 : shareOf(kids, i)), 0)
  const pair = shareOf(kids, share.index) + shareOf(kids, share.neighbour)
  const leafNew = (typed / 100) * paneSum
  return kids.map((_k, i) =>
    i === share.index ? leafNew : i === share.neighbour ? pair - leafNew : shareOf(kids, i),
  )
}
