import { describe, it, expect } from 'vitest'
import {
  composeSplitterItems,
  editorSplitterItems,
  splitterHandleClass,
  editorHandleClass,
  rendererSplitterItems,
  rendererHandleClass,
  collapseAction,
  hugPaneStyle,
  drawnRowSizes,
  editorRowItems,
  editorButtonItems,
} from '../layout-splitter-items'
import { panelMinSizePct } from '../layout-viability'
import type { LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'

const leaf = (id: string, extra: Partial<LayoutNode> = {}): LayoutNode =>
  ({ id, type: 'leaf', blockId: id, ...extra } as LayoutNode)

const split = (children: LayoutNode[], direction: 'horizontal' | 'vertical' = 'horizontal'): LayoutSplit =>
  ({ id: 's', type: 'split', direction, children } as LayoutSplit)

// #5912 T1 — the page editor draws a buttons-only child's leaves (walk order, flattened) in its parent.
describe('editorButtonItems (#5912)', () => {
  it('flattens row(a, row(b, chart)) at [0] to its leaves with full paths', () => {
    const child = split([leaf('a'), split([leaf('b'), leaf('chart')])])
    const items = editorButtonItems(child, [0])
    expect(items.map(it => (it.node as { blockId: string }).blockId)).toEqual(['a', 'b', 'chart'])
    expect(items.map(it => it.path)).toEqual([[0, 0], [0, 1, 0], [0, 1, 1]])
  })

  it('keeps a leaf as one item at its own path', () => {
    const a = leaf('a')
    expect(editorButtonItems(a, [2, 1])).toEqual([{ node: a, path: [2, 1] }])
  })

  it('keeps a nested box as one item (its inside is not editable)', () => {
    const nested = { type: 'nested', layout: { renderer: 'panes', root: split([leaf('a'), leaf('b')]) } } as unknown as LayoutNode
    expect(editorButtonItems(nested, [1])).toEqual([{ node: nested, path: [1] }])
  })
})

// #5795 T10 — the page editor's row: a button takes its own width, the panes share the rest,
// a pane is raised to its minimum from the other panes.
describe('drawnRowSizes (#5795)', () => {
  const round = (s: number[]) => s.map(v => Math.round(v * 10) / 10)

  it('no button and no floor: the saved shares (scaled to 100)', () => {
    expect(round(drawnRowSizes({ shares: [30, 70], button: [false, false], buttonPct: [0, 0], minPct: [0, 0] }))).toEqual([30, 70])
    expect(round(drawnRowSizes({ shares: [20, 20], button: [], buttonPct: [], minPct: [] }))).toEqual([50, 50])
  })

  it('a button takes its own %; the panes share the rest by their saved shares', () => {
    // A 50/50 row with the chart a button 11.5 % wide: A takes the other 88.5.
    expect(round(drawnRowSizes({ shares: [50, 50], button: [false, true], buttonPct: [10, 11.5], minPct: [0, 28] }))).toEqual([88.5, 11.5])
    // Three: the button 10 %, the two panes split 90 as 30:30.
    expect(round(drawnRowSizes({ shares: [30, 40, 30], button: [false, true, false], buttonPct: [0, 10, 0], minPct: [0, 0, 0] }))).toEqual([45, 10, 45])
  })

  it('a buttons-only sub-split is treated like a button', () => {
    expect(round(drawnRowSizes({ shares: [40, 30, 30], button: [false, true, false], buttonPct: [0, 20, 0], minPct: [0, 0, 0] }))).toEqual([45.7, 20, 34.3])
  })

  it('85/15 at 1000 with a 280 px floor: 72/28 (raised from the other pane)', () => {
    expect(round(drawnRowSizes({ shares: [85, 15], button: [false, false], buttonPct: [10, 10], minPct: [0, 28] }))).toEqual([72, 28])
  })

  it('the room comes from the other panes by what they have above their own minimum', () => {
    // c needs 30: 20 more, taken from a (slack 50) and b (slack 30 → 20 above its 10) as 50:20.
    const s = drawnRowSizes({ shares: [50, 40, 10], button: [false, false, false], buttonPct: [0, 0, 0], minPct: [0, 20, 30] })
    expect(round(s)).toEqual([35.7, 34.3, 30])
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6)
  })
})

describe('editorRowItems (#5795)', () => {
  const row = split([leaf('a'), leaf('chart'), split([leaf('b'), leaf('c')])])
  const items = editorRowItems(row, () => 10, {
    foldable: [false, true, false],
    fixed: [false, false, true],
    buttonPct: [0, 11.5, 20],
    drawn: [68.5, 11.5, 20],
  })

  it('draws at the drawn sizes', () => {
    expect(items.map(i => i.defaultSize)).toEqual([68.5, 11.5, 20])
  })

  it('a foldable leaf is collapsible at its button width; the others are not', () => {
    expect(items[1]).toMatchObject({ collapsible: true, collapsedSize: 11.5, minSize: 10 })
    expect(items[0]!.collapsible).toBeUndefined()
    expect(items[2]!.collapsible).toBeUndefined()
  })

  it('a fixed child (buttons-only sub-split) has minSize === maxSize, its button width', () => {
    expect(items[2]!.minSize).toBe(20)
    expect(items[2]!.maxSize).toBe(20)
    expect(items[0]!.maxSize).toBeUndefined()
  })
})

describe('composeSplitterItems', () => {
  it('uses the authored defaultSize', () => {
    const items = composeSplitterItems(split([leaf('a', { defaultSize: 30 }), leaf('b', { defaultSize: 70 })]))
    expect(items.map(i => i.defaultSize)).toEqual([30, 70])
  })

  it('falls back to an equal share per child (not renormalised)', () => {
    expect(composeSplitterItems(split([leaf('a'), leaf('b'), leaf('c')])).map(i => i.defaultSize))
      .toEqual([100 / 3, 100 / 3, 100 / 3])
    expect(composeSplitterItems(split([leaf('a', { defaultSize: 50 }), leaf('b'), leaf('c')])).map(i => i.defaultSize))
      .toEqual([50, 100 / 3, 100 / 3])
  })

  it('carries no minSize, even when a child has an authored minSize', () => {
    const items = composeSplitterItems(split([leaf('a', { minSize: 20 }), leaf('b')]))
    for (const item of items) expect('minSize' in item).toBe(false)
  })

  it('has no id, and a shared pane slot, overflow-hidden class and block panel', () => {
    for (const item of composeSplitterItems(split([leaf('a'), leaf('b')]))) {
      expect('id' in item).toBe(false)
      expect(item.slot).toBe('pane')
      expect(item.class).toBe('overflow-hidden')
      expect(item.ui?.panel).toBe('block')
    }
  })

  it('returns new objects each call', () => {
    const s = split([leaf('a'), leaf('b')])
    const first = composeSplitterItems(s)
    first[0]!.ui!.panel = 'flex'
    first[0]!.defaultSize = 1
    const second = composeSplitterItems(s)
    expect(second[0]!.ui?.panel).toBe('block')
    expect(second[0]!.defaultSize).toBe(50)
    expect(second[0]!.ui).not.toBe(first[0]!.ui)
  })
})

describe('editorSplitterItems', () => {
  it('sets minSize per child in order, keeping the compose defaultSize', () => {
    const s = split([leaf('a', { defaultSize: 30 }), leaf('b', { defaultSize: 70 })])
    const mins = [10, 25]
    const items = editorSplitterItems(s, child => mins[s.children.indexOf(child)]!)
    expect(items.map(i => i.minSize)).toEqual([10, 25])
    expect(items.map(i => i.defaultSize)).toEqual([30, 70])
    const fallback = editorSplitterItems(split([leaf('a'), leaf('b'), leaf('c')]), () => 0)
    expect(fallback.map(i => i.defaultSize)).toEqual([100 / 3, 100 / 3, 100 / 3])
  })

  it('ties to the real panelMinSizePct floor maths', () => {
    const minWidthFor = (id: string) => (id === 'wide' ? 300 : 0)
    const h = split([leaf('wide'), leaf('b', { minSize: 5 })], 'horizontal')
    expect(editorSplitterItems(h, c => panelMinSizePct('horizontal', c, 1000, minWidthFor)).map(i => i.minSize))
      .toEqual([30, 5])
    const v = split([leaf('wide', { minSize: 12 }), leaf('b')], 'vertical')
    expect(editorSplitterItems(v, c => panelMinSizePct('vertical', c, 1000, minWidthFor)).map(i => i.minSize))
      .toEqual([12, 0])
  })

  // #5264: two 520 px Calendars in a 390 px pane are 90 % each — floors no splitter can meet
  it('scales floors that add up to more than 100 down to fit', () => {
    const s = split([leaf('a'), leaf('b')])
    expect(editorSplitterItems(s, () => 90).map(i => i.minSize)).toEqual([50, 50])
    const mins = [60, 30, 30]
    const three = editorSplitterItems(split([leaf('a'), leaf('b'), leaf('c')]), c => mins[['a', 'b', 'c'].indexOf((c as { blockId: string }).blockId)]!)
    expect(three.map(i => i.minSize)).toEqual([50, 25, 25])
  })
})

describe('splitterHandleClass', () => {
  it('maps orientation + thickness to a plain width/height utility', () => {
    const h = splitterHandleClass('horizontal', 'px')
    expect(h).toContain('w-px')
    expect(h).not.toContain('h-')
    expect(splitterHandleClass('vertical', 'px')).toBe('h-px')
  })
})

// T3 — step 11b of #3955: the page editors' handle is one gap wide, the line centred in it.
describe('editorHandleClass', () => {
  const tokens = (s: string) => s.split(/\s+/)

  it('horizontal: one gap wide, no background, a centred full-height 1 px / 4 px line', () => {
    for (const [thickness, line] of [['px', 'after:w-px'], ['1', 'after:w-1']] as const) {
      const t = tokens(editorHandleClass('horizontal', thickness))
      expect(t).toContain('w-(--ui-layout-gap)')
      expect(t).toContain('bg-transparent')
      expect(t).toEqual(expect.arrayContaining(['after:absolute', 'after:inset-y-0', 'after:left-1/2', 'after:-translate-x-1/2', line, 'after:bg-border', 'hover:after:bg-primary']))
      // No plain thickness left for the theme's `w-2` to fight with, and no own colour.
      expect(t).not.toContain('w-px')
      expect(t).not.toContain('w-1')
      expect(t).not.toContain('bg-border')
      expect(t.some(c => c.startsWith('h-'))).toBe(false)
    }
  })

  it('vertical: one gap tall, the line centred across the full width', () => {
    for (const [thickness, line] of [['px', 'after:h-px'], ['1', 'after:h-1']] as const) {
      const t = tokens(editorHandleClass('vertical', thickness))
      expect(t).toContain('h-(--ui-layout-gap)')
      expect(t).toEqual(expect.arrayContaining(['after:absolute', 'after:inset-x-0', 'after:top-1/2', 'after:-translate-y-1/2', line, 'after:bg-border', 'hover:after:bg-primary']))
      expect(t.some(c => c.startsWith('w-'))).toBe(false)
    }
  })

  it('never overrides the theme\'s focus outline', () => {
    for (const d of ['horizontal', 'vertical'] as const) {
      for (const k of ['px', '1'] as const) expect(editorHandleClass(d, k)).not.toContain('focus-visible')
    }
  })
})

describe('rendererSplitterItems', () => {
  const minWidthFor = (id: string) => (id === 'wide' ? 300 : 0)
  const floor = (c: LayoutNode) => panelMinSizePct('horizontal', c, 1000, minWidthFor)

  it('without a collapse context: editor sizes + floors, no collapse keys', () => {
    const s = split([leaf('wide', { defaultSize: 40 }), leaf('b', { minSize: 5 })])
    const items = rendererSplitterItems(s, floor, null)
    expect(items.map(i => i.defaultSize)).toEqual([40, 50])
    expect(items.map(i => i.minSize)).toEqual([30, 5])
    for (const item of items) {
      expect('collapsible' in item).toBe(false)
      expect('collapsedSize' in item).toBe(false)
      expect('id' in item).toBe(false)
      expect(item.class).toBe('overflow-hidden')
      expect(item.ui?.panel).toBe('block')
      expect(item.slot).toBe('pane')
    }
  })

  it('in-place collapse: the collapsed child is pinned to pct, all are collapsible with the style class', () => {
    const s = split([leaf('wide', { defaultSize: 40 }), leaf('b', { defaultSize: 60, minSize: 5 })])
    const items = rendererSplitterItems(s, floor, { collapsed: [true, false], pct: 6, style: 'spring-drawer' })
    expect(items[0]).toMatchObject({ defaultSize: 6, minSize: 6, collapsible: true, collapsedSize: 6 })
    expect(items[1]).toMatchObject({ defaultSize: 60, minSize: 5, collapsible: true, collapsedSize: 6 })
    for (const item of items) {
      expect(item.class).toContain('mq-co-spring-drawer')
      expect(item.class).toContain('overflow-hidden')
    }
  })

  it('in-place with nothing collapsed: sizes + floors equal the no-collapse case (expand-back)', () => {
    const s = split([leaf('wide', { defaultSize: 40 }), leaf('b', { minSize: 5 })])
    const plain = rendererSplitterItems(s, floor, null)
    const items = rendererSplitterItems(s, floor, { collapsed: [false, false], pct: 6, style: 'iris-portal' })
    expect(items.map(i => i.defaultSize)).toEqual(plain.map(i => i.defaultSize))
    expect(items.map(i => i.minSize)).toEqual(plain.map(i => i.minSize))
    for (const item of items) {
      expect(item.collapsible).toBe(true)
      expect(item.collapsedSize).toBe(6)
    }
  })

  it('returns new objects each call', () => {
    const s = split([leaf('a'), leaf('b')])
    const ctx = { collapsed: [false, false], pct: 6, style: 'spring-drawer' }
    const first = rendererSplitterItems(s, () => 0, ctx)
    first[0]!.ui!.panel = 'flex'
    const second = rendererSplitterItems(s, () => 0, ctx)
    expect(second[0]!.ui?.panel).toBe('block')
    expect(second[0]!.ui).not.toBe(first[0]!.ui)
  })
})

describe('rendererHandleClass', () => {
  it('interactive: the gap-wide handle with a 1 px centred line per orientation', () => {
    expect(rendererHandleClass('horizontal', true)).toBe(editorHandleClass('horizontal', 'px'))
    expect(rendererHandleClass('vertical', true)).toBe(editorHandleClass('vertical', 'px'))
    expect(rendererHandleClass('horizontal', true)).toContain('after:w-px')
  })

  it('not interactive: invisible but one gap wide (the panes keep their gap, no seam, no tab stop)', () => {
    expect(rendererHandleClass('horizontal', false)).toBe('invisible w-(--ui-layout-gap)')
    expect(rendererHandleClass('vertical', false)).toBe('invisible h-(--ui-layout-gap)')
    expect(rendererHandleClass('horizontal', false)).not.toContain('hidden')
    // View-only in-place collapse still gets collapsible items (paired with the invisible handle).
    const items = rendererSplitterItems(split([leaf('a'), leaf('b')]), () => 0, { collapsed: [true, false], pct: 6, style: 'crt-power-down' })
    expect(items.every(i => i.collapsible === true && i.collapsedSize === 6)).toBe(true)
  })
})

describe('collapseAction', () => {
  it('collapses / expands only when the wanted state differs from the live one', () => {
    expect(collapseAction(true, false)).toBe('collapse')
    expect(collapseAction(false, true)).toBe('expand')
    expect(collapseAction(true, true)).toBeNull()
    expect(collapseAction(false, false)).toBeNull()
  })

  it('never touches a panel with no collapse context', () => {
    expect(collapseAction(undefined, true)).toBeNull()
    expect(collapseAction(undefined, false)).toBeNull()
  })
})

describe('hugPaneStyle (#2562)', () => {
  it.each([
    { hug: true, direction: 'vertical', minHeight: 120, expected: { flex: '0 0 auto' } },
    { hug: true, direction: 'horizontal', minHeight: 120, expected: { flex: '0 0 auto' } },
    { hug: false, direction: 'vertical', minHeight: 160, expected: { flex: '1 1 0', minHeight: '160px' } },
    { hug: false, direction: 'vertical', minHeight: 239.6, expected: { flex: '1 1 0', minHeight: '240px' } },
    { hug: false, direction: 'horizontal', minHeight: 160, expected: { flex: '1 1 0' } },
  ] as const)('hug=$hug $direction min=$minHeight → $expected', ({ hug, direction, minHeight, expected }) => {
    expect(hugPaneStyle(hug, direction, minHeight)).toEqual(expected)
  })
})
