/**
 * Layout groups (#5264) — a leaf's `source` (`bookings`, `bookings#2`…) is its
 * GROUP: every leaf with the same source shares one store copy, and the group's
 * settings live in `tree.sources[<source>].options`.
 *
 * The rule:
 * - a newly added block joins the selected block's group when it reads that
 *   group's store; else the first existing group (first-appearance order) of a
 *   store it reads; else its block's declared default source; else none.
 * - a new group is only ever made by the user's *Start a new group*
 *   (`newGroupSource`).
 * - removing the last leaf of a group in the editor drops that group's
 *   `sources` key (`pruneOrphanSources`); no other key is ever touched.
 * - a saved block's leaves (a nested node, #5338) count as leaves of their
 *   group, so placing or saving a block never strands its box's settings.
 * - placing a saved block (#5426): its copy carries no `sources`; a group the
 *   rest of the box already uses keeps the box's settings (shared), any other
 *   group gets the block's settings or none (`placeSavedBlock`).
 *
 * Pure (no Vue, except the injection-key type).
 */
import type { ComputedRef, InjectionKey } from 'vue'
import type { LayoutLeaf, LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockDefinition, CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { dropBlock, dropNode, getNode, removeNode, type DropEdge, type NodePath } from './layout-edit'
import { liftNestedSources, withDefaultSource } from './layout-sources'
import { layoutStoreId } from './layout-store-id'

/** Does registered store `storeId` have a feed for `blockId`? */
export type StoreFeeds = (storeId: string, blockId: string) => boolean

type Sources = LayoutTree['sources']

/** Same cap as the other tree walkers — a looping tree can't blow the stack. */
const MAX_DEPTH = 24

/**
 * The distinct leaf sources in first-appearance order (depth-first, children in
 * order). A nested node is entered: a saved block's leaves count as leaves of
 * their group (#5338). Group N's name is its index + 1.
 */
export function layoutGroups(root: LayoutNode | null): string[] {
  const seen: string[] = []
  if (root) collectGroups(root, seen, 0)
  return seen
}

function collectGroups(node: LayoutNode, seen: string[], depth: number): void {
  if (depth > MAX_DEPTH) return
  if (node.type === 'leaf') return addGroup(seen, node.source)
  groupChildren(node).forEach(child => collectGroups(child, seen, depth + 1))
}

/** A split's children, or a nested node's root (#5338: its leaves count too). */
function groupChildren(node: LayoutNode): LayoutNode[] {
  if (node.type === 'split') return node.children
  return node.type === 'nested' ? [node.layout.root] : []
}

function addGroup(seen: string[], source: string | undefined): void {
  if (source && !seen.includes(source)) seen.push(source)
}

/** A block reads store `storeId` when its declared source names it or the store feeds it. */
export function blockReadsStore(
  storeId: string,
  blockId: string,
  def: CroutonLayoutBlockDefinition | undefined,
  storeFeeds: StoreFeeds,
): boolean {
  return layoutStoreId(def?.source ?? '') === storeId || storeFeeds(storeId, blockId)
}

/** The source a newly added leaf gets (see the rule at the top of this file). */
export function sourceForNewLeaf(
  root: LayoutNode | null,
  selectedLeaf: LayoutLeaf | null | undefined,
  blockId: string,
  def: CroutonLayoutBlockDefinition | undefined,
  storeFeeds: StoreFeeds,
): string | undefined {
  const reads = (src: string) => blockReadsStore(layoutStoreId(src), blockId, def, storeFeeds)
  return selectedGroup(selectedLeaf, reads) ?? layoutGroups(root).find(reads) ?? declaredSource(def)
}

/** The selected leaf's group, when the block reads its store. */
function selectedGroup(selectedLeaf: LayoutLeaf | null | undefined, reads: (src: string) => boolean): string | undefined {
  const selected = selectedLeaf?.source
  return selected && reads(selected) ? selected : undefined
}

function declaredSource(def: CroutonLayoutBlockDefinition | undefined): string | undefined {
  return def?.source || undefined
}

/** All leaf sources in a tree (same walk as `layoutGroups`). */
function leafSources(root: LayoutNode | null): Set<string> {
  return new Set(layoutGroups(root))
}

/**
 * The source for *Start a new group*: `<storeId>#<n>` with the smallest `n ≥ 2`
 * not used by any leaf and not already a `sources` key (so a leftover key's
 * settings are never picked up by a new group).
 */
export function newGroupSource(root: LayoutNode | null, sources: Sources, storeId: string): string {
  const used = leafSources(root)
  let n = 2
  while (isTaken(`${storeId}#${n}`, used, sources)) n++
  return `${storeId}#${n}`
}

function isTaken(candidate: string, used: Set<string>, sources: Sources): boolean {
  return used.has(candidate) || (!!sources && candidate in sources)
}

/** Set (or, with `undefined`, remove) the `source` of the leaf at `path`. Immutable. */
export function setLeafSource(root: LayoutNode, path: NodePath, source: string | undefined): LayoutNode {
  const target = getNode(root, path)
  if (!target || target.type !== 'leaf') return root
  const leaf: LayoutLeaf = { ...target }
  if (source) leaf.source = source
  else delete leaf.source
  return replaceLeaf(root, path, leaf)
}

function replaceLeaf(node: LayoutNode, path: NodePath, leaf: LayoutLeaf): LayoutNode {
  if (path.length === 0) return leaf
  if (node.type !== 'split') return node
  const [head, ...rest] = path
  const child = node.children[head!]
  if (!child) return node
  const children = node.children.slice()
  children[head!] = replaceLeaf(child, rest, leaf)
  return { ...node, children }
}

/**
 * `sources` minus every key that is a leaf source in `before` and in no leaf of
 * `after` — the group whose last leaf this edit removed. Every other key is kept.
 * Returns the same object when nothing is dropped, `undefined` when it empties.
 */
export function pruneOrphanSources(sources: Sources, before: LayoutNode | null, after: LayoutNode | null): Sources {
  if (!sources) return sources
  const drop = orphanKeys(Object.keys(sources), before, after)
  return drop.length ? withoutKeys(sources, drop) : sources
}

/** Keys that are a leaf source in `before` and in no leaf of `after`. */
function orphanKeys(keys: string[], before: LayoutNode | null, after: LayoutNode | null): string[] {
  const was = leafSources(before)
  const now = leafSources(after)
  return keys.filter(key => was.has(key) && !now.has(key))
}

function withoutKeys(sources: NonNullable<Sources>, keys: string[]): Sources {
  const next = { ...sources }
  keys.forEach((key) => {
    delete next[key]
  })
  return Object.keys(next).length ? next : undefined
}

/**
 * The one "add a block" step of the editor: `dropBlock` with the new leaf's
 * group picked by `sourceForNewLeaf`. For a centre drop (swap) the old block in
 * that pane counts as the selected leaf.
 */
export function dropWithGroup(
  root: LayoutNode | null,
  path: NodePath,
  blockId: string,
  edge: DropEdge,
  def: CroutonLayoutBlockDefinition | undefined,
  storeFeeds: StoreFeeds,
  selectedLeaf: LayoutLeaf | null | undefined,
): LayoutNode {
  const swapped = swapTarget(root, path, edge)
  if (swapped) {
    const picked = sourceForNewLeaf(root, swapped, blockId, def, storeFeeds)
    return setLeafSource(dropBlock(root, path, blockId, edge, def), path, picked)
  }
  const picked = sourceForNewLeaf(root, selectedLeaf, blockId, def, storeFeeds)
  return dropBlock(root, path, blockId, edge, defWithSource(def, picked))
}

/** The leaf a centre drop swaps out, or null for an edge / empty drop. */
function swapTarget(root: LayoutNode | null, path: NodePath, edge: DropEdge): LayoutLeaf | null {
  return root && edge === 'center' ? leafAt(root, path) : null
}

function leafAt(root: LayoutNode, path: NodePath): LayoutLeaf | null {
  const node = getNode(root, path)
  return node?.type === 'leaf' ? node : null
}

/** `def` with `source` set to the picked group, or without `source` when none was picked. */
function defWithSource(
  def: CroutonLayoutBlockDefinition | undefined,
  picked: string | undefined,
): CroutonLayoutBlockDefinition | undefined {
  // A block with no registry entry can still be given a picked group.
  if (!def) return picked ? ({ source: picked } as CroutonLayoutBlockDefinition) : undefined
  const { source: _declared, ...rest } = def
  return picked ? { ...rest, source: picked } : rest
}

// ---- Saved blocks (#5426) --------------------------------------------------

/** One row of the team's saved-blocks list (`GET /api/teams/:id/crouton-layouts`). */
export interface SavedLayoutBlock {
  id: string
  name: string
  icon: string
  description?: string
  tree: LayoutTree
}

/** The groups drawn in `node`, with its blocks' default sources filled; `[]` for none. */
export function drawnGroups(node: LayoutNode | null, blocks: CroutonLayoutBlockRegistry): string[] {
  return node ? layoutGroups(withDefaultSource(node, blocks)) : []
}

/**
 * The page copy of a saved block — a `nested` node pointing at the row, with no
 * `sources` at any depth — and the row's settings per group, outer level first
 * (the same first-writer-wins order as `collectLayoutStores`).
 */
export function savedBlockCopy(saved: SavedLayoutBlock): { copy: LayoutNested, settings: Sources } {
  const lifted = liftNestedSources({ type: 'nested', layout: saved.tree }, undefined)
  const copy: LayoutNested = { ...(lifted.root as LayoutNested), ref: saved.id, label: saved.name }
  return { copy, settings: lifted.sources }
}

/**
 * Place a saved block at `path`/`edge` and work out the box's `sources` (the page
 * rule at the top of this file): keys whose last user was the replaced node go;
 * each group the block brings that the rest of the box does not use gets the
 * block's settings, or loses its key when the block has none.
 */
export function placeSavedBlock(
  root: LayoutNode | null,
  sources: Sources,
  path: NodePath,
  edge: DropEdge,
  saved: SavedLayoutBlock,
  blocks: CroutonLayoutBlockRegistry,
): { root: LayoutNode, sources: Sources } {
  const { copy, settings } = savedBlockCopy(saved)
  const next = savedBlockSources(sources, {
    boxGroups: drawnGroups(root, blocks),
    restGroups: new Set(drawnGroups(boxRest(root, path, edge), blocks)),
    blockGroups: drawnGroups(copy.layout.root, blocks),
    settings,
  })
  return { root: dropNode(root, path, copy, edge), sources: next }
}

/** What the page rule needs to settle a box's `sources` around one saved block. */
export interface SavedBlockGroups {
  /** Every group drawn in the box before the change. */
  boxGroups: string[]
  /** The groups the REST of the box draws (without the replaced node, or every copy of one block). */
  restGroups: Set<string>
  /** The groups the saved block's copy draws. */
  blockGroups: string[]
  /** The saved block's own settings per group. */
  settings: Sources
}

/**
 * The page rule (#5426), shared by `placeSavedBlock` and `followSavedBlocks`
 * (#6054): a group the rest of the box uses keeps the box's settings; a group
 * only the old node used loses its key; a group only the block uses gets the
 * block's settings, or loses its key when the block has none. Never mutates.
 */
export function savedBlockSources(sources: Sources, g: SavedBlockGroups): Sources {
  const notShared = (groups: string[]) => groups.filter(group => !g.restGroups.has(group))
  const out: NonNullable<Sources> = { ...sources }
  notShared(g.boxGroups).forEach(group => delete out[group])
  notShared(g.blockGroups).forEach(group => setOrDelete(out, group, g.settings?.[group]))
  return nonEmpty(out)
}

/** The box after a drop at `path`/`edge`, without the placed node (a centre drop replaces its target). */
function boxRest(root: LayoutNode | null, path: NodePath, edge: DropEdge): LayoutNode | null {
  return edge === 'center' ? removeNode(root, path) : root
}

/** Set `out[key]` to `value`, or remove the key when there is no value. */
function setOrDelete(out: NonNullable<Sources>, key: string, value: NonNullable<Sources>[string] | undefined): void {
  if (value) out[key] = value
  else delete out[key]
}

/** `sources`, or `undefined` when it has no keys. */
function nonEmpty(sources: NonNullable<Sources>): Sources {
  return Object.keys(sources).length ? sources : undefined
}

/** Nuxt UI colour tokens for group dots, by group order. */
export const GROUP_COLORS = ['primary', 'info', 'success', 'warning', 'error', 'secondary'] as const

/** Written out literally so Tailwind keeps every class. */
const GROUP_DOT_CLASSES = ['bg-primary', 'bg-info', 'bg-success', 'bg-warning', 'bg-error', 'bg-secondary'] as const

/** The dot class for group `index` (wraps around the palette). */
export function groupColor(index: number): string {
  const n = GROUP_DOT_CLASSES.length
  return GROUP_DOT_CLASSES[((index % n) + n) % n]!
}

/** source → group index, provided by `CroutonLayout` to its editor panes. */
export const LAYOUT_GROUPS_KEY: InjectionKey<ComputedRef<Map<string, number>>> = Symbol('crouton-layout-groups')
