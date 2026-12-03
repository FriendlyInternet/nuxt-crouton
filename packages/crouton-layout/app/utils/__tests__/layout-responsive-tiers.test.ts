/**
 * Size tiers (#4772) — the pure helpers the server-drawn layout and the editor
 * (#4853) share: snap checkpoints to tiers, make checkpoint roots sizes-only, and
 * resolve a layout at every tier at once.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import {
  foldedLeaves,
  partitionCollapsed,
  planLayoutTiers,
  prepareTiers,
  resolveLayoutAtWidth,
  snapBreakpoints,
} from '../layout-responsive'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const split = (children: LayoutNode[], sizes?: number[]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes ? children.map((c, i) => ({ ...c, defaultSize: sizes[i] })) : children,
})

describe('snapBreakpoints (T1)', () => {
  it('floors 375/812/1280 to 0/720/960', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: leaf('a'),
      breakpoints: [{ minWidth: 375, label: 's' }, { minWidth: 812, label: 'm' }, { minWidth: 1280, label: 'l' }],
    }
    const out = snapBreakpoints(tree)
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([0, 720, 960])
    expect(out.root).toBe(tree.root)
  })

  it('merges 720 + 812 into one 720 checkpoint, 812 winning the fields it defines', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: leaf('a'),
      breakpoints: [
        { minWidth: 812, collapsed: ['b'], label: undefined },
        { minWidth: 720, collapsed: ['a'], variants: { a: 'cards' }, label: 'Tablet' },
      ],
    }
    const out = snapBreakpoints(tree)
    expect(out.breakpoints).toEqual([{ minWidth: 720, collapsed: ['b'], variants: { a: 'cards' }, label: 'Tablet' }])
  })

  it('returns the tree as-is when there are no checkpoints', () => {
    const tree: LayoutTree = { renderer: 'panes', root: leaf('a') }
    expect(snapBreakpoints(tree)).toBe(tree)
  })
})

describe('planLayoutTiers', () => {
  it('(T2) per-tier split sizes, inherited upward; same in a nested node; root by reference', () => {
    const base = split([leaf('a'), leaf('b')], [60, 40])
    const tree: LayoutTree = {
      renderer: 'panes',
      root: base,
      breakpoints: [{ minWidth: 960, root: split([leaf('a'), leaf('b')], [30, 70]) }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.root).toBe(tree.root)
    expect(plan.sizes.get('')).toEqual({ 0: [60, 40], 480: [60, 40], 720: [60, 40], 960: [30, 70] })
    expect(plan.ignoredShapeTiers).toEqual([])
    expect(Object.keys(plan.collapsed).map(Number).sort((a, b) => a - b)).toEqual([0, 480, 720, 960])

    const nestedTree: LayoutTree = {
      renderer: 'panes',
      root: split([leaf('x'), { type: 'nested', layout: { renderer: 'panes', root: base } }], [50, 50]),
      breakpoints: [{
        minWidth: 960,
        root: split([leaf('x'), { type: 'nested', layout: { renderer: 'panes', root: split([leaf('a'), leaf('b')], [30, 70]) } }], [50, 50]),
      }],
    }
    const nestedPlan = planLayoutTiers(nestedTree)
    expect(nestedPlan.sizes.get('1.0')).toEqual({ 0: [60, 40], 480: [60, 40], 720: [60, 40], 960: [30, 70] })
  })

  it('(T3) a checkpoint root of a different shape is ignored, its collapsed set still applies', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split([leaf('a'), leaf('b')], [60, 40]),
      breakpoints: [{ minWidth: 720, root: split([leaf('a'), leaf('b'), leaf('c')], [20, 30, 50]), collapsed: ['b'] }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.ignoredShapeTiers).toEqual([720])
    expect(plan.sizes.get('')![720]).toEqual([60, 40])
    expect(plan.collapsed[720]).toEqual(['b'])
  })

  it('(T4) folds list the base leaf with the tiers it folds at', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split([leaf('a'), leaf('b')]),
      breakpoints: [{ minWidth: 0, collapsed: ['b'] }, { minWidth: 720, collapsed: [] }],
    }
    const plan = planLayoutTiers(tree)
    expect(plan.folds).toHaveLength(1)
    expect(plan.folds[0]!.leaf).toBe((tree.root as { children: LayoutNode[] }).children[1])
    expect(plan.folds[0]!.tiers).toEqual([0, 480])
    expect(plan.folds[0]!.key).toBe('1')
    expect(plan.collapsed[720]).toEqual([])
  })
})

describe('prepareTiers (T11)', () => {
  it('(i) a same-shape checkpoint root keeps its sizes; the main config wins', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split([leaf('a', { config: { x: 2 } }), leaf('b')], [50, 50]),
      breakpoints: [{ minWidth: 720, root: split([leaf('a', { config: { x: 1 } }), leaf('b')], [30, 70]) }],
    }
    const r = resolveLayoutAtWidth(prepareTiers(tree), 720)
    expect(r.root).toEqual(split([leaf('a', { config: { x: 2 } }), leaf('b')], [30, 70]))
  })

  it('(ii) a different-shape checkpoint root is dropped, its collapsed set kept', () => {
    const main = split([leaf('a'), leaf('b'), leaf('c')])
    const tree: LayoutTree = {
      renderer: 'panes',
      root: main,
      breakpoints: [{ minWidth: 720, root: split([leaf('a'), leaf('b')]), collapsed: ['b'] }],
    }
    const r = resolveLayoutAtWidth(prepareTiers(tree), 720)
    expect(r.root).toBe(main)
    expect(r.collapsed).toEqual(['b'])
  })

  it('(iii) never mutates its input', () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split([leaf('a', { config: { x: 2 } }), leaf('b')], [50, 50]),
      breakpoints: [
        { minWidth: 812, root: split([leaf('a'), leaf('b')], [30, 70]) },
        { minWidth: 720, collapsed: ['a'] },
        { minWidth: 1280, root: split([leaf('a'), leaf('c')]) },
      ],
    }
    const before = structuredClone(tree)
    prepareTiers(tree)
    planLayoutTiers(tree)
    expect(tree).toEqual(before)
  })
})

describe('foldedLeaves (T12)', () => {
  it('returns the leaf objects in partitionCollapsed order, into nested, two panes of one block by id', () => {
    const p1 = leaf('cfg', { id: 'p1' })
    const p2 = leaf('cfg', { id: 'p2' })
    const inner = leaf('inner')
    const z = leaf('z')
    const root = split([
      p1,
      { type: 'nested', label: 'App', layout: { renderer: 'panes', root: split([inner, leaf('keep')]) } },
      p2,
      z,
    ])
    const ids = ['p2', 'inner', 'z']
    const leaves = foldedLeaves(root, ids)
    const panes = partitionCollapsed(root, ids).collapsed
    expect(leaves).toHaveLength(panes.length)
    expect(leaves[0]).toBe(inner)
    expect(leaves[1]).toBe(p2)
    expect(leaves[2]).toBe(z)
    expect(leaves.map(l => l.blockId)).toEqual(panes.map(p => p.blockId))
    expect(panes[0]!.label).toBe('App')
    expect(foldedLeaves(root, [])).toEqual([])
  })
})
