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
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutSplit, LayoutNested, LayoutSourceSettings, LayoutStoreEntry, LayoutTree } from '@fyit/crouton-core/app/types/layout'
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

type Sources = LayoutTree['sources']

/**
 * Move every nested layout's `sources` onto the box, then strip them (#5338) —
 * so a box saved as a block keeps loading the same data while its copy carries
 * no settings of its own.
 *
 * Walks the nested layouts inside `node` level by level, outer level first, in
 * the same order as `collectLayoutStores` (walk order within a level; each
 * nested tree's `root`, then its `breakpoints[].root`; then the next level). A
 * nested key the box (or an earlier level) already names is NOT copied — the
 * same first-writer-wins rule, so the store options the box loads are
 * unchanged. Returns the root with every nested `layout.sources` removed at any
 * depth. Returns the SAME objects when nothing changes.
 */
export function liftNestedSources(node: LayoutNode, sources: Sources): { root: LayoutNode, sources: Sources } {
  const added = nestedEntries(node, sources)
  const lifted = Object.keys(added).length ? { ...sources, ...added } : sources
  return { root: stripNode(node, 0), sources: lifted }
}

/** The nested `sources` entries the box doesn't name yet, outer level first, first writer wins. */
function nestedEntries(node: LayoutNode, sources: Sources): Record<string, LayoutSourceSettings> {
  const added: Record<string, LayoutSourceSettings> = {}
  const taken = new Set(Object.keys(sources ?? {}))
  let level: LayoutTree[] = nestedTreesIn([node])
  for (let depth = 0; level.length && depth <= MAX_DEPTH; depth++) {
    level.forEach(t => takeNew(t.sources, taken, added))
    level = level.flatMap(t => nestedTreesIn(treeRoots(t)))
  }
  return added
}

/** Copy each entry of `from` whose key is not `taken` yet into `into`. */
function takeNew(from: Sources, taken: Set<string>, into: Record<string, LayoutSourceSettings>): void {
  for (const [key, value] of Object.entries(from ?? {})) {
    if (taken.has(key)) continue
    taken.add(key)
    into[key] = value
  }
}

/** A tree's root and its breakpoint roots, in that order. */
function treeRoots(t: LayoutTree): LayoutNode[] {
  return [t.root, ...(t.breakpoints ?? []).flatMap(bp => (bp.root ? [bp.root] : []))]
}

/** The nested trees directly under these nodes (through splits, not into nested nodes), in walk order. */
function nestedTreesIn(nodes: LayoutNode[]): LayoutTree[] {
  const out: LayoutTree[] = []
  const visit = (n: LayoutNode, depth: number): void => {
    if (depth > MAX_DEPTH) return
    if (n.type === 'nested') out.push(n.layout)
    else if (n.type === 'split') n.children.forEach(c => visit(c, depth + 1))
  }
  nodes.forEach(n => visit(n, 0))
  return out
}

type Stripper = (node: never, depth: number) => LayoutNode

/** One stripper per node type that can hold a nested layout; a leaf is returned as it is. */
const STRIPPERS: Partial<Record<LayoutNode['type'], Stripper>> = {
  split: stripSplit,
  nested: stripNested,
}

/** `node` with every nested layout's `sources` removed, at any depth. */
function stripNode(node: LayoutNode, depth: number): LayoutNode {
  const strip = depth > MAX_DEPTH ? undefined : STRIPPERS[node.type]
  return strip ? strip(node as never, depth) : node
}

function stripSplit(split: LayoutSplit, depth: number): LayoutSplit {
  const children = mapSame(split.children, c => stripNode(c, depth + 1))
  return children === split.children ? split : { ...split, children }
}

function stripNested(nested: LayoutNested, depth: number): LayoutNested {
  const layout = stripTree(nested.layout, depth + 1)
  return layout === nested.layout ? nested : { ...nested, layout }
}

function stripTree(t: LayoutTree, depth: number): LayoutTree {
  const root = stripNode(t.root, depth)
  const breakpoints = stripBreakpoints(t.breakpoints, depth)
  const same = root === t.root && breakpoints === t.breakpoints
  return same && !('sources' in t) ? t : rebuildTree(t, root, breakpoints)
}

/** `t` without its `sources`, with the stripped root and breakpoints. */
function rebuildTree(t: LayoutTree, root: LayoutNode, breakpoints: LayoutBreakpoint[] | undefined): LayoutTree {
  const { sources: _dropped, ...rest } = t
  return breakpoints ? { ...rest, root, breakpoints } : { ...rest, root }
}

function stripBreakpoints(bps: LayoutBreakpoint[] | undefined, depth: number): LayoutBreakpoint[] | undefined {
  return bps ? mapSame(bps, bp => stripBreakpoint(bp, depth)) : bps
}

function stripBreakpoint(bp: LayoutBreakpoint, depth: number): LayoutBreakpoint {
  if (!bp.root) return bp
  const root = stripNode(bp.root, depth)
  return root === bp.root ? bp : { ...bp, root }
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
