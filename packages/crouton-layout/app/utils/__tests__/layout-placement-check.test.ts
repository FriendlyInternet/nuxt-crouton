/**
 * #3982 T4, #5821 T1–T4 — checkLayoutForPlacement: the gate before an agent's
 * layout lands in a live page. It follows what the page does: it refuses only
 * what can't be drawn (not a layout, an unknown block), warns for what the page
 * ignores, and notes the rows that go below each other at 1280 / 768 / 375.
 * Runs on the real crouton-bookings registry (Locations 220, Bookings chart 280,
 * Calendar 520).
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { checkLayoutForPlacement, newlyStacked } from '../layout-placement-check'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'

let registry: CroutonLayoutBlockRegistry
beforeAll(async () => {
  // app.config calls the Nuxt auto-import `defineAppConfig` (identity at runtime).
  ;(globalThis as Record<string, unknown>).defineAppConfig = (c: unknown) => c
  registry = (await import('../../../../crouton-bookings/app/app.config')).default.croutonLayoutBlocks as CroutonLayoutBlockRegistry
})

const LOC = 'bookings-locations'
const CHART = 'bookings-chart'
const CAL = 'bookings-calendar'
const LIST = 'bookings-list'

type Node = Record<string, unknown>
const leaf = (blockId: string, defaultSize?: number, id?: string): Node =>
  ({ type: 'leaf', blockId, ...(id ? { id } : {}), ...(defaultSize !== undefined ? { defaultSize } : {}) })
const row = (children: Node[], defaultSize?: number): Node =>
  ({ type: 'split', direction: 'horizontal', children, ...(defaultSize !== undefined ? { defaultSize } : {}) })
const col = (children: Node[], defaultSize?: number): Node =>
  ({ type: 'split', direction: 'vertical', children, ...(defaultSize !== undefined ? { defaultSize } : {}) })
const tree = (root: Node, extra: Record<string, unknown> = {}) => ({ renderer: 'panes', root, ...extra })

const note375LocChart = 'at 375px these go below each other: Locations / Bookings chart'
const chratWarning = 'buttons at 0px: "chrat" is not in this layout — the page ignores it'
const ignored720 = 'the arrangement from 720px is ignored: at a width only the sizes (defaultSize) can differ, the page keeps the main layout\'s blocks and order'

describe('checkLayoutForPlacement — errors (#3982, #5821 T2)', () => {
  it('rejects input that is not a layout (bad JSON string, wrong shape)', () => {
    expect(checkLayoutForPlacement('{not json', registry)).toEqual({ ok: false, errors: ['not a valid layout'], warnings: [], notes: [] })
    expect(checkLayoutForPlacement({ hello: 'world' }, registry)).toEqual({ ok: false, errors: ['not a valid layout'], warnings: [], notes: [] })
  })

  it('rejects a leaf whose block id is not registered, naming it — in the main root and in a breakpoint root', () => {
    const main = checkLayoutForPlacement(tree(row([leaf(CAL), leaf('nope')])), registry)
    expect(main.ok).toBe(false)
    expect(main.errors).toEqual(['unknown block "nope" (use list_layout_blocks)'])
    expect(main.notes).toBeDefined()
    const inBp = checkLayoutForPlacement(tree(row([leaf(LOC), leaf(CHART)]), {
      breakpoints: [{ minWidth: 720, root: row([leaf(LOC), leaf('ghost')]) }]
    }), registry)
    expect(inBp.ok).toBe(false)
    expect(inBp.errors).toEqual(['unknown block "ghost" (use list_layout_blocks)'])
    expect(inBp.notes).toBeDefined()
  })
})

describe('checkLayoutForPlacement — the page\'s rules, row by row (#5821 T1)', () => {
  const chartButtonBelow480 = tree(row([leaf(LOC), leaf(CHART, undefined, 'chart')]), {
    exactBreakpoints: true,
    breakpoints: [{ minWidth: 0, buttons: ['chart'] }, { minWidth: 480, buttons: [] }]
  })
  const rows: Array<[string, unknown, string[], string[]]> = [
    ['Locations 50, chart 50', tree(row([leaf(LOC, 50), leaf(CHART, 50)])), [], [note375LocChart]],
    ['Calendar 30, Locations 70', tree(row([leaf(CAL, 30), leaf(LOC, 70)])), [], ['at 375px these go below each other: Calendar / Locations']],
    ['three calendars in a row', tree(row([leaf(CAL), leaf(CAL), leaf(CAL)])), [], [1280, 768, 375].map(w => `at ${w}px these go below each other: Calendar / Calendar / Calendar`)],
    ['the chart a button below 480', chartButtonBelow480, [], []],
    ['buttons: ["chrat"] at 0', tree(row([leaf(LOC, 50), leaf(CHART, 50)]), { breakpoints: [{ minWidth: 0, buttons: ['chrat'] }] }), [chratWarning], [note375LocChart]],
    ['a column instead of a row from 720', tree(row([leaf(LOC, 50), leaf(CHART, 50)]), { breakpoints: [{ minWidth: 720, root: col([leaf(LOC), leaf(CHART)]) }] }), [ignored720], [note375LocChart]],
    ['the same row with other sizes from 720', tree(row([leaf(LOC, 50), leaf(CHART, 50)]), { breakpoints: [{ minWidth: 720, root: row([leaf(LOC, 30), leaf(CHART, 70)]) }] }), [], [note375LocChart]],
    ['one Calendar alone', tree(leaf(CAL)), [], []]
  ]
  for (const [label, layout, warnings, notes] of rows) {
    it(`${label} → ok, warnings ${JSON.stringify(warnings)}, notes ${JSON.stringify(notes)}`, () => {
      const res = checkLayoutForPlacement(layout, registry)
      expect(res.ok).toBe(true)
      expect(res.errors).toEqual([])
      expect(res.warnings).toEqual(warnings)
      expect(res.notes).toEqual(notes)
    })
  }

  it('the ignored arrangement names the width the page uses: 812 without exactBreakpoints → 720', () => {
    const res = checkLayoutForPlacement(tree(row([leaf(LOC, 50), leaf(CHART, 50)]), { breakpoints: [{ minWidth: 812, root: col([leaf(LOC), leaf(CHART)]) }] }), registry)
    expect(res.warnings).toEqual([ignored720])
  })

  it('no text says "viable", "refused" or "add phone behaviour"', () => {
    for (const [, layout] of rows) {
      const res = checkLayoutForPlacement(layout, registry)
      expect([...res.warnings, ...res.notes].join(' ')).not.toMatch(/viable|refused|add phone behaviour/)
    }
  })
})

describe('checkLayoutForPlacement — names in buttons / collapsed (#5821 T3)', () => {
  const nestedLayout = (bp: Record<string, unknown>) => tree(row([
    leaf(LOC, 50, 'where'),
    { type: 'nested', label: 'App', defaultSize: 50, layout: { renderer: 'panes', root: leaf(CHART, undefined, 'inner') } }
  ]), { breakpoints: [bp] })

  for (const list of ['buttons', 'collapsed'] as const) {
    it(`a ${list} entry that is a pane id, a block id or a nested leaf gives no warning; [] gives none`, () => {
      for (const ids of [['where'], [LOC], ['inner'], [CHART], []]) {
        const res = checkLayoutForPlacement(nestedLayout({ minWidth: 0, [list]: ids }), registry)
        expect(res.ok).toBe(true)
        expect(res.warnings, `${list}: ${JSON.stringify(ids)}`).toEqual([])
      }
    })
  }

  it('a collapsed name that is not in the layout is named with its list and width', () => {
    const res = checkLayoutForPlacement(nestedLayout({ minWidth: 480, collapsed: ['nope'] }), registry)
    expect(res.warnings).toEqual(['collapsed at 480px: "nope" is not in this layout — the page ignores it'])
  })
})

describe('checkLayoutForPlacement — nesting and folds (#5821 T4)', () => {
  it('a row in a column in a row stacking at both levels gives one note per width (the outermost row)', () => {
    const res = checkLayoutForPlacement(tree(row([leaf(CAL), leaf(CAL), col([leaf(CAL), row([leaf(CAL), leaf(CAL)])])])), registry)
    expect(res.ok).toBe(true)
    expect(res.notes).toEqual([1280, 768, 375].map(w => `at ${w}px these go below each other: Calendar / Calendar / Calendar + Calendar + Calendar`))
  })

  it('Calendar beside an inner row (Locations, chart) at 768: « Calendar / Locations + Bookings chart »', () => {
    const res = checkLayoutForPlacement(tree(row([leaf(CAL, 50), row([leaf(LOC), leaf(CHART)], 50)])), registry)
    expect(res.notes).toEqual([
      'at 768px these go below each other: Calendar / Locations + Bookings chart',
      'at 375px these go below each other: Calendar / Locations + Bookings chart'
    ])
  })

  it('Locations 30, chart 30, Calendar 40 with Calendar folded below 1100 → no note at 768', () => {
    const res = checkLayoutForPlacement(tree(row([leaf(LOC, 30), leaf(CHART, 30), leaf(CAL, 40)]), {
      exactBreakpoints: true,
      breakpoints: [{ minWidth: 0, collapsed: [CAL] }, { minWidth: 1100, collapsed: [] }]
    }), registry)
    expect(res.warnings).toEqual([])
    expect(res.notes).toEqual([note375LocChart])
  })

  it('a pane id that is only in a breakpoint\'s own root, named in buttons, is not in this layout', () => {
    const res = checkLayoutForPlacement(tree(row([leaf(LOC), leaf(CHART)]), {
      breakpoints: [{ minWidth: 480, root: row([leaf(LOC), leaf(CHART, undefined, 'c2')]), buttons: ['c2'] }]
    }), registry)
    expect(res.ok).toBe(true)
    // A new pane id makes it another shape too, so that root is ignored as well (the page drops it).
    expect(res.warnings).toEqual([
      'buttons at 480px: "c2" is not in this layout — the page ignores it',
      'the arrangement from 480px is ignored: at a width only the sizes (defaultSize) can differ, the page keeps the main layout\'s blocks and order'
    ])
  })
})

describe('newlyStacked — pairs the change pushed below each other (#6149 T1)', () => {
  // Locations 220, Bookings list 300, Chart 280, Calendar 520.
  const before = tree(row([leaf(LOC, 25), leaf(LIST, 75)]))
  const line768 = 'at 768px your change makes these go below each other, they sat side by side before: Locations / Bookings list'
  const rows: Array<[string, unknown, unknown, string[]]> = [
    ['a third block in the row', before, tree(row([leaf(LOC), leaf(LIST), leaf(CHART)])), [line768]],
    ['a third block in the row, Chart first', before, tree(row([leaf(CHART), leaf(LOC), leaf(LIST)])), [line768]],
    ['Chart below the row', before, tree(col([row([leaf(LOC), leaf(LIST)]), leaf(CHART)])), []],
    ['the row kept inside a row with Chart', before, tree(row([row([leaf(LOC), leaf(LIST)], 70), leaf(CHART, 30)])), []],
    ['List and Chart in a column beside Locations', before, tree(row([leaf(LOC, 25), col([leaf(LIST), leaf(CHART)], 75)])), []],
    ['Chart a button at 0 and at 768', before, tree(row([leaf(LOC), leaf(LIST), leaf(CHART)]), {
      breakpoints: [{ minWidth: 0, buttons: [CHART] }, { minWidth: 768, buttons: [CHART] }]
    }), [line768]],
    ['the three in a row beside Calendar', before, tree(row([row([leaf(LOC), leaf(LIST), leaf(CHART)]), leaf(CAL)])), [line768]],
    ['all in one column', before, tree(col([leaf(LOC), leaf(LIST), leaf(CHART)])), []],
    ['identical', before, before, []],
    ['a row that stacked before, other sizes', tree(row([leaf(LOC), leaf(LIST), leaf(CHART)])), tree(row([leaf(LOC, 20), leaf(LIST, 50), leaf(CHART, 30)])), []],
    ['Locations gone', before, tree(row([leaf(LIST), leaf(CHART)])), []],
    ['Locations twice after, no pane ids', before, tree(row([leaf(LOC), leaf(LIST), leaf(LOC)])), []],
    ['Locations twice before, no pane ids', tree(row([leaf(LOC, 20), leaf(LIST, 60), leaf(LOC, 20)])), tree(row([leaf(LOC), leaf(LIST), leaf(CHART), leaf(LOC)])), []]
  ]
  for (const [label, b, a, expected] of rows) {
    it(`${label} → ${JSON.stringify(expected)}`, () => {
      expect(newlyStacked(b, a, registry)).toEqual(expected)
    })
  }

  it('a block in the layout twice is never named', () => {
    for (const [, b, a] of rows.slice(-2)) {
      expect(newlyStacked(b, a, registry).join(' ')).not.toContain('Locations')
    }
  })

  it('matches by a unique pane id on the same block', () => {
    const b = tree(row([leaf(LOC, 25, 'where'), leaf(LIST, 75, 'what')]))
    const a = tree(row([leaf(LOC, undefined, 'where'), leaf(LIST, undefined, 'what'), leaf(CHART)]))
    expect(newlyStacked(b, a, registry)).toEqual([line768])
  })

  it('a side that is not a layout gives nothing (also a JSON string that parses)', () => {
    expect(newlyStacked('{not json', before, registry)).toEqual([])
    expect(newlyStacked(before, { hello: 'world' }, registry)).toEqual([])
    expect(newlyStacked(JSON.stringify(before), JSON.stringify(tree(row([leaf(LOC), leaf(LIST), leaf(CHART)]))), registry)).toEqual([line768])
  })

  it('the notes of the same layout stay as they were', () => {
    expect(checkLayoutForPlacement(tree(row([leaf(LOC), leaf(LIST), leaf(CHART)])), registry).notes).toEqual([
      'at 768px these go below each other: Locations / Bookings list / Bookings chart',
      'at 375px these go below each other: Locations / Bookings list / Bookings chart'
    ])
  })
})
