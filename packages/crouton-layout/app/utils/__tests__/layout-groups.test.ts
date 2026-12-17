/**
 * #5264 — layout groups: a leaf's `source` is its group.
 * G1 join on add · G2 start a new group · G3 pruning · G4 stable order · G8 centre drop.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockDefinition } from '@fyit/crouton-core/app/types/layout-block'
import {
  dropWithGroup,
  groupColor,
  layoutGroups,
  newGroupSource,
  pruneOrphanSources,
  setLeafSource,
  sourceForNewLeaf,
  type StoreFeeds,
} from '../layout-groups'
import { getNode, removeNode } from '../layout-edit'

const def = (id: string, source?: string): CroutonLayoutBlockDefinition =>
  ({ id, name: id, description: '', icon: '', component: 'X', ...(source ? { source } : {}) })

const defs: Record<string, CroutonLayoutBlockDefinition> = {
  'bookings-calendar': def('bookings-calendar', 'bookings'),
  'bookings-list': def('bookings-list'),
  'sales-pos': def('sales-pos', 'sales'),
  text: def('text'),
}
/** `bookings` feeds the List (which declares no source), as in crouton-bookings. */
const storeFeeds: StoreFeeds = (storeId, blockId) => storeId === 'bookings' && blockId === 'bookings-list'

const leaf = (blockId: string, source?: string): LayoutLeaf => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const pick = (root: LayoutNode | null, selected: LayoutLeaf | null, blockId: string) =>
  sourceForNewLeaf(root, selected, blockId, defs[blockId], storeFeeds)

describe('T10 a saved block\'s leaves count as leaves of their group (#5338)', () => {
  const nested = (root: LayoutNode): LayoutNode => ({ type: 'nested', ref: 'saved-block-x', label: 'P', layout: { renderer: 'panes', root } })

  // covers: T10
  it('layoutGroups includes a nested node\'s leaf sources in first-appearance order', () => {
    const root = split(leaf('text', 'sales'), nested(split(leaf('bookings-calendar', 'bookings#2'), leaf('bookings-list', 'bookings'))), leaf('bookings-list', 'bookings'))
    expect(layoutGroups(root)).toEqual(['sales', 'bookings#2', 'bookings'])
    expect(layoutGroups(nested(leaf('bookings-calendar', 'bookings#2')))).toEqual(['bookings#2'])
  })

  // covers: T10
  it('newGroupSource skips a source only a nested leaf uses', () => {
    const root = split(leaf('bookings-calendar', 'bookings'), nested(leaf('bookings-calendar', 'bookings#2')))
    expect(newGroupSource(root, undefined, 'bookings')).toBe('bookings#3')
  })

  // covers: T10
  it('pruneOrphanSources keeps a key a nested leaf still uses after its plain sibling is removed', () => {
    const sources = { bookings: { options: { scope: 'personal' } } }
    const root = split(leaf('bookings-calendar', 'bookings'), nested(leaf('bookings-list', 'bookings')))
    const next = removeNode(root, [0])
    expect(pruneOrphanSources(sources, root, next)).toBe(sources)
  })
})

describe('G1 sourceForNewLeaf', () => {
  it('selected bookings#2 + Calendar → bookings#2', () => {
    const sel = leaf('bookings-calendar', 'bookings#2')
    expect(pick(split(leaf('bookings-calendar', 'bookings'), sel), sel, 'bookings-calendar')).toBe('bookings#2')
  })
  it('selected bookings#2 + List (no declared source) → bookings#2', () => {
    const sel = leaf('bookings-calendar', 'bookings#2')
    expect(pick(split(leaf('bookings-calendar', 'bookings'), sel), sel, 'bookings-list')).toBe('bookings#2')
  })
  it('selected text block + bookings block → the first existing bookings group', () => {
    const sel = leaf('text')
    const root = split(sel, leaf('bookings-calendar', 'bookings#3'), leaf('bookings-calendar', 'bookings'))
    expect(pick(root, sel, 'bookings-calendar')).toBe('bookings#3')
  })
  it('selected text block + List with a bookings#2 group in the layout → bookings#2', () => {
    const sel = leaf('text')
    expect(pick(split(sel, leaf('bookings-calendar', 'bookings#2')), sel, 'bookings-list')).toBe('bookings#2')
  })
  it('List in a layout with no bookings leaf → no source', () => {
    const sel = leaf('text')
    expect(pick(split(sel, leaf('sales-pos', 'sales')), sel, 'bookings-list')).toBeUndefined()
  })
  it('selected bookings leaf + a sales block → sales', () => {
    const sel = leaf('bookings-calendar', 'bookings')
    expect(pick(sel, sel, 'sales-pos')).toBe('sales')
  })
  it('nothing selected, every bookings leaf on bookings#2 → bookings#2 (no bookings group brought back)', () => {
    const root = split(leaf('bookings-calendar', 'bookings#2'), leaf('bookings-list', 'bookings#2'))
    expect(pick(root, null, 'bookings-calendar')).toBe('bookings#2')
  })
  it('empty layout → the block default', () => {
    expect(pick(null, null, 'bookings-calendar')).toBe('bookings')
    expect(pick(null, null, 'bookings-list')).toBeUndefined()
  })
})

describe('G1 dropWithGroup — edge and empty drops use the same pick', () => {
  it('an edge drop next to the selected bookings#2 Calendar gives the List bookings#2', () => {
    const sel = leaf('bookings-calendar', 'bookings#2')
    const root = split(leaf('bookings-calendar', 'bookings'), sel)
    const next = dropWithGroup(root, [1], 'bookings-list', 'right', defs['bookings-list'], storeFeeds, sel)
    expect(getNode(next, [1, 1])).toEqual({ type: 'leaf', blockId: 'bookings-list', source: 'bookings#2' })
  })
  it('an edge drop of a Calendar with no pick-able group keeps its default; a text block gets none', () => {
    const root = leaf('text')
    const cal = dropWithGroup(root, [], 'bookings-calendar', 'right', defs['bookings-calendar'], storeFeeds, null)
    expect((getNode(cal, [1]) as LayoutLeaf).source).toBe('bookings')
    const txt = dropWithGroup(cal, [1], 'text', 'right', defs.text, storeFeeds, getNode(cal, [1]) as LayoutLeaf)
    expect('source' in (getNode(txt, [1, 1]) as LayoutLeaf)).toBe(false)
  })
  it('an empty-layout drop gives the block default', () => {
    expect(dropWithGroup(null, [], 'bookings-calendar', 'center', defs['bookings-calendar'], storeFeeds, null))
      .toEqual({ type: 'leaf', blockId: 'bookings-calendar', source: 'bookings' })
  })
  it('a Calendar dropped while the selected bookings leaf was moved to bookings#2 does not override the def object', () => {
    const d = defs['bookings-calendar']!
    const sel = leaf('bookings-calendar', 'bookings#2')
    dropWithGroup(sel, [], 'bookings-calendar', 'right', d, storeFeeds, sel)
    expect(d.source).toBe('bookings')
  })
})

describe('G2 newGroupSource', () => {
  it('bookings + bookings#2 exist → bookings#3', () => {
    const root = split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#2'))
    expect(newGroupSource(root, undefined, 'bookings')).toBe('bookings#3')
  })
  it('the only bookings group → bookings#2', () => {
    expect(newGroupSource(leaf('bookings-calendar', 'bookings'), undefined, 'bookings')).toBe('bookings#2')
  })
  it('a leftover sources[bookings#2] with no leaf → bookings#3', () => {
    const sources = { 'bookings#2': { options: { scope: 'personal' } } }
    expect(newGroupSource(leaf('bookings-calendar', 'bookings'), sources, 'bookings')).toBe('bookings#3')
  })
})

describe('G3 pruneOrphanSources', () => {
  const sources: LayoutTree['sources'] = {
    'bookings': { options: { scope: 'team' } },
    'bookings#2': { options: { scope: 'personal' } },
    'sales': { options: { x: 1 } },
  }
  const before = split(
    leaf('bookings-calendar', 'bookings'),
    leaf('bookings-calendar', 'bookings#2'),
    leaf('sales-pos', 'sales'),
  )

  it('Join group on the last bookings#2 leaf drops only that key', () => {
    const after = setLeafSource(before, [1], 'bookings')
    expect(pruneOrphanSources(sources, before, after)).toEqual({
      bookings: { options: { scope: 'team' } },
      sales: { options: { x: 1 } },
    })
  })
  it('Start a new group on the last bookings#2 leaf drops only that key', () => {
    const after = setLeafSource(before, [1], newGroupSource(before, sources, 'bookings'))
    expect((getNode(after, [1]) as LayoutLeaf).source).toBe('bookings#3')
    const pruned = pruneOrphanSources(sources, before, after)!
    expect(Object.keys(pruned).sort()).toEqual(['bookings', 'sales'])
  })
  it('removing the last bookings#2 leaf drops only that key', () => {
    const after = removeNode(before, [1])
    expect(Object.keys(pruneOrphanSources(sources, before, after)!).sort()).toEqual(['bookings', 'sales'])
  })
  it('a key with no leaf before the edit is kept; nothing dropped → same object', () => {
    const withLeftover = { ...sources, 'bookings#9': {} }
    const after = removeNode(before, [1])
    expect(pruneOrphanSources(withLeftover, before, after)).toHaveProperty('bookings#9')
    expect(pruneOrphanSources(sources, before, before)).toBe(sources)
  })
  it('empties to undefined', () => {
    const only = { 'bookings#2': {} }
    const b = split(leaf('text'), leaf('bookings-calendar', 'bookings#2'))
    expect(pruneOrphanSources(only, b, removeNode(b, [1]))).toBeUndefined()
  })
})

describe('G4 layoutGroups', () => {
  it('first-appearance order, depth-first; identical for the same tree', () => {
    const root = split(
      split(leaf('bookings-calendar', 'bookings#2'), leaf('text')),
      leaf('bookings-list', 'bookings'),
      leaf('bookings-calendar', 'bookings#2'),
      leaf('sales-pos', 'sales'),
    )
    expect(layoutGroups(root)).toEqual(['bookings#2', 'bookings', 'sales'])
    expect(layoutGroups(JSON.parse(JSON.stringify(root)))).toEqual(layoutGroups(root))
    expect(layoutGroups(null)).toEqual([])
  })
  it('colours follow the order and wrap around', () => {
    expect(groupColor(0)).toBe('bg-primary')
    expect(groupColor(1)).toBe('bg-info')
    expect(groupColor(6)).toBe(groupColor(0))
  })
})

describe('G8 centre drop (swap)', () => {
  it('a Calendar onto the middle of a bookings#2 List → bookings#2', () => {
    const root = split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list', 'bookings#2'), leaf('bookings-calendar', 'bookings#2'))
    const next = dropWithGroup(root, [1], 'bookings-calendar', 'center', defs['bookings-calendar'], storeFeeds, null)
    expect(getNode(next, [1])).toMatchObject({ blockId: 'bookings-calendar', source: 'bookings#2' })
  })
  it('a text block onto the middle of a bookings#2 leaf → no source', () => {
    const root = split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#2'))
    const next = dropWithGroup(root, [1], 'text', 'center', defs.text, storeFeeds, null)
    expect(getNode(next, [1])).toEqual({ type: 'leaf', blockId: 'text', config: undefined })
    expect('source' in (getNode(next, [1]) as LayoutLeaf)).toBe(false)
  })
  it('a sales block onto the middle of a bookings leaf → sales', () => {
    const root = leaf('bookings-calendar', 'bookings')
    const next = dropWithGroup(root, [], 'sales-pos', 'center', defs['sales-pos'], storeFeeds, root)
    expect((next as LayoutLeaf).source).toBe('sales')
  })
  it('swapping away the last bookings#2 leaf prunes its key', () => {
    const sources = { 'bookings#2': { options: { scope: 'personal' } }, 'bookings': {} }
    const root = split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#2'))
    const next = dropWithGroup(root, [1], 'text', 'center', defs.text, storeFeeds, null)
    expect(pruneOrphanSources(sources, root, next)).toEqual({ bookings: {} })
  })
})
