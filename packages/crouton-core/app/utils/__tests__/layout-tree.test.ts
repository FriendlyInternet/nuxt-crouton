import { describe, it, expect } from 'vitest'
import { sanitizeLayoutTree } from '../layout-tree'
import type { LayoutTree } from '../../types/layout'

const validTree: LayoutTree = {
  renderer: 'panes',
  root: {
    type: 'split',
    direction: 'horizontal',
    children: [
      { type: 'leaf', blockId: 'collection-list', defaultSize: 40 },
      { type: 'leaf', blockId: 'entity-form', config: { heading: 'Edit' } },
    ],
  },
}

describe('sanitizeLayoutTree — accepts well-formed trees', () => {
  it('passes a full { renderer, root } tree through', () => {
    expect(sanitizeLayoutTree(validTree)).toEqual(validTree)
  })

  it('accepts a bare root node and defaults renderer to panes', () => {
    expect(sanitizeLayoutTree(validTree.root)).toEqual(validTree)
  })

  it('accepts a single leaf root', () => {
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'stats' })).toEqual({
      renderer: 'panes',
      root: { type: 'leaf', blockId: 'stats' },
    })
  })
})

describe('sanitizeLayoutTree — rejects / strips malformed input', () => {
  it('returns null for non-objects', () => {
    expect(sanitizeLayoutTree(null)).toBeNull()
    expect(sanitizeLayoutTree('hax')).toBeNull()
    expect(sanitizeLayoutTree(42)).toBeNull()
  })

  it('returns null for an unknown renderer', () => {
    expect(sanitizeLayoutTree({ renderer: 'vue-flow', root: validTree.root })).toBeNull()
  })

  it('returns null for a leaf without a blockId', () => {
    expect(sanitizeLayoutTree({ type: 'leaf' })).toBeNull()
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 123 })).toBeNull()
  })

  it('returns null for a split with a bad direction or no children', () => {
    expect(sanitizeLayoutTree({ type: 'split', direction: 'diagonal', children: [{ type: 'leaf', blockId: 'x' }] })).toBeNull()
    expect(sanitizeLayoutTree({ type: 'split', direction: 'horizontal', children: [] })).toBeNull()
  })

  it('invalidates a whole split if any child is bad (no silent holes)', () => {
    expect(sanitizeLayoutTree({
      type: 'split',
      direction: 'horizontal',
      children: [{ type: 'leaf', blockId: 'ok' }, { type: 'leaf' }],
    })).toBeNull()
  })

  it('drops unknown keys and prototype pollution, keeping only known fields', () => {
    const out = sanitizeLayoutTree({
      type: 'leaf',
      blockId: 'stats',
      evil: 'x',
      __proto__: { polluted: true },
      defaultSize: 50,
    })
    expect(out).toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'stats', defaultSize: 50 } })
    expect((out as unknown as Record<string, unknown>).evil).toBeUndefined()
  })

  it('drops out-of-range sizes', () => {
    const out = sanitizeLayoutTree({ type: 'leaf', blockId: 'stats', defaultSize: 999, minSize: -5 })
    expect(out).toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'stats' } })
  })

  it('keeps a valid collapse recipe, drops a partial/invalid one (#852)', () => {
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'stats', collapse: { edge: 'left', affordance: 'dot' } }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'stats', collapse: { edge: 'left', affordance: 'dot' } } })
    // partial (no affordance) / bogus values → dropped, not half-trusted
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'stats', collapse: { edge: 'left' } }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'stats' } })
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'stats', collapse: { edge: 'sideways', affordance: 'tab' } }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'stats' } })
  })

  it('keeps a valid placement + reveal on the recipe, drops unknown values (#2418)', () => {
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'form', collapse: { edge: 'bottom', affordance: 'button', placement: 'nav', reveal: 'sheet' } }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'form', collapse: { edge: 'bottom', affordance: 'button', placement: 'nav', reveal: 'sheet' } } })
    // unknown placement / reveal → those two fields dropped, the recipe itself kept
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'form', collapse: { edge: 'left', affordance: 'tab', placement: 'floating', reveal: 'popover' } }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'form', collapse: { edge: 'left', affordance: 'tab' } } })
  })

  it('keeps a leaf\'s own id, drops an empty or non-string one (#2490)', () => {
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'form', id: 'p1' }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'form', id: 'p1' } })
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'form', id: '' }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'form' } })
    expect(sanitizeLayoutTree({ type: 'leaf', blockId: 'form', id: 42 }))
      .toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'form' } })
  })

  it('rejects a tree nested past the depth cap', () => {
    let node: Record<string, unknown> = { type: 'leaf', blockId: 'deep' }
    for (let i = 0; i < 20; i++) {
      node = { type: 'split', direction: 'horizontal', children: [node] }
    }
    expect(sanitizeLayoutTree(node)).toBeNull()
  })
})

describe('sanitizeLayoutTree — recursive nested layouts (WS2 #871)', () => {
  const appLayout: LayoutTree = {
    renderer: 'panes',
    root: {
      type: 'split',
      direction: 'vertical',
      children: [
        { type: 'leaf', blockId: 'bookings-calendar' },
        { type: 'leaf', blockId: 'entity-form' },
      ],
    },
  }

  it('accepts a nested node hosting a sub-layout', () => {
    expect(sanitizeLayoutTree({ type: 'nested', layout: appLayout, label: 'Bookings' })).toEqual({
      renderer: 'panes',
      root: { type: 'nested', layout: appLayout, label: 'Bookings' },
    })
  })

  it('accepts a page-layout whose panes are app-layouts (layouts in layouts)', () => {
    const out = sanitizeLayoutTree({
      type: 'split',
      direction: 'horizontal',
      children: [
        { type: 'nested', layout: appLayout },
        { type: 'leaf', blockId: 'stats' },
      ],
    })
    expect(out?.root).toMatchObject({ type: 'split' })
    expect((out!.root as { children: unknown[] }).children[0]).toMatchObject({
      type: 'nested',
      layout: { renderer: 'panes' },
    })
  })

  it('normalizes a bare-root sub-layout into a full tree', () => {
    expect(sanitizeLayoutTree({ type: 'nested', layout: { type: 'leaf', blockId: 'stats' } })).toEqual({
      renderer: 'panes',
      root: { type: 'nested', layout: { renderer: 'panes', root: { type: 'leaf', blockId: 'stats' } } },
    })
  })

  it('rejects a nested node whose sub-layout is missing or malformed (no silent hole)', () => {
    expect(sanitizeLayoutTree({ type: 'nested' })).toBeNull()
    expect(sanitizeLayoutTree({ type: 'nested', layout: { type: 'leaf' } })).toBeNull()
    expect(sanitizeLayoutTree({ type: 'nested', layout: { renderer: 'vue-flow', root: { type: 'leaf', blockId: 'x' } } })).toBeNull()
  })

  it('drops an empty label and out-of-range sizes on a nested node', () => {
    expect(sanitizeLayoutTree({
      type: 'nested',
      layout: { type: 'leaf', blockId: 'stats' },
      label: '',
      defaultSize: 999,
    })).toEqual({
      renderer: 'panes',
      root: { type: 'nested', layout: { renderer: 'panes', root: { type: 'leaf', blockId: 'stats' } } },
    })
  })

  it('counts nesting toward the depth cap (layouts-in-layouts can’t blow the stack)', () => {
    let layout: Record<string, unknown> = { renderer: 'panes', root: { type: 'leaf', blockId: 'deep' } }
    for (let i = 0; i < 20; i++) {
      layout = { renderer: 'panes', root: { type: 'nested', layout } }
    }
    expect(sanitizeLayoutTree(layout)).toBeNull()
  })
})

describe('sanitizeLayoutTree — saved-block ref on a nested node (#5338)', () => {
  const inner = { renderer: 'panes', root: { type: 'leaf', blockId: 'bookings-calendar', source: 'bookings#2' } }
  const rootOf = (node: Record<string, unknown>) => sanitizeLayoutTree({ renderer: 'panes', root: node })?.root

  // covers: T1
  it('keeps a valid ref', () => {
    expect(rootOf({ type: 'nested', ref: 'saved-block-x', label: 'P', layout: inner })).toEqual({
      type: 'nested', ref: 'saved-block-x', label: 'P', layout: inner,
    })
  })

  // covers: T1
  it('drops a non-string, empty or 65-char ref', () => {
    for (const ref of [42, '', 'x'.repeat(65), { id: 'a' }]) {
      expect(rootOf({ type: 'nested', ref, layout: inner })).toEqual({ type: 'nested', layout: inner })
    }
    expect((rootOf({ type: 'nested', ref: 'x'.repeat(64), layout: inner }) as { ref?: string }).ref).toBe('x'.repeat(64))
  })

  // covers: T1
  it('leaves a nested node without ref unchanged', () => {
    expect(rootOf({ type: 'nested', label: 'P', layout: inner })).toEqual({ type: 'nested', label: 'P', layout: inner })
  })
})

describe('sanitizeLayoutTree — authored breakpoints (WS5 #874)', () => {
  it('keeps well-formed breakpoints with only known fields', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root: { type: 'leaf', blockId: 'list' },
      breakpoints: [
        { minWidth: 768, label: 'Tablet', collapsed: ['list'], variants: { list: 'cards' }, collapseStyle: 'gutter-tabs' },
      ],
    })
    expect(clean?.breakpoints).toEqual([
      { minWidth: 768, label: 'Tablet', collapsed: ['list'], variants: { list: 'cards' }, collapseStyle: 'gutter-tabs' },
    ])
  })

  it('drops a breakpoint without a finite non-negative minWidth, and strips stray keys', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root: { type: 'leaf', blockId: 'list' },
      breakpoints: [
        { minWidth: -5, collapsed: ['list'] },
        { minWidth: 'wide' },
        { minWidth: 600, evil: 'x', variants: { a: 'cards', b: 2 } },
      ],
    })
    // Only the 600 survives; its non-string variant value and stray key are dropped.
    expect(clean?.breakpoints).toEqual([{ minWidth: 600, variants: { a: 'cards' } }])
  })

  it('omits the field entirely when no breakpoint is usable', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root: { type: 'leaf', blockId: 'list' },
      breakpoints: [{ minWidth: -1 }, 'nope'],
    })
    expect(clean).toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'list' } })
    expect(clean && 'breakpoints' in clean).toBe(false)
  })

  it('keeps a known collapseStyle and drops an unknown one (WS6 #875)', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root: { type: 'leaf', blockId: 'list' },
      breakpoints: [
        { minWidth: 600, collapsed: ['list'], collapseStyle: 'iris-portal' }, // valid → kept
        { minWidth: 900, collapsed: ['list'], collapseStyle: 'header-toggle' }, // never promoted → dropped
        { minWidth: 1200, collapsed: ['list'], collapseStyle: 42 }, // non-string → dropped
      ],
    })
    expect(clean?.breakpoints).toEqual([
      { minWidth: 600, collapsed: ['list'], collapseStyle: 'iris-portal' },
      { minWidth: 900, collapsed: ['list'] },
      { minWidth: 1200, collapsed: ['list'] },
    ])
  })

  it('validates a breakpoint root override through the node sanitizer', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root: { type: 'leaf', blockId: 'list' },
      breakpoints: [
        { minWidth: 1024, root: { type: 'split', direction: 'vertical', children: [{ type: 'leaf', blockId: 'list' }, { type: 'leaf', blockId: 'form' }] } },
        { minWidth: 1280, root: { type: 'leaf', blockId: 123 } }, // invalid → root dropped, bp kept
      ],
    })
    expect(clean?.breakpoints?.[0]?.root).toEqual({
      type: 'split',
      direction: 'vertical',
      children: [{ type: 'leaf', blockId: 'list' }, { type: 'leaf', blockId: 'form' }],
    })
    expect(clean?.breakpoints?.[1]).toEqual({ minWidth: 1280 })
  })
})

describe('sanitizeLayoutTree — keeps store wiring (#3650)', () => {
  it('keeps a string leaf `source` and a tree `sources` map, nested too', () => {
    const input = {
      renderer: 'panes',
      root: {
        type: 'split',
        direction: 'horizontal',
        children: [
          { type: 'leaf', blockId: 'a', source: 'bookings' },
          { type: 'nested', layout: { root: { type: 'leaf', blockId: 'b', source: 'bookings#mine' }, sources: { 'bookings#mine': { options: { mine: true } } } } },
        ],
      },
      sources: { bookings: { options: { range: 'week' } }, spare: {} },
    }
    expect(sanitizeLayoutTree(input)).toEqual({
      renderer: 'panes',
      root: {
        type: 'split',
        direction: 'horizontal',
        children: [
          { type: 'leaf', blockId: 'a', source: 'bookings' },
          { type: 'nested', layout: { renderer: 'panes', root: { type: 'leaf', blockId: 'b', source: 'bookings#mine' }, sources: { 'bookings#mine': { options: { mine: true } } } } },
        ],
      },
      sources: { bookings: { options: { range: 'week' } }, spare: {} },
    })
  })

  it('drops a non-string `source` and non-object `sources` entries', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      root: { type: 'split', direction: 'vertical', children: [{ type: 'leaf', blockId: 'a', source: 42 }, { type: 'leaf', blockId: 'b', source: '' }] },
      sources: { ok: { options: { x: 1 } }, bad: 'nope', list: [1], badOptions: { options: 'x' } },
    })
    expect(clean?.root).toEqual({ type: 'split', direction: 'vertical', children: [{ type: 'leaf', blockId: 'a' }, { type: 'leaf', blockId: 'b' }] })
    expect(clean?.sources).toEqual({ ok: { options: { x: 1 } }, badOptions: {} })
    expect(sanitizeLayoutTree({ root: { type: 'leaf', blockId: 'a' }, sources: ['x'] })).toEqual({ renderer: 'panes', root: { type: 'leaf', blockId: 'a' } })
  })
})

describe('sanitizeLayoutTree — where folded panes open (#5015)', () => {
  const root = { type: 'leaf', blockId: 'a' } as const

  it('(S1) keeps `foldedOpen: \'page\'`', () => {
    expect(sanitizeLayoutTree({ renderer: 'panes', root, foldedOpen: 'page' })).toEqual({ renderer: 'panes', root, foldedOpen: 'page' })
  })

  it('(S1) drops any other `foldedOpen` value', () => {
    for (const foldedOpen of ['x', 'layout', true, 1, null, { page: true }]) {
      const clean = sanitizeLayoutTree({ renderer: 'panes', root, foldedOpen })
      expect(clean).toEqual({ renderer: 'panes', root })
      expect(clean).not.toHaveProperty('foldedOpen')
    }
  })

  it('(S1) keeps it on a nested sub-layout too', () => {
    const clean = sanitizeLayoutTree({ root: { type: 'nested', layout: { root, foldedOpen: 'page' } } })
    expect(clean?.root.type === 'nested' ? clean.root.layout.foldedOpen : undefined).toBe('page')
  })
})

describe('sanitizeLayoutTree — exact breakpoint widths (#5576)', () => {
  const root = { type: 'leaf', blockId: 'a' } as const
  const breakpoints = [{ minWidth: 561, collapsed: ['a'] }]

  it('(T4) keeps `exactBreakpoints: true` when breakpoints survive', () => {
    expect(sanitizeLayoutTree({ renderer: 'panes', root, breakpoints, exactBreakpoints: true }))
      .toEqual({ renderer: 'panes', root, breakpoints, exactBreakpoints: true })
  })

  it('(T4) drops it without breakpoints (absent, empty, or all invalid)', () => {
    for (const bps of [undefined, [], [{ minWidth: -1 }]]) {
      const clean = sanitizeLayoutTree({ renderer: 'panes', root, breakpoints: bps, exactBreakpoints: true })
      expect(clean).not.toHaveProperty('exactBreakpoints')
    }
  })

  it('(T4) drops any value other than exactly `true`', () => {
    for (const exactBreakpoints of ['true', 1, false, null, {}]) {
      const clean = sanitizeLayoutTree({ renderer: 'panes', root, breakpoints, exactBreakpoints })
      expect(clean).toEqual({ renderer: 'panes', root, breakpoints })
    }
  })
})

describe('sanitizeLayoutTree — retired auto layout fields (#3919)', () => {
  it('drops auto and every size (leaf, split, nested, breakpoint root) but keeps defaultSize', () => {
    const clean = sanitizeLayoutTree({
      renderer: 'panes',
      auto: true,
      root: {
        type: 'split',
        direction: 'horizontal',
        children: [
          { type: 'leaf', blockId: 'a', size: 'fit' },
          { type: 'split', direction: 'vertical', size: 'fill', children: [{ type: 'leaf', blockId: 'b' }] },
          { type: 'nested', size: 'fixed', defaultSize: 40, layout: { renderer: 'panes', auto: true, root: { type: 'leaf', blockId: 'c', size: 'fit' } } },
        ],
      },
      breakpoints: [{ minWidth: 0, root: { type: 'split', direction: 'vertical', children: [{ type: 'leaf', blockId: 'a', size: 'fit' }] } }],
    })
    expect(clean).not.toBeNull()
    const json = JSON.stringify(clean)
    expect(json).not.toContain('"auto"')
    expect(json).not.toContain('"size"')
    const nested = clean!.root.type === 'split' ? clean!.root.children[2] : undefined
    expect(nested?.defaultSize).toBe(40)
  })

  it('an existing tree without the new fields comes out unchanged, with no auto/size keys', () => {
    const clean = sanitizeLayoutTree(validTree)
    expect(clean).toEqual(validTree)
    expect(Object.keys(clean!)).not.toContain('auto')
    expect(Object.keys(clean!.root)).not.toContain('size')
    const children = clean!.root.type === 'split' ? clean!.root.children : []
    expect(children).toHaveLength(2)
    for (const child of children) expect(Object.keys(child)).not.toContain('size')
  })
})
