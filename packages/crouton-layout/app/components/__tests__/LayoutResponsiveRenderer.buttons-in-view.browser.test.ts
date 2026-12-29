/**
 * T9 (#5687) — in a fixed-height box, when the blocks are below each other, the button
 * always stays in view. Real Chrome, the server HTML of `CroutonLayoutResponsiveRenderer`
 * (`bounded: true`, as on pages), no script, a 356×480 box. « Locations » beside
 * « Bookings chart » (so stacked at 356), the chart a button:
 *  - with a list of 3 rows and of 30 rows the whole button is inside the box without any
 *    scrolling, not touching the left edge; the last row can be scrolled into view and is
 *    then not covered by the button. #5878: the long list fills the box and the button is at
 *    the bottom; the short one (`hug`) is its content's height, the button one gap under it;
 *  - the same with two blocks left over and one button, with two buttons that need two
 *    lines, and with the button first (then it is at the top);
 *  - at 1000 px the picture is the same as for the same layout without buttons.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: 'i-lucide-map-pin', component: 'TestBlock', minWidth: 220, minHeight: 100 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: 'i-lucide-chart', component: 'TestBlock', minWidth: 280, minHeight: 100 },
  'season-overview': { id: 'season-overview', name: 'Season overview of every booking', description: '', icon: 'i-lucide-calendar', component: 'TestBlock', minWidth: 200, minHeight: 100 },
  'monthly-revenue': { id: 'monthly-revenue', name: 'Monthly revenue per location', description: '', icon: 'i-lucide-euro', component: 'TestBlock', minWidth: 200, minHeight: 100 },
}

// Tailwind is not loaded here: only the utilities that decide geometry on this render.
const CSS = '*{box-sizing:border-box}body{margin:0;font:14px sans-serif}'
  // The layout gap (#5851): the variable at its default, and its two utilities.
  + ':root{--ui-layout-gap:12px}.p-\\(--ui-layout-gap\\){padding:var(--ui-layout-gap)}.gap-\\(--ui-layout-gap\\){gap:var(--ui-layout-gap)}'
  + '.relative{position:relative}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1 1 0%}.flex-wrap{flex-wrap:wrap}'
  + '.content-start{align-content:flex-start}.items-start{align-items:flex-start}.gap-1\\.5{gap:6px}.p-1\\.5{padding:6px}'
  + '.shrink-0{flex-shrink:0}.min-w-0{min-width:0}.min-h-0{min-height:0}.h-full{height:100%}.w-full{width:100%}'
  + '.overflow-auto{overflow:auto}.overflow-hidden{overflow:hidden}.overscroll-contain{overscroll-behavior:contain}'
  + '.croutonpane{container-type:inline-size}'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
}, 60_000)
afterAll(async () => { await browser?.close() })

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    // The leaf config carries `data-pane` / `data-rows` so the test block can draw rows.
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
})
afterEach(() => vi.unstubAllGlobals())

// A list block: `data-rows` rows of 40 px, each carrying its index.
const TestBlock = defineComponent({
  setup: (_p, { attrs }) => () => {
    const rows = Number(attrs['data-rows'] ?? 3)
    return h('div', { 'data-pane': attrs['data-pane'], 'data-test': 'block' },
      Array.from({ length: rows }, (_, i) => h('div', { 'data-row': String(i), 'style': 'height:40px;border-bottom:1px solid #ddd' }, `Row ${i + 1}`)))
  },
})
// A button that may take more than one line: its label wraps, its height is not fixed.
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup: p => () => h('button', { style: 'display:inline-flex;align-items:center;padding:6px 12px;line-height:20px;border:0;margin:0;text-align:left' }, [h('span', { 'data-label': '' }, p.label)]),
})

async function render(tree: LayoutTree): Promise<string> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, bounded: true }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', UButtonStub)
  a.component('TestBlock', TestBlock)
  return renderToString(a)
}

interface Rect { x: number, y: number, w: number, h: number }
interface Seen {
  box: Rect
  /** Each button by its label, before any scrolling. */
  buttons: Record<string, Rect>
  /** Each pane by its leaf id, before any scrolling. */
  panes: Record<string, Rect>
  /** Per pane: its last row after scrolling it into view, and the buttons then. */
  lastRows: Record<string, { row: Rect, buttons: Rect[] }>
}

/** Lay the HTML out in a `width`×480 box; measure, then scroll each pane's last row into view. */
async function layout(html: string, width: number): Promise<Seen> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="margin:20px;width:${width}px;height:480px;overflow:hidden;outline:1px solid red">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }
      const shownButtons = () => Array.from(document.querySelectorAll('[data-crouton-button] button')).filter(b => b.getBoundingClientRect().width > 0)
      const box = rect(document.getElementById('box')!)
      const buttons = Object.fromEntries(shownButtons().map(b => [b.textContent, rect(b)]))
      const blocks = Array.from(document.querySelectorAll('[data-test="block"]')).filter(b => b.getBoundingClientRect().width > 0)
      const panes = Object.fromEntries(blocks.map(b => [b.getAttribute('data-pane'), rect(b.closest('[data-crouton-pane]')!)]))
      const lastRows: Record<string, unknown> = {}
      for (const b of blocks) {
        const last = b.querySelector('[data-row]:last-child')!
        last.scrollIntoView({ block: 'end' })
        lastRows[b.getAttribute('data-pane')!] = { row: rect(last), buttons: shownButtons().map(rect) }
      }
      return { box, buttons, panes, lastRows } as never
    })
  }
  finally {
    await page.close()
  }
}

const leaf = (id: string, blockId: string, rows = 3): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize: 50, config: { 'data-pane': id, 'data-rows': rows } })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode, buttons: string[]): LayoutTree => ({
  renderer: 'panes',
  exactBreakpoints: true,
  root,
  breakpoints: [{ minWidth: 0, buttons }, { minWidth: 600, buttons: [] }],
})

// The layout gap (#5851): 12 px from the box's edge, ±1.
const SPACE = { min: 11, max: 13 }

/** The whole button inside the box, not touching the left edge. */
function expectInside(b: Rect, box: Rect, what: string) {
  expect(b.x - box.x, `${what}: left space`).toBeGreaterThanOrEqual(SPACE.min)
  expect(b.y, `${what}: top inside`).toBeGreaterThanOrEqual(box.y)
  expect(b.y + b.h, `${what}: bottom inside`).toBeLessThanOrEqual(box.y + box.h + 0.5)
  expect(b.x + b.w, `${what}: right inside`).toBeLessThanOrEqual(box.x + box.w + 0.5)
}
function expectAtBottom(b: Rect, box: Rect, what: string) {
  const gap = box.y + box.h - (b.y + b.h)
  expect(gap, `${what}: space below`).toBeGreaterThanOrEqual(SPACE.min)
  expect(gap, `${what}: space below`).toBeLessThanOrEqual(SPACE.max)
}
function expectAtTop(b: Rect, box: Rect, what: string) {
  const gap = b.y - box.y
  expect(gap, `${what}: space above`).toBeGreaterThanOrEqual(SPACE.min)
  expect(gap, `${what}: space above`).toBeLessThanOrEqual(SPACE.max)
}
/** After scrolling it into view, the pane's last row is inside the box and under no button. */
function expectLastRowReachable(s: Seen, pane: string) {
  const { row: r, buttons } = s.lastRows[pane]!
  expect(r.y, `${pane}: last row top`).toBeGreaterThanOrEqual(s.box.y - 0.5)
  expect(r.y + r.h, `${pane}: last row bottom`).toBeLessThanOrEqual(s.box.y + s.box.h + 0.5)
  for (const b of buttons) {
    const overlap = Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y)
    expect(overlap, `${pane}: last row covered by a button`).toBeLessThanOrEqual(0.5)
    // The scroll that brought the row in did not push a button out of the box.
    expect(b.y + b.h, `${pane}: button still inside`).toBeLessThanOrEqual(s.box.y + s.box.h + 0.5)
    expect(b.y, `${pane}: button still inside`).toBeGreaterThanOrEqual(s.box.y - 0.5)
  }
}

describe('T9 in a fixed-height box the button stays in view (#5687)', () => {
  for (const rows of [3, 30]) {
    it(`a list of ${rows} rows: the button ${rows === 3 ? 'right under the list' : 'at the bottom'}, the last row reachable`, async () => {
      const s = await layout(await render(tree(row(leaf('list', 'locations', rows), leaf('chart', 'bookings-chart')), ['chart'])), 356)
      const b = s.buttons['Bookings chart']!
      expect(b, 'the button is drawn').toBeTruthy()
      expectInside(b, s.box, 'button')
      const list = s.panes.list!
      // The list ends one gap above the button.
      expect(list.y + list.h).toBeLessThanOrEqual(b.y + 0.5)
      expect(b.y - (list.y + list.h)).toBeLessThanOrEqual(SPACE.max + 1)
      // #5878: a long list fills the box (button at the bottom); a short `hug` list is its
      // content's 3 × 40 px and leaves the rest of the box empty below the button (it used to
      // stretch to the button at the bottom).
      if (rows === 30) expectAtBottom(b, s.box, 'button')
      else expect(Math.abs(list.h - 120), 'short list: its content height').toBeLessThanOrEqual(1)
      expectLastRowReachable(s, 'list')
    }, 30_000)
  }

  it('two blocks left over and one button: the button at the bottom, both last rows reachable', async () => {
    const root = row(leaf('list', 'locations', 30), leaf('more', 'locations', 30), leaf('chart', 'bookings-chart'))
    const s = await layout(await render(tree(root, ['chart'])), 356)
    const b = s.buttons['Bookings chart']!
    expectInside(b, s.box, 'button')
    expectAtBottom(b, s.box, 'button')
    // One layout gap below the box's top (#5851).
    expect(Math.abs(s.panes.list!.y - s.box.y - 12), 'first block one gap below the top').toBeLessThanOrEqual(1)
    expect(s.panes.list!.h).toBeGreaterThan(50)
    expect(s.panes.more!.h).toBeGreaterThan(50)
    expectLastRowReachable(s, 'list')
    expectLastRowReachable(s, 'more')
  }, 30_000)

  it('two buttons that need two lines: both inside, the last at the bottom, the last row reachable', async () => {
    const root = row(leaf('list', 'locations', 30), leaf('season', 'season-overview'), leaf('revenue', 'monthly-revenue'))
    const s = await layout(await render(tree(root, ['season', 'revenue'])), 356)
    const a = s.buttons['Season overview of every booking']!
    const b = s.buttons['Monthly revenue per location']!
    expectInside(a, s.box, 'first button')
    expectInside(b, s.box, 'second button')
    // Two lines: the second below the first, not over it.
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.h - 0.5)
    expectAtBottom(b, s.box, 'second button')
    expectLastRowReachable(s, 'list')
  }, 30_000)

  it('the button first: it is at the top, the last row reachable', async () => {
    const s = await layout(await render(tree(row(leaf('chart', 'bookings-chart'), leaf('list', 'locations', 30)), ['chart'])), 356)
    const b = s.buttons['Bookings chart']!
    expectInside(b, s.box, 'button')
    expectAtTop(b, s.box, 'button')
    expect(s.panes.list!.y).toBeGreaterThanOrEqual(b.y + b.h - 0.5)
    expectLastRowReachable(s, 'list')
  }, 30_000)

  it('at 1000 px the picture is the same as for the layout without buttons', async () => {
    const root = row(leaf('list', 'locations', 30), leaf('chart', 'bookings-chart', 30))
    const withButtons = await layout(await render(tree(root, ['chart'])), 1000)
    const without = await layout(await render({ renderer: 'panes', exactBreakpoints: true, root }), 1000)
    expect(Object.keys(withButtons.buttons)).toEqual([])
    expect(withButtons.panes).toEqual(without.panes)
  }, 30_000)
})
