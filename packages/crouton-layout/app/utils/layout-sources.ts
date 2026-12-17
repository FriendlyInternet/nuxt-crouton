/**
 * Default layout-store sources (#5206).
 *
 * The rule: a layout leaf with no `source` reads the `source` its block declares
 * in `croutonLayoutBlocks` (`CroutonLayoutBlockDefinition.source`); a leaf that
 * names a source keeps it; a block that declares none gets none. `makeLeaf`
 * seeds it when a block is placed; these helpers fill it when a layout is shown,
 * so trees saved before a block declared a source still get their data.
 *
 * Pure (no Vue). Both return the SAME object when nothing changes, so they are
 * cheap inside computeds.
 */
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutSplit, LayoutNested, LayoutStoreEntry, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { normalizeTierRoots } from './layout-responsive'

/** Same cap as `collectLayoutStores` — a looping tree can't blow the stack. */
const MAX_DEPTH = 24

/** Fill the default source on one node (a leaf, a split's children, a nested layout). */
export function withDefaultSource(
  node: LayoutNode,
  blocks: CroutonLayoutBlockRegistry,
): LayoutNode {
  return fillNode(node, blocks, 0)
}

/** Fill default sources across a whole tree: its root and every breakpoint root. */
export function withDefaultSources(
  tree: LayoutTree,
  blocks: CroutonLayoutBlockRegistry,
): LayoutTree {
  return fillTree(tree, blocks, 0)
}

/**
 * The store copies a saved page needs, from what is DRAWN only (#5264): checkpoint
 * roots are first made sizes-only copies of the main root (`normalizeTierRoots`;
 * a different-shape root is never drawn, so it is dropped), then default sources
 * are filled and the copies collected. So an old checkpoint still naming a group
 * the main root left no longer loads data nobody sees.
 */
export function collectDrawnLayoutStores(
  tree: LayoutTree,
  blocks: CroutonLayoutBlockRegistry,
): LayoutStoreEntry[] {
  return collectLayoutStores(withDefaultSources(normalizeTierRoots(tree), blocks))
}

/** `items` mapped by `fn`, or the same array when every item came back unchanged. */
function mapSame<T>(items: T[], fn: (item: T) => T): T[] {
  const next = items.map(fn)
  return next.some((item, i) => item !== items[i]) ? next : items
}

function fillTree(tree: LayoutTree, blocks: CroutonLayoutBlockRegistry, depth: number): LayoutTree {
  if (depth > MAX_DEPTH) return tree
  const root = fillNode(tree.root, blocks, depth)
  const breakpoints = fillBreakpoints(tree.breakpoints, blocks, depth)
  // `breakpoints` only differs from the input when it exists, so no undefined key is added.
  return root === tree.root && breakpoints === tree.breakpoints ? tree : { ...tree, root, breakpoints }
}

function fillBreakpoints(
  bps: LayoutBreakpoint[] | undefined,
  blocks: CroutonLayoutBlockRegistry,
  depth: number,
): LayoutBreakpoint[] | undefined {
  if (!bps) return bps
  return mapSame(bps, bp => fillBreakpoint(bp, blocks, depth))
}

function fillBreakpoint(bp: LayoutBreakpoint, blocks: CroutonLayoutBlockRegistry, depth: number): LayoutBreakpoint {
  if (!bp.root) return bp
  const root = fillNode(bp.root, blocks, depth)
  return root === bp.root ? bp : { ...bp, root }
}

type Filler = (node: never, blocks: CroutonLayoutBlockRegistry, depth: number) => LayoutNode

/** One filler per node type; an unknown type is returned as it is. */
const FILLERS: Record<LayoutNode['type'], Filler> = {
  leaf: (node: LayoutLeaf, blocks) => fillLeaf(node, blocks),
  split: fillSplit,
  nested: fillNested,
}

function fillNode(node: LayoutNode, blocks: CroutonLayoutBlockRegistry, depth: number): LayoutNode {
  const filler = depth > MAX_DEPTH ? undefined : FILLERS[node.type]
  return filler ? filler(node as never, blocks, depth) : node
}

function fillLeaf(leaf: LayoutLeaf, blocks: CroutonLayoutBlockRegistry): LayoutLeaf {
  if (leaf.source) return leaf
  const source = blocks[leaf.blockId]?.source
  return source ? { ...leaf, source } : leaf
}

function fillSplit(split: LayoutSplit, blocks: CroutonLayoutBlockRegistry, depth: number): LayoutSplit {
  const children = mapSame(split.children, child => fillNode(child, blocks, depth + 1))
  return children === split.children ? split : { ...split, children }
}

function fillNested(nested: LayoutNested, blocks: CroutonLayoutBlockRegistry, depth: number): LayoutNested {
  const layout = fillTree(nested.layout, blocks, depth + 1)
  return layout === nested.layout ? nested : { ...nested, layout }
}
