/**
 * #5675 T4 — `resolveLayoutAtWidth` resolves `buttons` like `collapsed` (largest defining
 * breakpoint wins), and `isLeafButton` decides per leaf with "folded wins", whichever id
 * (pane id or block id) each list uses.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, resolveLayoutAtWidth } from '../layout-responsive'

const a: LayoutLeaf = { type: 'leaf', blockId: 'a', id: 'p1' }
const b: LayoutLeaf = { type: 'leaf', blockId: 'b' }
const root = { type: 'split' as const, direction: 'horizontal' as const, children: [a, b] }

describe('resolveLayoutAtWidth buttons (T4)', () => {
  it('is [] with no breakpoints', () => {
    expect(resolveLayoutAtWidth({ renderer: 'panes', root }, 500).buttons).toEqual([])
  })

  it('takes the largest active breakpoint that defines it', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root,
      breakpoints: [
        { minWidth: 0, buttons: ['a'] },
        { minWidth: 480, collapsed: ['b'] },
        { minWidth: 960, buttons: [] },
      ],
    }
    expect(resolveLayoutAtWidth(tree, 0).buttons).toEqual(['a'])
    expect(resolveLayoutAtWidth(tree, 700).buttons).toEqual(['a'])
    expect(resolveLayoutAtWidth(tree, 960).buttons).toEqual([])
  })
})

describe('isLeafButton (T4)', () => {
  const none = new Set<string>()
  it('is true for a leaf named by pane id or by block id', () => {
    expect(isLeafButton(a, new Set(['p1']), none)).toBe(true)
    expect(isLeafButton(a, new Set(['a']), none)).toBe(true)
    expect(isLeafButton(b, new Set(['b']), none)).toBe(true)
    expect(isLeafButton(b, new Set(['a']), none)).toBe(false)
  })

  it('folded wins, whichever id each list uses', () => {
    expect(isLeafButton(a, new Set(['p1']), new Set(['a']))).toBe(false)
    expect(isLeafButton(a, new Set(['a']), new Set(['p1']))).toBe(false)
    expect(isLeafButton(a, new Set(['a']), new Set(['a']))).toBe(false)
  })
})
