/**
 * Follow saved blocks (#6054) — a page draws the CURRENT version of each saved
 * block it holds, not the copy it was made with.
 *
 * A saved block on a page is a `nested` node with `ref: 'saved-block-…'` and its
 * own copy in `layout` (`savedBlockCopy`). `followSavedBlocks(tree, rows, blocks)`
 * swaps that copy for the row's tree, in the answer only (the stored page is
 * never rewritten):
 * - every `nested` node whose `ref` has a row: `layout` = the row's tree without
 *   inner `sources`, `label` = the row's name; the node keeps its `ref`,
 *   `defaultSize` and `minSize`. In the main `root` AND every breakpoint `root`,
 *   so `normalizeTierRoots` still sees the same shape and keeps the widths set
 *   at each size.
 * - the box's `sources` follow the page rule of `placeSavedBlock` (shared
 *   `savedBlockSources`); every copy of one `ref` counts as one user.
 * - a saved block inside a saved block follows too: the row's own tree first
 *   (with its `sources`), then the placement. A `ref` already being followed
 *   higher up keeps its stored copy, so nothing loops. Depth cap 24.
 * - a `ref` with no row keeps its copy. A result that fails
 *   `sanitizeLayoutTree` gives back the input. Nothing replaced → the SAME object.
 *
 * Pure, no Vue at run time: it runs on the server (crouton-pages' page reads).
 */
import type { LayoutBreakpoint, LayoutNested, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import { drawnGroups, savedBlockCopy, savedBlockSources, type SavedLayoutBlock } from './layout-groups'
import { withDefaultSource } from './layout-sources'

/** Same cap as the other tree walkers. */
const MAX_DEPTH = 24

type Rows = ReadonlyMap<string, SavedLayoutBlock>

/** The tree with every saved block it holds replaced by its current row (see the top of this file). */
export function followSavedBlocks(
  tree: LayoutTree,
  savedBlocks: readonly SavedLayoutBlock[],
  blocks: CroutonLayoutBlockRegistry,
): LayoutTree {
  if (!savedBlocks.length) return tree
  const rows: Rows = new Map(savedBlocks.map(row => [row.id, row]))
  const next = followTree(tree, rows, blocks, new Set(), 0)
  if (next === tree) return tree
  return sanitizeLayoutTree(next) ? next : tree
}

/** The refs of `tree` that have a row and aren't being followed higher up, in walk order. */
function refsToFollow(tree: LayoutTree, rows: Rows, following: ReadonlySet<string>): string[] {
  const refs: string[] = []
  const add = (ref: string) => {
    if (rows.has(ref) && !following.has(ref) && !refs.includes(ref)) refs.push(ref)
  }
  treeRoots(tree).forEach(root => visitRefs(root, add, 0))
  return refs
}

/** Call `add` for each saved-block node's ref (through splits and plain nested layouts, not into a saved block). */
function visitRefs(node: LayoutNode, add: (ref: string) => void, depth: number): void {
  if (depth > MAX_DEPTH) return
  if (node.type === 'nested' && node.ref) return add(node.ref)
  refWalkChildren(node).forEach(child => visitRefs(child, add, depth + 1))
}

/** Where a ref search goes on: a split's children, a plain nested layout's roots; never into a saved block. */
function refWalkChildren(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  return node.type === 'nested' && !node.ref ? treeRoots(node.layout) : []
}

function treeRoots(t: LayoutTree): LayoutNode[] {
  return [t.root, ...(t.breakpoints ?? []).flatMap(bp => (bp.root ? [bp.root] : []))]
}

/**
 * The saved blocks a block's own editor must not offer (#6122): `id` itself plus every
 * row whose tree reaches `id`, directly or through other rows. Refs are counted the way
 * the saved-block PUT's `refsOfTree` counts them: every `nested` node's `ref`, also inside
 * the stored copy of another saved block, in the main root and every breakpoint root.
 * Pure; a mutual pair stops once both are in.
 */
export function savedBlocksHolding(id: string, rows: readonly SavedLayoutBlock[]): Set<string> {
  const held = new Set([id])
  const refs = new Map(rows.map(row => [row.id, refsIn(row.tree)]))
  let next = nextHolder(rows, refs, held)
  while (next) {
    held.add(next)
    next = nextHolder(rows, refs, held)
  }
  return held
}

/** A row not yet in `held` whose tree holds one of `held`, or undefined. */
function nextHolder(rows: readonly SavedLayoutBlock[], refs: ReadonlyMap<string, Set<string>>, held: ReadonlySet<string>): string | undefined {
  return rows.find(row => !held.has(row.id) && holdsAny(refs.get(row.id), held))?.id
}

function holdsAny(refs: Set<string> | undefined, held: ReadonlySet<string>): boolean {
  return [...(refs ?? [])].some(ref => held.has(ref))
}

/** Every `nested` node's `ref` in a tree, entering every nested layout (saved-block copies too). */
function refsIn(tree: LayoutTree | undefined, out = new Set<string>(), depth = 0): Set<string> {
  if (tree?.root) treeRoots(tree).forEach(root => refsInNode(root, out, depth))
  return out
}

type RefWalker = (node: never, out: Set<string>, depth: number) => void

/** One ref walker per node type that can hold a saved block; a leaf holds none. */
const REF_WALKERS: Partial<Record<LayoutNode['type'], RefWalker>> = {
  split: (node: LayoutSplit, out, depth) => node.children.forEach(child => refsInNode(child, out, depth + 1)),
  nested: (node: LayoutNested, out, depth) => {
    addSource(out, node.ref)
    refsIn(node.layout, out, depth + 1)
  },
}

function refsInNode(node: LayoutNode, out: Set<string>, depth: number): void {
  if (depth > MAX_DEPTH) return
  REF_WALKERS[node.type]?.(node as never, out, depth)
}

function followTree(tree: LayoutTree, rows: Rows, blocks: CroutonLayoutBlockRegistry, following: ReadonlySet<string>, depth: number): LayoutTree {
  if (depth > MAX_DEPTH) return tree
  const refs = refsToFollow(tree, rows, following)
  return refs.reduce((t, ref) => followRef(t, ref, rows, blocks, following, depth), tree)
}

/** Replace every copy of `ref` in `tree` with the row's current copy, and settle `sources`. */
function followRef(
  tree: LayoutTree,
  ref: string,
  rows: Rows,
  blocks: CroutonLayoutBlockRegistry,
  following: ReadonlySet<string>,
  depth: number,
): LayoutTree {
  const row = rows.get(ref)!
  const rowTree = followTree(row.tree, rows, blocks, new Set([...following, ref]), depth + 1)
  const { copy, settings } = savedBlockCopy({ ...row, tree: rowTree })
  const sources = savedBlockSources(tree.sources, {
    boxGroups: drawnGroups(tree.root, blocks),
    restGroups: groupsOutside(tree.root, ref, blocks),
    blockGroups: drawnGroups(copy.layout.root, blocks),
    settings,
  })
  const swap = (node: LayoutNode) => replaceRef(node, ref, copy, 0)
  return withSources({ ...tree, root: swap(tree.root), ...breakpointsKey(tree.breakpoints, swap) }, sources)
}

/** `{ breakpoints }` with each root swapped, or `{}` when the tree has none. */
function breakpointsKey(bps: LayoutBreakpoint[] | undefined, swap: (n: LayoutNode) => LayoutNode): { breakpoints?: LayoutBreakpoint[] } {
  if (!bps) return {}
  return { breakpoints: bps.map(bp => (bp.root ? { ...bp, root: swap(bp.root) } : bp)) }
}

function withSources(tree: LayoutTree, sources: LayoutTree['sources']): LayoutTree {
  const { sources: _old, ...rest } = tree
  return sources ? { ...rest, sources } : rest
}

/** The groups drawn in `root` outside every copy of `ref` (block defaults filled). */
function groupsOutside(root: LayoutNode, ref: string, blocks: CroutonLayoutBlockRegistry): Set<string> {
  const out = new Set<string>()
  collectOutside(withDefaultSource(root, blocks), ref, out, 0)
  return out
}

function collectOutside(node: LayoutNode, ref: string, out: Set<string>, depth: number): void {
  if (depth > MAX_DEPTH || isCopyOf(node, ref)) return
  if (node.type === 'leaf') return addSource(out, node.source)
  innerNodes(node).forEach(child => collectOutside(child, ref, out, depth + 1))
}

function isCopyOf(node: LayoutNode, ref: string): boolean {
  return node.type === 'nested' && node.ref === ref
}

function addSource(out: Set<string>, source: string | undefined): void {
  if (source) out.add(source)
}

/** A split's children, or a nested node's root (the same walk as `layoutGroups`). */
function innerNodes(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  return node.type === 'nested' ? [node.layout.root] : []
}

type Replacer = (node: never, ref: string, copy: LayoutNested, depth: number) => LayoutNode

/** One replacer per node type that can hold a saved block; a leaf is returned as it is. */
const REPLACERS: Partial<Record<LayoutNode['type'], Replacer>> = {
  split: (node: LayoutSplit, ref, copy, depth) => ({ ...node, children: node.children.map(c => replaceRef(c, ref, copy, depth + 1)) }),
  nested: replaceNested,
}

/** `node` with every saved-block node of `ref` replaced by `copy` (keeping its own sizes). */
function replaceRef(node: LayoutNode, ref: string, copy: LayoutNested, depth: number): LayoutNode {
  const replace = depth > MAX_DEPTH ? undefined : REPLACERS[node.type]
  return replace ? replace(node as never, ref, copy, depth) : node
}

/** The copy of `ref` replaced; another saved block kept; a plain nested layout entered. */
function replaceNested(node: LayoutNested, ref: string, copy: LayoutNested, depth: number): LayoutNode {
  if (node.ref === ref) return placedCopy(node, copy)
  return node.ref ? node : { ...node, layout: replaceInTree(node.layout, ref, copy, depth + 1) }
}

function replaceInTree(t: LayoutTree, ref: string, copy: LayoutNested, depth: number): LayoutTree {
  const swap = (n: LayoutNode) => replaceRef(n, ref, copy, depth)
  return { ...t, root: swap(t.root), ...breakpointsKey(t.breakpoints, swap) }
}

/** The row's copy in the place of `node`: its `ref`, `defaultSize` and `minSize` stay. */
function placedCopy(node: LayoutNested, copy: LayoutNested): LayoutNested {
  const placed: LayoutNested = { ...copy, ref: node.ref }
  if (node.defaultSize !== undefined) placed.defaultSize = node.defaultSize
  if (node.minSize !== undefined) placed.minSize = node.minSize
  return placed
}
