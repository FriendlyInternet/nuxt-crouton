// @vitest-environment node
/**
 * #6054 T1–T3 — `followSavedBlocks(tree, rows, registry)`: a published page draws
 * the current saved block, and its own copy when the row is gone.
 *
 * Pure rule; the registry is a tiny stand-in where `cal` declares `source:
 * 'bookings'` (so a source-less calendar counts in the bookings group).
 */
import { describe, it, expect } from 'vitest'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { followSavedBlocks } from '../layout-saved-blocks'
import { normalizeTierRoots } from '../layout-responsive'
import { savedBlockCopy, type SavedLayoutBlock } from '../layout-groups'

const registry = {
  cal: { id: 'cal', name: 'Cal', description: '', icon: '', component: 'X', source: 'bookings' },
  list: { id: 'list', name: 'List', description: '', icon: '', component: 'X' },
  text: { id: 'text', name: 'Text', description: '', icon: '', component: 'X' },
} as unknown as CroutonLayoutBlockRegistry

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (children: LayoutNode[], sizes?: number[]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes ? children.map((c, i) => ({ ...c, defaultSize: sizes[i] })) : children,
})
const personal = { options: { scope: 'personal' } }
const team = { options: { scope: 'team' } }
const row = (id: string, root: LayoutNode, sources?: LayoutTree['sources'], name = id): SavedLayoutBlock =>
  ({ id, name, icon: 'i-lucide-layout-template', tree: { renderer: 'panes', root, ...(sources ? { sources } : {}) } })

/** The copy a page stored when the block was placed. */
const stored = (saved: SavedLayoutBlock, extra: Partial<LayoutNested> = {}): LayoutNested => ({ ...savedBlockCopy(saved).copy, ...extra })
const page = (root: LayoutNode, extra: Partial<LayoutTree> = {}): LayoutTree => ({ renderer: 'panes', root, ...extra })

/** Every nested node with a ref, in walk order (root only). */
function refNodes(node: LayoutNode): LayoutNested[] {
  if (node.type === 'split') return node.children.flatMap(refNodes)
  if (node.type === 'nested') return node.ref ? [node] : refNodes(node.layout.root)
  return []
}

/** No `sources` anywhere inside a nested node. */
function noInnerSources(node: LayoutNode): boolean {
  if (node.type === 'split') return node.children.every(noInnerSources)
  if (node.type === 'nested') return !('sources' in node.layout) && noInnerSources(node.layout.root)
  return true
}

const OLD = row('saved-block-a', leaf('text'), undefined, 'Old name')
const NEW = row('saved-block-a', split([leaf('text'), leaf('list')]), undefined, 'New name')

describe('T1 — a changed row replaces the copy in every root', () => {
  // covers: T1
  it('replaces the copy in the main root and in each breakpoint root, keeping size, ref and min size', () => {
    const tree = page(split([leaf('list'), stored(OLD)], [40, 60]), {
      breakpoints: [{ minWidth: 720, root: split([leaf('list'), stored(OLD)], [25, 75]) }],
    })
    ;(tree.root as { children: LayoutNode[] }).children[1] = { ...(tree.root as { children: LayoutNode[] }).children[1]!, minSize: 20 }
    const out = followSavedBlocks(tree, [NEW], registry)
    const main = refNodes(out.root)[0]!
    expect(main).toMatchObject({ type: 'nested', ref: 'saved-block-a', label: 'New name', defaultSize: 60, minSize: 20 })
    expect(main.layout.root).toEqual(NEW.tree.root)
    const bp = refNodes(out.breakpoints![0]!.root!)[0]!
    expect(bp).toMatchObject({ ref: 'saved-block-a', label: 'New name', defaultSize: 75 })
    expect(bp.layout.root).toEqual(NEW.tree.root)
    // The widths set at 720 still apply once the page draws it.
    const drawn = normalizeTierRoots(out).breakpoints![0]!.root as { children: LayoutNode[] }
    expect(drawn.children.map(c => c.defaultSize)).toEqual([25, 75])
    // The input is never changed.
    expect(refNodes(tree.root)[0]!.label).toBe('Old name')
  })

  // covers: T1
  it('drops the row\'s inner sources from the copy', () => {
    const withSources = row('saved-block-a', leaf('cal', 'bookings'), { bookings: personal })
    const out = followSavedBlocks(page(stored(OLD)), [withSources], registry)
    expect(noInnerSources(out.root)).toBe(true)
  })
})

describe('T2 — group settings', () => {
  const P = row('saved-block-p', split([leaf('cal', 'bookings'), leaf('list', 'bookings')]), { bookings: personal })
  const PNONE = row('saved-block-p', split([leaf('cal', 'bookings'), leaf('list', 'bookings')]))

  // covers: T2
  it('a group the rest of the box uses keeps the box\'s settings', () => {
    const tree = page(split([leaf('cal', 'bookings'), stored(P)]), { sources: { bookings: team } })
    expect(followSavedBlocks(tree, [P], registry).sources).toEqual({ bookings: team })
  })

  // covers: T2
  it('a group only the block uses gets the row\'s settings, or no key when the row has none', () => {
    const tree = page(split([leaf('text'), stored(P)]), { sources: { bookings: team, other: team } })
    expect(followSavedBlocks(tree, [P], registry).sources).toEqual({ bookings: personal, other: team })
    const out = followSavedBlocks(tree, [PNONE], registry)
    expect(out.sources).toEqual({ other: team })
    expect(followSavedBlocks(page(split([leaf('text'), stored(P)]), { sources: { bookings: team } }), [PNONE], registry)).not.toHaveProperty('sources')
  })

  // covers: T2
  it('the same block placed twice gets the row\'s settings (all copies count as one user)', () => {
    const tree = page(split([stored(P), stored(P)]), { sources: { bookings: team } })
    expect(followSavedBlocks(tree, [P], registry).sources).toEqual({ bookings: personal })
  })

  // covers: T2
  it('the removed neighbour: a « team » left on the box by a removed block gives way to the row\'s settings', () => {
    // Placed beside a calendar with « team » (shared → kept « team »); that calendar was removed later.
    const tree = page(split([leaf('text'), stored(P)]), { sources: { bookings: team } })
    expect(followSavedBlocks(tree, [P], registry).sources).toEqual({ bookings: personal })
  })

  // covers: T2
  it('a source-less block that declares the store counts as the rest of the box', () => {
    const tree = page(split([leaf('cal'), stored(P)]), { sources: { bookings: team } })
    expect(followSavedBlocks(tree, [P], registry).sources).toEqual({ bookings: team })
  })
})

describe('T3 — nesting, loops, missing rows, nothing to do', () => {
  // covers: T3
  it('a block in a block follows: first the row\'s own tree, with its sources, then the placement', () => {
    const innerOld = row('saved-block-inner', leaf('text'))
    const innerNew = row('saved-block-inner', leaf('cal', 'bookings#2'), { 'bookings#2': personal }, 'Inner new')
    const outer = row('saved-block-outer', split([leaf('list'), stored(innerOld)]))
    const out = followSavedBlocks(page(stored(outer)), [outer, innerNew], registry)
    const outerNode = out.root as LayoutNested
    const innerNode = refNodes(outerNode.layout.root)[0]!
    expect(innerNode).toMatchObject({ ref: 'saved-block-inner', label: 'Inner new' })
    expect(innerNode.layout.root).toEqual(leaf('cal', 'bookings#2'))
    // The inner block's settings reach the page box, and no copy carries sources.
    expect(out.sources).toEqual({ 'bookings#2': personal })
    expect(noInnerSources(out.root)).toBe(true)
  })

  // covers: T3
  it('a block that contains itself stops: the inner copy is kept as stored', () => {
    const selfOld = row('saved-block-self', leaf('text'))
    const selfRow = row('saved-block-self', split([leaf('list'), stored(selfOld)]))
    const out = followSavedBlocks(page(stored(selfOld)), [selfRow], registry)
    const top = out.root as LayoutNested
    expect(top.layout.root.type).toBe('split')
    const inner = refNodes(top.layout.root)[0]!
    expect(inner.layout.root).toEqual(leaf('text'))
  })

  // covers: T3
  it('a missing row keeps the copy; nothing to do gives the same object', () => {
    const tree = page(split([leaf('list'), stored(OLD)]), { sources: { bookings: team } })
    expect(followSavedBlocks(tree, [row('saved-block-other', leaf('list'))], registry)).toBe(tree)
    expect(followSavedBlocks(tree, [], registry)).toBe(tree)
    const plain = page(split([leaf('list'), leaf('text')]))
    expect(followSavedBlocks(plain, [NEW], registry)).toBe(plain)
  })

  // covers: T3
  it('a result that fails sanitizeLayoutTree keeps the copy', () => {
    const broken = { id: 'saved-block-a', name: 'x', icon: '', tree: { renderer: 'panes', root: { type: 'nope' } } } as unknown as SavedLayoutBlock
    const tree = page(stored(OLD))
    expect(followSavedBlocks(tree, [broken], registry)).toBe(tree)
  })
})
