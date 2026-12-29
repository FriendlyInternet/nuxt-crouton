/**
 * T5 (#5687) — a button in a column inside a fixed-height box, in real Chrome with no
 * script. A bounded vertical split (« Locations » over « Bookings chart ») in a 356×480
 * box, the chart a button: the button keeps its own height (about 32 px, not stretched),
 * with one gap above it, and the split's `--r-<band>` gives the button an `auto` track.
 * #5878: the list is the only pane left and is `hug` (no sizing ⇒ hug), so it is as tall as
 * its content (120 px, track `minmax(0, max-content)`), the button one gap under it — it
 * used to get the rest of the box (480 − 24 − button − 12 = 412 px).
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
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
})
afterEach(() => vi.unstubAllGlobals())

const TestBlock = defineComponent({ setup: (_p, { attrs }) => () => h('div', { ...attrs, 'data-test': 'block', 'style': 'height:120px' }) })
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

interface Box { y: number, h: number }

async function layout(html: string, width: number): Promise<{ list: Box, chartShown: boolean, item: Box, button: Box }> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const box = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { y: r.y, h: r.height }
      }
      const pane = (id: string) => document.querySelector(`[data-pane="${id}"]`)!.closest('[data-crouton-pane]')!
      const chart = pane('chart').getBoundingClientRect()
      const item = document.querySelector('[data-crouton-button]')!
      return { list: box(pane('list')), chartShown: chart.width > 0 && chart.height > 0, item: box(item), button: box(item.querySelector('button')!) }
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
  root: { type: 'split', direction: 'vertical', children: [leaf('list', 'locations'), leaf('chart', 'bookings-chart')] },
  breakpoints: [{ minWidth: 0, buttons: ['chart'] }, { minWidth: 480, buttons: [] }],
}

describe('T5 a button in a column in a fixed-height box (#5687)', () => {
  it('the button keeps its height, the other block gets the rest, its track is auto', async () => {
    const html = await render(TREE)
    // The split's band-0 row tracks: the lone hug list at its content (#5878, was
    // `minmax(0, 50fr)`), then `auto` for the button.
    const rows = /--r-0:([^;"]+)/.exec(html)?.[1]?.trim()
    expect(rows).toBe('minmax(0, max-content) auto')
    expect(/--r-480:([^;"]+)/.exec(html)?.[1]?.trim()).toBe('minmax(0, 50fr) minmax(0, 50fr)')

    const s = await layout(html, 356)
    expect(s.chartShown).toBe(false)
    expect(Math.abs(s.button.h - 32)).toBeLessThanOrEqual(1)
    expect(Math.abs(s.item.h - 32)).toBeLessThanOrEqual(1)
    // #5878: the list is its content's 120 px (was 480 − 24 − button − 12 = 412 px), the
    // button one 12 px gap under it (#5851) instead of at the bottom of the box.
    expect(Math.abs(s.list.h - 120)).toBeLessThanOrEqual(1)
    expect(s.item.y).toBeGreaterThanOrEqual(s.list.y + s.list.h)
    expect(Math.abs(s.item.y - (s.list.y + s.list.h) - 12)).toBeLessThanOrEqual(1)
  }, 30_000)
})
