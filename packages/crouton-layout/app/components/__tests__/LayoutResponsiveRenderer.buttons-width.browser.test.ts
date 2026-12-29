/**
 * T7 (#5689) — with a given `width` (the editors: « Aperçu », the full-screen editor), a block
 * that is a button at that width is drawn as a button, in the same place and at the same size
 * as on the published page. Real Chrome, the server HTML, no script, a `width`×480 box.
 *
 *  - the same tree at 356 and 1000: the given-width picture matches the published one within 1 px;
 *  - at 356, 479, 480 and 1000, in « Aperçu » (view) and in the full-screen editor
 *    (interactive), each leaf is drawn exactly once — as a block or as a button, never both,
 *    never neither;
 *  - at 356×480 with a list of 3 and of 30 rows the button is fully visible, the list's last
 *    row reachable (as `buttons-in-view`, published). #5878: the short list (3 rows, `hug`) is
 *    as tall as its content with the button one gap under it; the long one (30 rows) fills
 *    the box and the button is at the bottom.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref, type PropType } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: 'i-lucide-map-pin', component: 'TestBlock', minWidth: 220, minHeight: 100 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: 'i-lucide-chart', component: 'TestBlock', minWidth: 280, minHeight: 100 },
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
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup: p => () => h('button', { style: 'display:inline-flex;align-items:center;padding:6px 12px;line-height:20px;border:0;margin:0;text-align:left' }, [h('span', { 'data-label': '' }, p.label)]),
})
// The editor's splitter (no buttons at that width): one pane per item, side by side, so a
// block drawn through it is visible and counted.
const USplitterStub = defineComponent({
  props: { items: { type: Array as PropType<unknown[]>, default: () => [] } },
  setup: (p, { slots }) => () => h('div', { 'data-splitter': '', 'style': 'display:flex;height:100%;width:100%' },
    p.items.map((_, index) => h('div', { style: 'flex:1 1 0;min-width:0;height:100%' },
      slots.pane?.({ index, collapsed: false, collapse: () => {}, expand: () => {}, resize: () => {} })))),
})

async function render(tree: LayoutTree, props: Record<string, unknown>): Promise<string> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, bounded: true, ...props }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', USplitterStub)
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', UButtonStub)
  a.component('TestBlock', TestBlock)
  return renderToString(a)
}

interface Rect { x: number, y: number, w: number, h: number }
interface Seen {
  box: Rect
  /** Every visible button, by its label (a list: a block drawn twice shows twice). */
  buttons: [string, Rect][]
  /** Every visible block, by its leaf id. */
  panes: [string, Rect][]
  /** Per pane: its last row after scrolling it into view, and the buttons then. */
  lastRows: Record<string, { row: Rect, buttons: Rect[] }>
}

/** Lay the HTML out in a `width`×480 box; measure, then scroll each pane's last row into view. */
async function layout(html: string, width: number): Promise<Seen> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="margin:20px;width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }
      const shown = (el: Element) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
      const shownButtons = () => Array.from(document.querySelectorAll('[data-crouton-button] button')).filter(shown)
      const box = rect(document.getElementById('box')!)
      const buttons = shownButtons().map(b => [b.textContent, rect(b)])
      const blocks = Array.from(document.querySelectorAll('[data-test="block"]')).filter(shown)
      const panes = blocks.map(b => [b.getAttribute('data-pane'), rect(b.closest('[data-crouton-pane]') ?? b)])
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
/** The chart a button below `edge`, nothing above. */
const tree = (root: LayoutNode, buttons: string[], edge = 600): LayoutTree => ({
  renderer: 'panes',
  exactBreakpoints: true,
  root,
  breakpoints: [{ minWidth: 0, buttons }, { minWidth: edge, buttons: [] }],
})

function expectSamePicture(a: Seen, b: Seen) {
  const rel = (s: Seen, r: Rect) => ({ x: r.x - s.box.x, y: r.y - s.box.y, w: r.w, h: r.h })
  const norm = (s: Seen, list: [string, Rect][]) => list.map(([k, r]) => [k, rel(s, r)] as const).sort((p, q) => p[0].localeCompare(q[0]))
  for (const key of ['panes', 'buttons'] as const) {
    const x = norm(a, a[key])
    const y = norm(b, b[key])
    expect(x.map(e => e[0]), `${key}: the same set`).toEqual(y.map(e => e[0]))
    x.forEach(([k, r], i) => {
      const o = y[i]![1]
      for (const f of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(r[f] - o[f]), `${key} ${k}.${f}: ${r[f]} vs ${o[f]}`).toBeLessThanOrEqual(1)
    })
  }
}

// « Aperçu » passes `interactive=false` + `bounded`; the full-screen editor is interactive + inert.
const VIEW = { interactive: false, bounded: true }
const EDITOR = { interactive: true, bounded: false, inertBlocks: true }

describe('T7 a block set as a button, drawn at a given width (#5689)', () => {
  // At 356 the chart is a button on both; at 1000 it is a block on both.
  it.each([
    { w: 356, buttons: ['Bookings chart'] },
    { w: 1000, buttons: [] },
  ])('at $w: the given-width picture matches the published one within 1 px', async ({ w, buttons }) => {
    const t = tree(row(leaf('list', 'locations', 3), leaf('chart', 'bookings-chart')), ['chart'])
    const published = await layout(await render(t, {}), w)
    const given = await layout(await render(t, { width: w }), w)
    expect(given.buttons.map(b => b[0])).toEqual(buttons)
    expectSamePicture(given, published)
  }, 30_000)
})

describe('T7 rule: at a given width each leaf is drawn exactly once (#5689)', () => {
  it.each([
    { name: '« Aperçu » (view)', props: VIEW, w: 356, chartButtons: 1 },
    { name: '« Aperçu » (view)', props: VIEW, w: 479, chartButtons: 1 },
    { name: '« Aperçu » (view)', props: VIEW, w: 480, chartButtons: 0 },
    { name: '« Aperçu » (view)', props: VIEW, w: 1000, chartButtons: 0 },
    { name: 'the full-screen editor (interactive)', props: EDITOR, w: 356, chartButtons: 1 },
    { name: 'the full-screen editor (interactive)', props: EDITOR, w: 479, chartButtons: 1 },
    { name: 'the full-screen editor (interactive)', props: EDITOR, w: 480, chartButtons: 0 },
    { name: 'the full-screen editor (interactive)', props: EDITOR, w: 1000, chartButtons: 0 },
  ])('$name at $w: as a block or as a button, never both, never neither', async ({ props, w, chartButtons }) => {
    const t = tree(row(leaf('list', 'locations', 3), leaf('chart', 'bookings-chart')), ['chart'], 480)
    const s = await layout(await render(t, { ...props, width: w }), w)
    const panes = s.panes.map(p => p[0])
    const buttons = s.buttons.map(b => b[0])
    // The list is always a block.
    expect(panes.filter(p => p === 'list'), 'list as a block').toHaveLength(1)
    expect(buttons.filter(b => b === 'Locations'), 'list as a button').toHaveLength(0)
    const chartPanes = panes.filter(p => p === 'chart').length
    const shown = buttons.filter(b => b === 'Bookings chart').length
    expect(chartPanes + shown, 'the chart drawn exactly once').toBe(1)
    expect(shown, 'the chart is a button below 480 only').toBe(chartButtons)
  }, 30_000)
})

describe('T7 in a fixed-height box at a given width the button stays in view (#5689)', () => {
  it.each([3, 30])('356×480, a list of %i rows: the button right under the list or at the bottom of the box, fully visible', async (rows) => {
    const t = tree(row(leaf('list', 'locations', rows), leaf('chart', 'bookings-chart')), ['chart'])
    const s = await layout(await render(t, { width: 356 }), 356)
    const b = s.buttons.find(e => e[0] === 'Bookings chart')?.[1]
    expect(b, 'the button is drawn').toBeTruthy()
    // The layout gap (#5851): 12 px from the box's edge, ±1.
    expect(b!.x - s.box.x, 'left space').toBeGreaterThanOrEqual(11)
    expect(b!.y).toBeGreaterThanOrEqual(s.box.y)
    expect(b!.x + b!.w).toBeLessThanOrEqual(s.box.x + s.box.w + 0.5)
    const gap = s.box.y + s.box.h - (b!.y + b!.h)
    expect(gap, 'space below').toBeGreaterThanOrEqual(11)
    const list = s.panes.find(p => p[0] === 'list')![1]
    expect(list.y + list.h).toBeLessThanOrEqual(b!.y + 0.5)
    // One gap between the list and the button (#5851).
    expect(Math.abs(b!.y - (list.y + list.h) - 12), 'button one gap under the list').toBeLessThanOrEqual(1)
    if (rows === 30) expect(gap, 'long list: button at the bottom').toBeLessThanOrEqual(13)
    // #5878: a short `hug` list is its content's 3 × 40 px (it used to reach the button).
    else expect(Math.abs(list.h - 120), 'short list: its content height').toBeLessThanOrEqual(1)
    const { row: r, buttons } = s.lastRows.list!
    expect(r.y + r.h, 'last row reachable').toBeLessThanOrEqual(s.box.y + s.box.h + 0.5)
    for (const o of buttons) expect(Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y), 'last row not covered').toBeLessThanOrEqual(0.5)
  }, 30_000)
})
