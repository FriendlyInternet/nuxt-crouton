/**
 * #5206 (T2) — `withDefaultSources`: a leaf with no `source` reads the one its block
 * declares; a leaf that names one keeps it; a block that declares none gets none.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree, LayoutNested } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { liftNestedSources, withDefaultSource, withDefaultSources } from '../layout-sources'

const def = (id: string, source?: string) => ({ id, name: id, description: '', icon: '', component: id, ...(source ? { source } : {}) })
const blocks: CroutonLayoutBlockRegistry = {
  calendar: def('calendar', 'bookings'),
  products: def('products', 'sales'),
  plain: def('plain'),
}

const leaf = (blockId: string, source?: string): LayoutLeaf => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode, extra: Partial<LayoutTree> = {}): LayoutTree => ({ renderer: 'panes', root, ...extra })

describe('withDefaultSources (#5206)', () => {
  // covers: T2
  it('fills a missing source from the registry', () => {
    expect(withDefaultSources(tree(leaf('calendar')), blocks).root).toEqual({ type: 'leaf', blockId: 'calendar', source: 'bookings' })
  })

  // covers: T2
  it('keeps a source the leaf already names', () => {
    const t = tree(leaf('calendar', 'bookings#mine'))
    expect((withDefaultSources(t, blocks).root as LayoutLeaf).source).toBe('bookings#mine')
  })

  // covers: T2
  it('leaves an unknown block and a block with no source alone', () => {
    const out = withDefaultSources(tree(split(leaf('nope'), leaf('plain'))), blocks).root as LayoutSplit
    expect(out.children).toEqual([{ type: 'leaf', blockId: 'nope' }, { type: 'leaf', blockId: 'plain' }])
    expect(out.children.some(c => 'source' in c)).toBe(false)
  })

  // covers: T2
  it('walks splits, breakpoint roots and nested layouts (with their own breakpoints)', () => {
    const nested: LayoutNested = {
      type: 'nested',
      layout: tree(split(leaf('products')), { breakpoints: [{ minWidth: 0, root: leaf('calendar') }] }),
    }
    const t = tree(split(leaf('calendar'), nested), { breakpoints: [{ minWidth: 0, root: split(leaf('products')) }] })
    const out = withDefaultSources(t, blocks)
    const root = out.root as LayoutSplit
    expect((root.children[0] as LayoutLeaf).source).toBe('bookings')
    const inner = (root.children[1] as LayoutNested).layout
    expect(((inner.root as LayoutSplit).children[0] as LayoutLeaf).source).toBe('sales')
    expect((inner.breakpoints![0]!.root as LayoutLeaf).source).toBe('bookings')
    expect(((out.breakpoints![0]!.root as LayoutSplit).children[0] as LayoutLeaf).source).toBe('sales')
    // The input is never mutated.
    expect('source' in (t.root as LayoutSplit).children[0]!).toBe(false)
  })

  // covers: T2
  it('returns the same object when nothing changes', () => {
    const t = tree(split(leaf('plain'), leaf('calendar', 'bookings'), { type: 'nested', layout: tree(leaf('nope')) }), {
      breakpoints: [{ minWidth: 0, root: leaf('plain') }],
    })
    expect(withDefaultSources(t, blocks)).toBe(t)
    const n = leaf('plain')
    expect(withDefaultSource(n, blocks)).toBe(n)
  })

  // covers: T2
  it('withDefaultSource fills a single leaf', () => {
    expect(withDefaultSource(leaf('products'), blocks)).toEqual({ type: 'leaf', blockId: 'products', source: 'sales' })
  })
})

describe('liftNestedSources (#5338)', () => {
  type Sources = LayoutTree['sources']
  const personal = { options: { scope: 'personal' } }
  const team = { options: { scope: 'team' } }
  const nest = (root: LayoutNode, extra: Partial<LayoutTree> = {}): LayoutNested => ({ type: 'nested', layout: tree(root, extra) })

  /** No `sources` key on any nested layout, at any depth. */
  // A root holds a `sources` key only inside a nested layout (leaves and splits have none).
  const noInnerSources = (node: LayoutNode): boolean => !JSON.stringify(node).includes('"sources"')

  /** The box before == the lifted box saved as a block: same stores, no sources inside. */
  function expectSameStores(root: LayoutNode, sources: Sources) {
    const lifted = liftNestedSources(root, sources)
    const before = collectLayoutStores(tree(root, sources ? { sources } : {}))
    const saved: LayoutNested = { type: 'nested', ref: 'saved-block-x', layout: tree(lifted.root) }
    const after = collectLayoutStores(tree(saved, lifted.sources ? { sources: lifted.sources } : {}))
    expect(after).toEqual(before)
    expect(noInnerSources(lifted.root)).toBe(true)
    return lifted
  }

  // covers: T12
  it('(a) a root of plain leaves comes back as the same root and the same sources', () => {
    const root = split(leaf('calendar', 'bookings'), leaf('plain', 'bookings'))
    const sources = { bookings: personal }
    const out = expectSameStores(root, sources)
    expect(out.root).toBe(root)
    expect(out.sources).toBe(sources)
    expect(liftNestedSources(root, undefined).sources).toBeUndefined()
  })

  // covers: T12
  it('(b) a nested setting the box lacks moves onto the box and leaves the copy', () => {
    const root = split(nest(leaf('plain', 'bookings'), { sources: { bookings: personal } }), leaf('calendar', 'bookings'))
    const out = expectSameStores(root, undefined)
    expect(out.sources).toEqual({ bookings: personal })
    expect(collectLayoutStores(tree(root))).toEqual([{ source: 'bookings', options: { scope: 'personal' } }])
  })

  // covers: T12
  it('(c) a key the box already names keeps the box entry (with or without options)', () => {
    const root = split(nest(leaf('plain', 'bookings'), { sources: { bookings: personal } }), leaf('calendar', 'bookings'))
    const withTeam = { bookings: team }
    expect(expectSameStores(root, withTeam).sources).toBe(withTeam)
    const bare = { bookings: {} }
    expect(expectSameStores(root, bare).sources).toBe(bare)
  })

  // covers: T12
  it('(d) two levels: the outer nested level wins', () => {
    const innerMost = nest(leaf('plain', 'bookings'), { sources: { bookings: personal } })
    const root = nest(split(innerMost, leaf('calendar', 'bookings')), { sources: { bookings: team } })
    expect(expectSameStores(root, undefined).sources).toEqual({ bookings: team })
  })

  // covers: T12
  it('(e) two sibling nested nodes: the first in walk order wins', () => {
    const root = split(
      nest(leaf('plain', 'bookings'), { sources: { bookings: team } }),
      nest(leaf('calendar', 'bookings'), { sources: { bookings: personal, 'sales': {} } }),
    )
    expect(expectSameStores(root, undefined).sources).toEqual({ bookings: team, sales: {} })
  })

  // covers: T12
  it('(f) a nested node inside a nested tree\'s breakpoint root is lifted too', () => {
    const deep = nest(leaf('plain', 'bookings#2'), { sources: { 'bookings#2': personal } })
    const root = split(
      leaf('calendar', 'bookings'),
      nest(leaf('plain', 'bookings'), { breakpoints: [{ minWidth: 600, root: split(deep) }] }),
    )
    const out = expectSameStores(root, { bookings: team })
    expect(out.sources).toEqual({ bookings: team, 'bookings#2': personal })
  })
})
