/**
 * #6094 (T1, T2, T5, T6) — `unlinkNested`: « Délier de cette page » turns a saved block
 * (a nested box with a `ref`) into its loose blocks, on this page only, at every size.
 *
 * T1: the sub-layout's root takes the node's place with the node's outer size — in a row,
 *     in a column and as the whole box — in the main root and every same-shape breakpoint
 *     root; the input is untouched; not a nested box ⇒ same reference.
 * T2: pane ids — an id no list names is dropped; a named id only the unlinked part uses is
 *     kept; a named id shared with a copy outside gets a fresh id next to the old one in
 *     `buttons` / `collapsed` / `variants`; a saved block inside stays linked.
 * T5: a nested box with its own `sources` — after lift + unlink the box holds them and
 *     `collectLayoutStores` gives the same stores.
 * T6: the look at every size — each leaf keeps its block, button, fold and variant.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNested, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { unlinkNested } from '../layout-sizes'
import { liftNestedSources } from '../layout-sources'
import { isLeafButton, isLeafCollapsed, prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const row = (...children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'horizontal', children })
const col = (...children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'vertical', children })
const sized = <T extends LayoutNode>(n: T, defaultSize: number, minSize?: number): T => ({ ...n, defaultSize, ...(minSize !== undefined ? { minSize } : {}) })
const saved = (root: LayoutNode, extra: Partial<LayoutNested> = {}, layoutExtra: Partial<LayoutTree> = {}): LayoutNested =>
  ({ type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root, ...layoutExtra }, ...extra })
const tree = (root: LayoutNode, extra: Partial<LayoutTree> = {}): LayoutTree => ({ renderer: 'panes', root, ...extra })

/** A fixed id maker: q1, q2, … */
function ids() {
  let n = 0
  return () => `q${++n}`
}

/** Every leaf under `root` in plan order (nested boxes included). */
function leaves(root: LayoutNode): LayoutLeaf[] {
  if (root.type === 'leaf') return [root]
  if (root.type === 'split') return root.children.flatMap(leaves)
  return leaves(root.layout.root)
}

describe('T1 — unlinkNested puts the sub-layout in the node\'s place, at every size', () => {
  const inner = row(sized(leaf('a'), 30), sized(leaf('b'), 70))

  // covers: T1
  it('in a row: the inner root takes the node\'s size, in the main root and every same-shape checkpoint', () => {
    const before = tree(row(sized(saved(sized(inner, 55)), 40), sized(leaf('map'), 60)), {
      breakpoints: [{ minWidth: 960, root: row(sized(saved(inner), 70), sized(leaf('map'), 30)) }],
      exactBreakpoints: true,
    })
    const snapshot = structuredClone(before)
    const out = unlinkNested(before, [0])
    expect(before).toEqual(snapshot)
    expect(out.root).toEqual(row(sized(inner, 40), sized(leaf('map'), 60)))
    expect(out.breakpoints).toHaveLength(1)
    expect(out.breakpoints![0]!.root).toEqual(row(sized(inner, 70), sized(leaf('map'), 30)))
    expect(out.exactBreakpoints).toBe(true)
    expect(JSON.stringify(out)).not.toContain('saved-block-1')
  })

  // covers: T1
  it('in a column: minSize travels too, and a node with no size leaves none', () => {
    const before = tree(col(sized(saved(sized(inner, 20, 5)), 50, 10), saved(inner)))
    const out = unlinkNested(before, [0])
    expect(out.root).toEqual(col(sized(inner, 50, 10), saved(inner)))
    const out2 = unlinkNested(before, [1])
    expect(out2.root).toEqual(col(sized(saved(sized(inner, 20, 5)), 50, 10), inner))
  })

  // covers: T1
  it('as the whole box: the root becomes the inner root', () => {
    const out = unlinkNested(tree(saved(inner), { sources: { bookings: { options: { scope: 'team' } } } }), [])
    expect(out.root).toEqual(inner)
    expect(out.sources).toEqual({ bookings: { options: { scope: 'team' } } })
  })

  // covers: T1
  it('a leaf, a split or a wrong path gives the same reference back', () => {
    const t = tree(row(leaf('a'), saved(inner)))
    expect(unlinkNested(t, [0])).toBe(t)
    expect(unlinkNested(t, [])).toBe(t)
    expect(unlinkNested(t, [5])).toBe(t)
    expect(unlinkNested(t, [1, 0])).toBe(t)
  })
})

describe('T2 — unlinkNested pane ids', () => {
  // covers: T2
  it('an id no list names is dropped', () => {
    const t = tree(row(saved(row(leaf('a', { id: 'pa' }), leaf('b'))), leaf('map')))
    const out = unlinkNested(t, [0])
    expect(leaves(out.root).map(l => l.id)).toEqual([undefined, undefined, undefined])
  })

  // covers: T2
  it('a named id only the unlinked part uses is kept, and stays in buttons', () => {
    const t = tree(row(saved(row(leaf('a', { id: 'pa' }), leaf('b'))), leaf('map')), {
      breakpoints: [{ minWidth: 0, buttons: ['pa'] }, { minWidth: 960, buttons: [] }],
    })
    const out = unlinkNested(t, [0])
    expect(leaves(out.root)[0]!.id).toBe('pa')
    expect(out.breakpoints!.find(bp => bp.minWidth === 0)!.buttons).toEqual(['pa'])
  })

  // covers: T2
  it('the same saved block twice sharing a named id: the unlinked leaf gets a fresh id next to the old one', () => {
    const block = row(leaf('a', { id: 'pa' }), leaf('b', { id: 'pb' }))
    const t = tree(row(saved(block), saved(block)), {
      breakpoints: [{ minWidth: 0, buttons: ['pa'], collapsed: ['pb'], variants: { pa: 'cards' } }],
    })
    const out = unlinkNested(t, [0], ids())
    const all = leaves(out.root).map(l => l.id)
    expect(all).toEqual(['q1', 'q2', 'pa', 'pb'])
    expect(new Set(all).size).toBe(all.length)
    const bp = out.breakpoints![0]!
    expect(bp.buttons).toEqual(['pa', 'q1'])
    expect(bp.collapsed).toEqual(['pb', 'q2'])
    expect(bp.variants).toEqual({ pa: 'cards', q1: 'cards' })
    // The other copy is still the linked saved block.
    expect((out.root as LayoutSplit).children[1]).toEqual(saved(block))
  })

  // covers: T2
  it('a saved block inside the unlinked one keeps its ref and content', () => {
    const innerSaved = saved(row(leaf('c', { id: 'pc' }), leaf('d')), { ref: 'saved-block-2', label: 'Inner' })
    const t = tree(row(saved(row(leaf('a'), innerSaved)), leaf('map')))
    const out = unlinkNested(t, [0])
    expect(out.root).toEqual(row(row(leaf('a'), innerSaved), leaf('map')))
  })
})

describe('T5 — a nested box with its own sources', () => {
  // covers: T5
  it('after lift + unlink the box holds the sources and the stores are the same', () => {
    const personal = { options: { scope: 'personal' } }
    const root = row(saved(row(leaf('calendar', { source: 'bookings' }), leaf('list', { source: 'bookings' })), {}, { sources: { bookings: personal } }), leaf('map', { source: 'locations' }))
    const before = collectLayoutStores(tree(root))
    const lifted = liftNestedSources(root, undefined)
    const out = unlinkNested(tree(lifted.root, { sources: lifted.sources }), [0])
    expect(out.sources).toEqual({ bookings: personal })
    expect(JSON.stringify(out.root)).not.toContain('"sources"')
    expect(collectLayoutStores(out)).toEqual(before)
  })
})

describe('T6 — the look at every size stays the same', () => {
  type Look = { blockId: string, button: boolean, folded: boolean, variant?: string }
  function looks(t: LayoutTree, w: number): Look[] {
    const r = resolveLayoutAtWidth(prepareTiers(t), w)
    const b = new Set(r.buttons)
    const c = new Set(r.collapsed)
    return leaves(r.root).map(l => ({
      blockId: l.blockId,
      button: isLeafButton(l, b, c),
      folded: isLeafCollapsed(l, c),
      variant: (l.id && r.variants[l.id]) || r.variants[l.blockId],
    }))
  }

  // covers: T6
  it('each leaf keeps its block, button, fold and variant at 0, every minWidth and 1400', () => {
    const block = row(leaf('locations', { id: 'ploc' }), leaf('chart'), leaf('list'))
    const t = tree(row(sized(saved(block), 70), sized(leaf('map'), 30)), {
      breakpoints: [
        { minWidth: 0, buttons: ['ploc'], variants: { ploc: 'cards' } },
        { minWidth: 480, buttons: ['chart'], collapsed: ['list'] },
        { minWidth: 960, buttons: [], collapsed: [], root: row(sized(saved(block), 40), sized(leaf('map'), 60)) },
      ],
    })
    const out = unlinkNested(t, [0])
    expect(JSON.stringify(out)).not.toContain('saved-block-1')
    for (const w of [0, ...t.breakpoints!.map(bp => bp.minWidth), 1400]) {
      expect(looks(out, w), `at ${w}`).toEqual(looks(t, w))
    }
    // The widths set per size survive.
    expect(resolveLayoutAtWidth(prepareTiers(out), 1400).root).toMatchObject({ children: [{ defaultSize: 40 }, { defaultSize: 60 }] })
  })
})
