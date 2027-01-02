/**
 * #6122 T1 — `savedBlocksHolding(id, rows)`: the saved blocks a block's own editor must not
 * offer. It returns the block itself and every row that reaches it, counting refs the way the
 * saved-block PUT does (`refsOfTree`): every `nested` node's `ref`, also inside another saved
 * block's stored copy, in the main root and every breakpoint root.
 *
 * Run: pnpm --filter @fyit/crouton-layout exec vitest run app/utils/__tests__/layout-saved-blocks.holding.test.ts
 */
import { describe, it, expect } from 'vitest'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { SavedLayoutBlock } from '../layout-groups'
import { savedBlocksHolding } from '../layout-saved-blocks'

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode, extra: Partial<LayoutTree> = {}): LayoutTree => ({ renderer: 'panes', root, ...extra })
/** A saved-block node: `ref` plus its stored copy. */
const placed = (ref: string, inner: LayoutNode = leaf('map')): LayoutNested =>
  ({ type: 'nested', ref, label: ref, layout: tree(inner) })
const row = (id: string, root: LayoutNode, extra: Partial<LayoutTree> = {}): SavedLayoutBlock =>
  ({ id, name: id, icon: '', tree: tree(root, extra) })

const sorted = (s: Set<string>) => [...s].sort()

describe('savedBlocksHolding (#6122 T1)', () => {
  // covers: T1
  it('returns the block, a block holding it and one holding that; not an unrelated block', () => {
    const rows = [
      row('saved-block-a', split(leaf('map'), leaf('list'))),
      row('saved-block-b', split(placed('saved-block-a'), leaf('map'))),
      row('saved-block-c', placed('saved-block-b')),
      row('saved-block-x', leaf('calendar')),
    ]
    expect(sorted(savedBlocksHolding('saved-block-a', rows))).toEqual(['saved-block-a', 'saved-block-b', 'saved-block-c'])
  })

  // covers: T1
  it('counts a ref that stands only in a breakpoint root', () => {
    const rows = [
      row('saved-block-a', leaf('map')),
      row('saved-block-b', leaf('list'), { breakpoints: [{ minWidth: 0, root: split(leaf('list'), placed('saved-block-a')) }] }),
    ]
    expect(sorted(savedBlocksHolding('saved-block-a', rows))).toEqual(['saved-block-a', 'saved-block-b'])
  })

  // covers: T1
  it('counts a ref inside another block\'s stored copy, although that block\'s own row no longer holds it', () => {
    const rows = [
      row('saved-block-a', leaf('map')),
      // b's own row no longer holds a…
      row('saved-block-b', leaf('list')),
      // …but c's stored copy of b still does.
      row('saved-block-c', placed('saved-block-b', split(leaf('list'), placed('saved-block-a')))),
    ]
    expect(sorted(savedBlocksHolding('saved-block-a', rows))).toEqual(['saved-block-a', 'saved-block-c'])
  })

  // covers: T1
  it('does not loop on two blocks that hold each other', () => {
    const rows = [
      row('saved-block-a', placed('saved-block-b')),
      row('saved-block-b', placed('saved-block-a')),
      row('saved-block-x', leaf('map')),
    ]
    expect(sorted(savedBlocksHolding('saved-block-a', rows))).toEqual(['saved-block-a', 'saved-block-b'])
  })

  // covers: T1
  it('with no rows: the block alone', () => {
    expect(sorted(savedBlocksHolding('saved-block-a', []))).toEqual(['saved-block-a'])
  })
})
