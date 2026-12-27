/**
 * #5832 T3 — `setShownAs` takes a plan path: a nested box's root is step 0, so a leaf
 * inside a nested box can become a button and a block again. Split-only paths behave as
 * before (`getNode` stops at a nested box, which is why this needed `leafAt` to change).
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../layout-responsive'
import { setShownAs } from '../layout-sizes'

const leaf = (blockId: string, id: string): LayoutLeaf => ({ type: 'leaf', blockId, id })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const nested = (root: LayoutNode): LayoutNode => ({ type: 'nested', label: 'Box', layout: { renderer: 'panes', root } })

/** Is the leaf with pane id `id` drawn as a button at `w`? */
function isButtonAt(tree: LayoutTree, w: number, id: string): boolean {
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), w)
  const find = (n: LayoutNode): LayoutLeaf | undefined =>
    n.type === 'leaf' ? (n.id === id ? n : undefined) : n.type === 'nested' ? find(n.layout.root) : n.children.map(find).find(Boolean)
  return isLeafButton(find(r.root)!, new Set(r.buttons), new Set(r.collapsed))
}

describe('setShownAs (#5832 T3) — a leaf inside a nested box, by plan path', () => {
  it('[1, 0] reaches the nested box\'s root leaf: a button, then a block again', () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(leaf('a', 'pa'), nested(leaf('b', 'pb'))) }
    const asButton = setShownAs(tree, [1, 0], 479, 'button')
    expect(asButton).not.toBe(tree)
    expect(isButtonAt(asButton, 479, 'pb')).toBe(true)
    expect(isButtonAt(asButton, 479, 'pa')).toBe(false)
    expect(isButtonAt(asButton, 960, 'pb')).toBe(false)
    const back = setShownAs(asButton, [1, 0], 479, 'block')
    expect(isButtonAt(back, 479, 'pb')).toBe(false)
  })

  it('[1, 0, 1] reaches a leaf in a split inside the nested box', () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(leaf('a', 'pa'), nested(row(leaf('b', 'pb'), leaf('c', 'pc')))) }
    const out = setShownAs(tree, [1, 0, 1], 479, 'button')
    expect(isButtonAt(out, 479, 'pc')).toBe(true)
    expect(isButtonAt(out, 479, 'pb')).toBe(false)
  })

  it('a path that stops at the nested box itself, or runs past a leaf, changes nothing', () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(leaf('a', 'pa'), nested(leaf('b', 'pb'))) }
    expect(setShownAs(tree, [1], 479, 'button')).toBe(tree)
    expect(setShownAs(tree, [0, 0], 479, 'button')).toBe(tree)
    expect(setShownAs(tree, [1, 1], 479, 'button')).toBe(tree)
  })

  it('a split-only path gives the same tree as before', () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(leaf('a', 'pa'), leaf('b', 'pb')) }
    expect(setShownAs(tree, [1], 479, 'button')).toEqual({
      renderer: 'panes',
      root: tree.root,
      breakpoints: [{ minWidth: 0, buttons: ['pb'] }, { minWidth: 480, buttons: [] }],
      exactBreakpoints: true,
    })
  })
})
