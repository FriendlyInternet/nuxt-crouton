/**
 * Page-tools groups (#6011) — the layout-group rule for a layout stored whole by
 * the crouton-mcp-toolkit page tools (`add_layout`, `edit_page`, `create_page`).
 *
 * The editor gives a newly placed leaf its group one block at a time
 * (`sourceForNewLeaf` in `layout-groups.ts`, #5264). The page tools receive the
 * whole tree at once and the server does not know which store feeds a block, so a
 * block declares the store it may join (`joinsStore`, crouton-core). The rule:
 *
 * - groups = the distinct leaf sources in tree order (main `root`, then each
 *   breakpoint `root`, depth-first, entering nested layouts); a leaf's block's
 *   declared `source` counts for a leaf with none.
 * - a leaf with a `source` keeps it; else it gets its block's declared `source`
 *   (as the editor's `makeLeaf` does on place); else, when its block declares
 *   `joinsStore: S`, the first group whose store is `S`; else none. A
 *   `joinsStore` never starts a group on its own.
 * - a `nested` node with a `ref` (a saved block's copy, #5338/#5426) is not
 *   filled; its leaves still count for the groups. `tree.sources` and every other
 *   key are copied untouched.
 *
 * Write time only: nothing here runs when a page is drawn, so layouts already
 * saved keep exactly their sources (#5264). Pure — no Vue (it runs on the server).
 */
import type { LayoutBreakpoint, LayoutLeaf, LayoutNested, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { checkLayoutForPlacement, DEFAULT_PLACEMENT_WIDTHS, type LayoutPlacementResult } from './layout-placement-check'

/** Same cap as the other tree walkers — a looping tree can't blow the stack. */
const MAX_DEPTH = 24

/** What the walk needs: the block registry and the tree's groups (filled by the first pass). */
interface JoinContext {
  registry: CroutonLayoutBlockRegistry
  groups: string[]
}

/** The store id of a source (`'bookings#2'` → `'bookings'`). Local: `layoutStoreId` imports vue. */
function storeIdOf(source: string): string {
  return source.split('#')[0] ?? source
}

/** The tree's roots in group order: the main root, then each breakpoint root. */
function rootsOf(tree: LayoutTree): LayoutNode[] {
  const roots: LayoutNode[] = [tree.root]
  for (const bp of tree.breakpoints ?? []) if (bp.root) roots.push(bp.root)
  return roots
}

/** A split's children, or a nested layout's roots (main + breakpoints); a leaf has none. */
function childNodes(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  return node.type === 'nested' ? rootsOf(node.layout) : []
}

/** The group a leaf counts for: its own source, else its block's declared one. */
function leafGroup(leaf: LayoutLeaf, registry: CroutonLayoutBlockRegistry): string | undefined {
  return leaf.source ?? registry[leaf.blockId]?.source
}

function addGroup(seen: string[], source: string | undefined): void {
  if (source && !seen.includes(source)) seen.push(source)
}

function collectGroups(node: LayoutNode, ctx: JoinContext, depth: number): void {
  if (depth > MAX_DEPTH) return
  if (node.type === 'leaf') return addGroup(ctx.groups, leafGroup(node, ctx.registry))
  for (const child of childNodes(node)) collectGroups(child, ctx, depth + 1)
}

/** The first group of store `store`, when the block names one. */
function joinedGroup(store: string | undefined, groups: string[]): string | undefined {
  return store ? groups.find(g => storeIdOf(g) === store) : undefined
}

/** The source a source-less leaf gets: its block's declared `source`, else the group its `joinsStore` joins. */
function sourceFor(leaf: LayoutLeaf, ctx: JoinContext): string | undefined {
  const def = ctx.registry[leaf.blockId]
  if (!def) return undefined
  return def.source || joinedGroup(def.joinsStore, ctx.groups)
}

/** `items` mapped by `fn`, or the same array when no item changed. */
function mapKeep<T>(items: T[], fn: (item: T) => T): T[] {
  const next = items.map(fn)
  return next.some((item, i) => item !== items[i]) ? next : items
}

function fillLeaf(leaf: LayoutLeaf, ctx: JoinContext): LayoutLeaf {
  if (leaf.source) return leaf
  const source = sourceFor(leaf, ctx)
  return source ? { ...leaf, source } : leaf
}

function fillSplit(split: LayoutSplit, ctx: JoinContext, depth: number): LayoutSplit {
  const children = mapKeep(split.children, child => fillNode(child, ctx, depth + 1))
  return children === split.children ? split : { ...split, children }
}

/** A saved block's copy (`ref`) is left as is; an inline nested layout is filled. */
function fillNested(node: LayoutNested, ctx: JoinContext, depth: number): LayoutNested {
  if (node.ref) return node
  const layout = fillTree(node.layout, ctx, depth + 1)
  return layout === node.layout ? node : { ...node, layout }
}

function fillNode(node: LayoutNode, ctx: JoinContext, depth: number): LayoutNode {
  if (depth > MAX_DEPTH) return node
  if (node.type === 'leaf') return fillLeaf(node, ctx)
  return node.type === 'split' ? fillSplit(node, ctx, depth) : fillNested(node, ctx, depth)
}

function fillBreakpoint(bp: LayoutBreakpoint, ctx: JoinContext, depth: number): LayoutBreakpoint {
  if (!bp.root) return bp
  const root = fillNode(bp.root, ctx, depth)
  return root === bp.root ? bp : { ...bp, root }
}

function sameTree(a: LayoutTree, b: LayoutTree): boolean {
  return a.root === b.root && a.breakpoints === b.breakpoints
}

function fillTree(tree: LayoutTree, ctx: JoinContext, depth: number): LayoutTree {
  const next: LayoutTree = { ...tree, root: fillNode(tree.root, ctx, depth) }
  if (tree.breakpoints) next.breakpoints = mapKeep(tree.breakpoints, bp => fillBreakpoint(bp, ctx, depth))
  return sameTree(tree, next) ? tree : next
}

/** The layout tree with the page-tools group rule applied (see the top of this file). */
export function joinStoreGroups(tree: LayoutTree, registry: CroutonLayoutBlockRegistry): LayoutTree {
  const ctx: JoinContext = { registry, groups: [] }
  for (const root of rootsOf(tree)) collectGroups(root, ctx, 0)
  return fillTree(tree, ctx, 0)
}

/** `checkLayoutForPlacement`, then — when it passed — `joinStoreGroups` on the stored tree. */
export function checkLayoutForPageTools(
  input: unknown,
  registry: CroutonLayoutBlockRegistry,
  targetWidths: number[] = DEFAULT_PLACEMENT_WIDTHS,
): LayoutPlacementResult {
  const result = checkLayoutForPlacement(input, registry, targetWidths)
  if (!result.ok || !result.tree) return result
  return { ...result, tree: joinStoreGroups(result.tree, registry) }
}
