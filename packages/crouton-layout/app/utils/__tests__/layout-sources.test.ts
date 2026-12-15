/**
 * #5206 (T2) — `withDefaultSources`: a leaf with no `source` reads the one its block
 * declares; a leaf that names one keeps it; a block that declares none gets none.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree, LayoutNested } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { withDefaultSource, withDefaultSources } from '../layout-sources'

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
