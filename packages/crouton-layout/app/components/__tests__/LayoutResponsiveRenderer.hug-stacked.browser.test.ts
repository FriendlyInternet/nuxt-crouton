/**
 * #5878 T1, T3–T7 — in a fixed-height box, a `hug` block is as high as its content (or as
 * the room left), a `fill` block takes what is left. Real Chrome, the published page's server
 * HTML (`CroutonLayoutResponsiveRenderer`, `bounded`, no script), a 358×480 box.
 *
 *  - T1: the ticket's table, row by row: a hug block equals its content (rows × 40 px) when it
 *    fits, the next block or button one gap (12 px) under it;
 *  - T3: with a button, every button inside the box, the long block scrolls (its last row
 *    reachable), a short block next to a long one is not cut off; three fill blocks and two
 *    buttons in a 240 px box: nothing ends outside it;
 *  - T4: a fill block next to a hug one keeps at least 100/(n+1) % of the box;
 *  - T5: a 70/30 column, with and without a button: its saved shares, as before;
 *  - T6: two bands with different buttons, one server HTML: right in both;
 *  - T7: side by side at 900 px, and the unbounded render: unchanged.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { chromium, type Browser } from 'playwright-core'
import { GAP, TABLE, col, leaf, measure, render, row, stubComposables, tree, type Seen, type Span } from './hug-stacked-ssr'

let browser: Browser
beforeAll(async () => { browser = await chromium.launch({ channel: 'chrome' }) }, 60_000)
afterAll(async () => { await browser?.close() })
beforeEach(() => stubComposables())
afterEach(() => vi.unstubAllGlobals())

const W = 358
const H = 480
/** The box's inner bottom: 480 − the 12 px padding. */
const END = H - GAP

function expectSpan(s: Span | undefined, top: number, bottom: number, what: string) {
  expect(s, `${what} drawn`).toBeTruthy()
  expect(Math.abs(s!.top - top), `${what} top: ${s!.top} (want ${top})`).toBeLessThanOrEqual(1)
  expect(Math.abs(s!.bottom - bottom), `${what} bottom: ${s!.bottom} (want ${bottom})`).toBeLessThanOrEqual(1)
}
/** After scrolling it into view, the pane's last row is inside the box and under no button. */
function expectLastRowReachable(s: Seen, pane: string, height = H) {
  const { row: r, buttons } = s.lastRows[pane]!
  expect(r.top, `${pane}: last row top`).toBeGreaterThanOrEqual(-0.5)
  expect(r.bottom, `${pane}: last row bottom`).toBeLessThanOrEqual(height + 0.5)
  for (const b of buttons) {
    expect(Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top), `${pane}: last row covered by a button`).toBeLessThanOrEqual(0.5)
    expect(b.bottom, `${pane}: button still inside`).toBeLessThanOrEqual(height + 0.5)
  }
}

/**
 * The expected spans per table row (#5878): hug = rows × 40 px from its top, the next item
 * one gap under it; a button is 32 px; a fill block takes what is left (at least
 * 100/(n+1) % of the 456 px grid next to a hug one); without a button a long hug block is the
 * box's height and what follows scrolls into view.
 */
const EXPECTED: Record<string, Record<string, [number, number]>> = {
  'Locations (4) + chart as a button': { 'loc': [12, 172], '[Bookings chart]': [184, 216] },
  'Locations (40) + chart as a button': { 'loc': [12, 424], '[Bookings chart]': [436, 468] },
  // A short block next to a long one is not cut off: the map keeps its 160 px.
  'Locations (40), map, chart as a button': { 'loc': [12, 252], 'map': [264, 424], '[Bookings chart]': [436, 468] },
  'Locations (4), list, chart as a button': { 'loc': [12, 172], 'list': [184, 424], '[Bookings chart]': [436, 468] },
  // T4: the list keeps 100/(2+1) % of the 456 px grid = 152 px next to the long hug block.
  'Locations (40), list, chart as a button': { 'loc': [12, 260], 'list': [272, 424], '[Bookings chart]': [436, 468] },
  // No hug pane: the fill panes share the box as before.
  'three lists, chart as a button': { 'list': [12, 141], 'list2': [153, 283], 'list3': [295, 424], '[Bookings chart]': [436, 468] },
  'Locations (4) + chart': { loc: [12, 172], chart: [184, 344] },
  'Locations (40) + chart': { loc: [12, 468], chart: [480, 640] },
  'Locations (4) + list': { loc: [12, 172], list: [184, 468] },
  'Locations (40) + list': { loc: [12, 468], list: [480, 720] },
  // T5: the saved shares 70 / 30 of 456 − 12 px (as before).
  'a column 70 / 30, Locations + map': { loc: [12, 323], map: [335, 468] },
}

/** Every pane and button of `s` against `want` (keys: pane id, or `[label]` for a button). */
function expectPicture(s: Seen, want: Record<string, [number, number]>) {
  const got = [...Object.keys(s.panes), ...Object.keys(s.buttons).map(k => `[${k}]`)].sort()
  expect(got, 'the same panes and buttons').toEqual(Object.keys(want).sort())
  for (const [k, [top, bottom]] of Object.entries(want)) {
    const span = k.startsWith('[') ? s.buttons[k.slice(1, -1)] : s.panes[k]
    expectSpan(span, top, bottom, k)
  }
}

describe('T1 the published page: a hug block is as high as its content (#5878)', () => {
  for (const c of TABLE) {
    it(c.name, async () => {
      const s = await measure(browser, await render(c.tree), W)
      expectPicture(s, EXPECTED[c.name]!)
    }, 30_000)
  }
})

describe('T3 with a button: every button in the box, long blocks scroll (#5878)', () => {
  it('Locations (40) + a button: the button inside, the last location reachable', async () => {
    const s = await measure(browser, await render(TABLE[1]!.tree), W)
    const b = s.buttons['Bookings chart']!
    expect(b.top).toBeGreaterThanOrEqual(0)
    expect(b.bottom).toBeLessThanOrEqual(END + 0.5)
    expectLastRowReachable(s, 'loc')
  }, 30_000)

  it('Locations (40), map, a button: the map is not cut off, both last rows reachable', async () => {
    const s = await measure(browser, await render(TABLE[2]!.tree), W)
    expect(Math.abs(s.panes.map!.bottom - s.panes.map!.top - 160), 'the map keeps its content').toBeLessThanOrEqual(1)
    expectLastRowReachable(s, 'loc')
    expectLastRowReachable(s, 'map')
  }, 30_000)

  it('three fill blocks and two buttons in a 240 px box: nothing ends outside it', async () => {
    const t = tree(row(leaf('list', 'list', 10), leaf('list2', 'list2', 10), leaf('list3', 'list3', 10), leaf('chart', 'chart'), leaf('map', 'map')), ['chart', 'map'])
    const s = await measure(browser, await render(t), W, 240)
    expect(Object.keys(s.buttons).sort()).toEqual(['Bookings chart', 'Map'])
    for (const [k, p] of [...Object.entries(s.panes), ...Object.entries(s.buttons)]) {
      expect(p.top, `${k} top`).toBeGreaterThanOrEqual(-0.5)
      expect(p.bottom, `${k} bottom`).toBeLessThanOrEqual(240 + 0.5)
    }
  }, 30_000)
})

describe('T4 a fill block keeps its share next to a hug block (#5878)', () => {
  it('Locations (40) + list + a button: the list is at least 100/(2+1) % of the 456 px grid', async () => {
    const s = await measure(browser, await render(TABLE[4]!.tree), W)
    const list = s.panes.list!
    expect(list.bottom - list.top).toBeGreaterThanOrEqual((H - 2 * GAP) / 3 - 1)
  }, 30_000)
})

describe('T5 a column with saved shares keeps them (#5878)', () => {
  it('70 / 30 with a button below: the two panes share the rest 70 / 30, the button at the bottom', async () => {
    const t = tree(col(leaf('loc', 'locations', 40, 70), leaf('map', 'map', 4, 30), leaf('chart', 'chart')), ['chart'])
    const s = await measure(browser, await render(t), W)
    const loc = s.panes.loc!
    const map = s.panes.map!
    const b = s.buttons['Bookings chart']!
    expectSpan(b, END - 32, END, 'button')
    // 456 − 32 (button) − 2 gaps = 400, shared 70 / 30.
    expect(Math.abs((loc.bottom - loc.top) - 280), `loc ${loc.bottom - loc.top}`).toBeLessThanOrEqual(1)
    expect(Math.abs((map.bottom - map.top) - 120), `map ${map.bottom - map.top}`).toBeLessThanOrEqual(1)
  }, 30_000)
})

describe('T6 two bands with different buttons, one server HTML (#5878)', () => {
  // Band 0: the chart is a button; band 400: no button, still stacked (the row's floor is 720).
  const t = tree(row(leaf('loc', 'locations', 4), leaf('list', 'list', 3), leaf('chart', 'chart')), ['chart'], 400)
  it('at 358 (a button): the grid rows; at 450 (no button): the nowrap column', async () => {
    const html = await render(t)
    const narrow = await measure(browser, html, W)
    expectPicture(narrow, { 'loc': [12, 172], 'list': [184, 424], '[Bookings chart]': [436, 468] })
    const wider = await measure(browser, html, 450)
    // The list grows from its 240 px floor, the chart (hug) keeps its 160 px; together they
    // are taller than the box, so the column scrolls.
    expectPicture(wider, { loc: [12, 172], list: [184, 424], chart: [436, 596] })
  }, 30_000)
})

describe('T7 side by side and the unbounded render are unchanged (#5878)', () => {
  it('side by side at 900: both panes fill the box height, with or without a button band', async () => {
    const root = row(leaf('loc', 'locations', 4), leaf('chart', 'chart'))
    const plain = await measure(browser, await render(tree(root)), 900)
    expect(plain.panes.loc!.top).toBeCloseTo(12, 0)
    expect(Math.abs(plain.panes.loc!.bottom - END)).toBeLessThanOrEqual(1)
    expect(Math.abs(plain.panes.chart!.top - plain.panes.loc!.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(plain.panes.chart!.bottom - END)).toBeLessThanOrEqual(1)
    const withButtons = await measure(browser, await render(tree(root, ['chart'])), 900)
    expect(withButtons.panes).toEqual(plain.panes)
  }, 30_000)

  it('the unbounded render (« S\'adapter au contenu ») gets no stacked rule', async () => {
    const html = await render(TABLE[6]!.tree, { interactive: false, bounded: false })
    expect(html).not.toMatch(/\.t-cl[^{]*-r\{/)
    expect(html).not.toContain('-h{flex:0 0 auto')
    const s = await measure(browser, html, W)
    // Page flow: the blocks at their content, one gap apart.
    expectPicture(s, { loc: [12, 172], chart: [184, 344] })
  }, 30_000)
})
