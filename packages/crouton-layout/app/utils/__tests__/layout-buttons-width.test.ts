/**
 * #5689 — one given width's resolution, read like a one-band plan: `widthBandPlan` feeds
 * `hoistedButtons`, `hasButtonAt` says whether any leaf is a button there (folded wins), and
 * `nodeWidthsAt` gives each node's width (is a button split below its own stack width?).
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { hasButtonAt, hoistedButtons, nodeWidthsAt, resolveLayoutAtWidth, widthBandPlan } from '../layout-responsive'

const registry: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'X', minWidth: 200 },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'X', minWidth: 300 },
}
const leaf = (id: string, blockId = 'a', defaultSize = 50): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize })
const split = (direction: 'horizontal' | 'vertical', ...children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction, children })

describe('widthBandPlan + hasButtonAt (#5689)', () => {
  const root = split('horizontal', leaf('x'), leaf('y', 'b'))
  const tree: LayoutTree = { renderer: 'panes', root, breakpoints: [{ minWidth: 0, buttons: ['y'] }, { minWidth: 480, buttons: [] }] }

  it('below 480 the chart is a button, hoisted in its own place; above it is not', () => {
    const at = resolveLayoutAtWidth(tree, 356)
    expect(hasButtonAt(root, at)).toBe(true)
    expect(hoistedButtons(root.children[1]!, widthBandPlan(at)).map(b => b.leaf.id)).toEqual(['y'])
    expect(hoistedButtons(root.children[0]!, widthBandPlan(at))).toEqual([])
    expect(hasButtonAt(root, resolveLayoutAtWidth(tree, 480))).toBe(false)
  })

  it('folded wins: a leaf both folded and a button is not a button', () => {
    expect(hasButtonAt(root, { buttons: ['y'], collapsed: ['y'] })).toBe(false)
    expect(hasButtonAt(root, { buttons: ['b'], collapsed: [] }), 'by block id').toBe(true)
  })

  it('does not share its lists with the resolution', () => {
    const at = { buttons: ['y'], collapsed: [] as string[] }
    const plan = widthBandPlan(at)
    plan.buttonIds[0]!.push('x')
    expect(at.buttons).toEqual(['y'])
  })
})

describe('nodeWidthsAt (#5689)', () => {
  it('side by side the panes share the width by size; a child that is only buttons takes none', () => {
    const root = split('horizontal', leaf('x', 'a', 60), leaf('y', 'a', 40), leaf('z', 'a', 50))
    const w = nodeWidthsAt(root, 1000, { buttons: ['z'], collapsed: [] }, registry)
    expect(w.get(root)).toBe(1000)
    expect(w.get(root.children[0]!)).toBe(600)
    expect(w.get(root.children[1]!)).toBe(400)
    expect(w.get(root.children[2]!)).toBe(0)
  })

  it('below its soft floor (stacked) or vertical, every child gets the whole width', () => {
    const inner = split('horizontal', leaf('p'), leaf('q', 'b'))
    const root = split('horizontal', leaf('x'), inner)
    // Floors 200 + (200 + 300) = 700 > 356 → stacked: the inner split is 356 wide, itself stacked.
    const w = nodeWidthsAt(root, 356, { buttons: [], collapsed: [] }, registry)
    expect(w.get(inner)).toBe(356)
    expect(w.get(inner.children[1]!)).toBe(356)
    const col = split('vertical', leaf('x'), leaf('y'))
    expect(nodeWidthsAt(col, 500, { buttons: [], collapsed: [] }, registry).get(col.children[1]!)).toBe(500)
  })
})
