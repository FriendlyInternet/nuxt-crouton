/**
 * T1 (#5687) — the band plan knows which blocks are a button at which band.
 *
 * `planLayoutTiers` returns `buttonIds` (the raw list per band) and `buttons` (each button
 * leaf with its bands, folded wins). `isSubtreeAway` says a node draws nothing of its own
 * (folded, a button, or a split of only those); `hoistedButtons` lists the buttons drawn
 * in a child's place — only at the bands where the whole child is away.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { awayTiers, hoistedButtons, isSubtreeAway, isSubtreeCollapsed, planLayoutTiers } from '../layout-responsive'

const leaf = (id: string, blockId = id): LayoutLeaf => ({ type: 'leaf', id, blockId })
const split = (direction: 'horizontal' | 'vertical', children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction, children })

describe('planLayoutTiers buttons (#5687)', () => {
  it('gives each button leaf with its bands, and the raw ids per band', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      exactBreakpoints: true,
      root: split('horizontal', [leaf('list', 'collection-list'), leaf('chart', 'bookings-chart')]),
      breakpoints: [{ minWidth: 0, buttons: ['chart'] }, { minWidth: 480, buttons: [] }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.tiers).toEqual([0, 480])
    expect(plan.buttonIds).toEqual({ 0: ['chart'], 480: [] })
    expect(plan.buttons).toHaveLength(1)
    const b = plan.buttons[0]!
    expect(b.leaf).toBe((tree.root as LayoutSplit).children[1])
    expect(b.key).toBe('1')
    expect(b.tiers).toEqual([0])
  })

  it('matches a block id too, and a leaf folded at a band is not a button there (folded wins)', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      exactBreakpoints: true,
      root: split('horizontal', [leaf('list', 'collection-list'), leaf('chart', 'bookings-chart')]),
      breakpoints: [
        { minWidth: 0, collapsed: ['chart'], buttons: ['bookings-chart'] },
        { minWidth: 361, collapsed: [] },
        { minWidth: 561, buttons: [] },
      ],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.buttonIds[0]).toEqual(['bookings-chart'])
    expect(plan.buttons.map(b => [b.key, b.tiers])).toEqual([['1', [361]]])
    // Folded at 0 only (read from `collapsed`; the plan has no `folds` list since #6004).
    expect(plan.collapsed).toEqual({ 0: ['chart'], 361: [], 561: [] })
  })

  it('a tree without buttons gives buttons: [] and empty lists per band', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split('horizontal', [leaf('a'), leaf('b')]),
      breakpoints: [{ minWidth: 0, collapsed: ['b'] }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.buttons).toEqual([])
    for (const t of plan.tiers) expect(plan.buttonIds[t]).toEqual([])
    // With no buttons the away bands are exactly the folded bands.
    for (const c of (tree.root as LayoutSplit).children) {
      expect(awayTiers(c, plan)).toEqual(plan.tiers.filter(t => isSubtreeCollapsed(c, new Set(plan.collapsed[t]))))
    }
  })

  it('keys a leaf inside a nested sub-layout by its plan path, with the nested label', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split('horizontal', [leaf('a'), { type: 'nested', label: 'App', layout: { renderer: 'panes', root: split('vertical', [leaf('x'), leaf('y')]) } }]),
      breakpoints: [{ minWidth: 0, buttons: ['y'] }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.buttons.map(b => ({ key: b.key, label: b.label, tiers: b.tiers }))).toEqual([{ key: '1.0.1', label: 'App', tiers: [0, 480, 720, 960] }])
  })
})

describe('isSubtreeAway (#5687)', () => {
  const c = (ids: string[]) => new Set(ids)
  const sub = split('vertical', [leaf('x'), leaf('y')])

  it('is true for a leaf that is folded or a button', () => {
    expect(isSubtreeAway(leaf('x'), c(['x']), c([]))).toBe(true)
    expect(isSubtreeAway(leaf('x'), c([]), c(['x']))).toBe(true)
    expect(isSubtreeAway(leaf('x'), c([]), c(['y']))).toBe(false)
  })

  it('is true for a sub-split of only buttons, or buttons + folds', () => {
    expect(isSubtreeAway(sub, c([]), c(['x', 'y']))).toBe(true)
    expect(isSubtreeAway(sub, c(['x']), c(['y']))).toBe(true)
  })

  it('is false when any child is still drawn', () => {
    expect(isSubtreeAway(sub, c([]), c(['x']))).toBe(false)
    expect(isSubtreeAway(sub, c(['y']), c([]))).toBe(false)
    expect(isSubtreeAway(sub, c([]), c([]))).toBe(false)
  })

  it('recurses into a nested sub-layout', () => {
    const nested: LayoutNode = { type: 'nested', layout: { renderer: 'panes', root: sub } }
    expect(isSubtreeAway(nested, c([]), c(['x', 'y']))).toBe(true)
    expect(isSubtreeAway(nested, c([]), c(['x']))).toBe(false)
  })

  it('equals isSubtreeCollapsed when the button set is empty', () => {
    for (const ids of [[], ['x'], ['y'], ['x', 'y']]) {
      expect(isSubtreeAway(sub, c(ids), c([]))).toBe(isSubtreeCollapsed(sub, c(ids)))
    }
  })
})

describe('hoistedButtons (#5687)', () => {
  // `sub` is two buttons at 0, only `x` a button at 480, no buttons from 720.
  const sub = split('vertical', [leaf('x'), leaf('y')])
  const tree: LayoutTree = {
    renderer: 'panes',
    root: split('horizontal', [leaf('a'), sub]),
    breakpoints: [{ minWidth: 0, buttons: ['x', 'y'] }, { minWidth: 480, buttons: ['x'] }, { minWidth: 720, buttons: [] }],
  }
  const plan = planLayoutTiers(tree)

  it('a sub-split lists its buttons only at the bands where the whole sub-split is away', () => {
    const hb = hoistedButtons(sub, plan)
    expect(hb.map(b => [b.leaf.id, b.key, b.tiers])).toEqual([['x', '1.0', [0]], ['y', '1.1', [0]]])
    expect(awayTiers(sub, plan)).toEqual([0])
  })

  it('a leaf child lists its own button bands', () => {
    const x = sub.children[0]!
    expect(hoistedButtons(x, plan).map(b => b.tiers)).toEqual([[0, 480]])
    expect(awayTiers(x, plan)).toEqual([0, 480])
  })

  it('a node with no buttons lists none', () => {
    expect(hoistedButtons(leaf('a'), plan)).toEqual([])
  })

  it('a folded leaf in an away sub-split is not a button', () => {
    const t2: LayoutTree = { renderer: 'panes', root: split('horizontal', [leaf('a'), sub]), breakpoints: [{ minWidth: 0, collapsed: ['x'], buttons: ['x', 'y'] }] }
    const p2 = planLayoutTiers(t2)
    expect(hoistedButtons(sub, p2).map(b => [b.leaf.id, b.tiers])).toEqual([['y', [0, 480, 720, 960]]])
  })
})
