/**
 * T3 (#5687) — a block drawn as a button, checked in real Chrome before any script runs.
 *
 * The server HTML of `CroutonLayoutResponsiveRenderer` (`interactive=false`, bounded as on
 * pages) is loaded into real Chrome (`playwright-core`, `channel: 'chrome'`) with no
 * script, inside a `width`×480 box. « Locations » (220 px) + « Bookings chart » (280 px),
 * the chart a button below 480: at 356 the list plus the button on its own line, at 479 the
 * button, at 480 the two blocks stacked, at 1000 side by side. The button is as wide as its
 * text + padding. Rule: at every checked width exactly one of the chart pane and its button
 * is visible.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutLeaf, LayoutTree } from '@fyit/crouton-core/app/types/layout'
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
  + '.overflow-auto{overflow:auto}.overflow-hidden{overflow:hidden}.croutonpane{container-type:inline-size}'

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
    // The leaf config carries `data-pane` so a test can find each pane by its leaf id.
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
})
afterEach(() => vi.unstubAllGlobals())

const TestBlock = defineComponent({ setup: (_p, { attrs }) => () => h('div', { ...attrs, 'data-test': 'block', 'style': 'height:120px' }) })
// "width = text + padding" is measurable: the button is its label + 2 × 12 px.
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup: p => () => h('button', { style: 'display:inline-flex;align-items:center;padding:0 12px;height:32px;border:0;margin:0' }, [h('span', { 'data-label': '' }, p.label)]),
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

interface Box { x: number, y: number, w: number, h: number, shown: boolean }
interface Seen { panes: Record<string, Box>, buttons: Record<string, Box & { label: number }> }

/** Each pane (by its leaf id) and each button (by its label) laid out in a `width`×480 box. */
async function layout(html: string, width: number): Promise<Seen> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const box = (el: HTMLElement) => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height, shown: r.width > 0 && r.height > 0 }
      }
      // Each block's pane, by the block's `data-pane` (its leaf id).
      const panes = Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>('[data-pane]'))
        .map(b => [b.getAttribute('data-pane'), box(b.closest<HTMLElement>('[data-crouton-pane]')!)]))
      // Each button, by its label text.
      const buttons = Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>('[data-crouton-button] [data-label]'))
        .map(s => [s.textContent, { ...box(s.closest('button')!), label: s.getBoundingClientRect().width }]))
      return { panes, buttons } as never
    })
  }
  finally {
    await page.close()
  }
}

const leaf = (id: string, blockId: string): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize: 50, config: { 'data-pane': id } })
const TREE: LayoutTree = {
  renderer: 'panes',
  exactBreakpoints: true,
  root: { type: 'split', direction: 'horizontal', children: [leaf('list', 'locations'), leaf('chart', 'bookings-chart')] },
  breakpoints: [{ minWidth: 0, buttons: ['chart'] }, { minWidth: 480, buttons: [] }],
}

describe('T3 a block drawn as a button in real Chrome (#5687)', () => {
  it('356: the list plus the button on its own line, as wide as its text + padding', async () => {
    const html = await render(TREE)
    const s = await layout(html, 356)
    const list = s.panes.list!
    const btn = s.buttons['Bookings chart']!
    expect(list.shown).toBe(true)
    expect(s.panes.chart!.shown).toBe(false)
    expect(btn.shown).toBe(true)
    // The box minus its 12 px padding on both sides (#5851).
    expect(Math.abs(list.w - (356 - 24))).toBeLessThanOrEqual(1)
    // Its own line, below the list.
    expect(btn.y).toBeGreaterThanOrEqual(list.y + list.h - 1)
    expect(btn.w).toBeGreaterThan(0)
    expect(Math.abs(btn.w - (btn.label + 24))).toBeLessThanOrEqual(1)
    expect(Math.abs(btn.h - 32)).toBeLessThanOrEqual(1)
  }, 30_000)

  it('479: still the button; 480: the two blocks stacked; 1000: side by side', async () => {
    const html = await render(TREE)
    const at479 = await layout(html, 479)
    expect(at479.panes.chart!.shown).toBe(false)
    expect(at479.buttons['Bookings chart']!.shown).toBe(true)

    const at480 = await layout(html, 480)
    expect(at480.buttons['Bookings chart']!.shown).toBe(false)
    expect(at480.panes.chart!.shown).toBe(true)
    expect(at480.panes.chart!.y).toBeGreaterThan(at480.panes.list!.y + 50)

    const at1000 = await layout(html, 1000)
    expect(at1000.buttons['Bookings chart']!.shown).toBe(false)
    expect(Math.abs(at1000.panes.list!.y - at1000.panes.chart!.y)).toBeLessThanOrEqual(1)
    expect(at1000.panes.chart!.x).toBeGreaterThan(at1000.panes.list!.x + 100)
  }, 30_000)

  it('rule: at 356, 479, 480, 481 and 1000 exactly one of the chart pane and its button is visible', async () => {
    const html = await render(TREE)
    for (const w of [356, 479, 480, 481, 1000]) {
      const s = await layout(html, w)
      const pane = s.panes.chart!.shown
      const button = s.buttons['Bookings chart']!.shown
      expect(pane !== button, `@${w}: pane ${pane}, button ${button}`).toBe(true)
      expect(s.panes.list!.shown, `list @${w}`).toBe(true)
    }
  }, 60_000)
})
