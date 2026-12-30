/**
 * T8 (#5821) — the placement check's `notes` say what the published page does: for each
 * layout and width, a row's children sit below each other on the page (top of the second
 * drawn child ≥ bottom of the first) exactly when `checkLayoutForPlacement(...).notes`
 * has a note for that width. Real Chrome, server HTML of `CroutonLayoutResponsiveRenderer`
 * (bounded, no script) — the render harness of `buttons-shapes.browser.test.ts`.
 * Smallest widths as crouton-bookings: Locations 220, Bookings chart 280, Calendar 520.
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
import { checkLayoutForPlacement } from '../../utils/layout-placement-check'

const registry: CroutonLayoutBlockRegistry = {
  'bookings-locations': { id: 'bookings-locations', name: 'Locations', description: '', icon: '', component: 'TestBlock', minWidth: 220, minHeight: 100 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: '', component: 'TestBlock', minWidth: 280, minHeight: 100 },
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'TestBlock', minWidth: 520, minHeight: 100 },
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

interface Box { x: number, y: number, w: number, h: number }

/** Visible blocks by pane id, in a box `width` wide. */
async function blockBoxes(html: string, width: number): Promise<Record<string, Box>> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    const seen = await page.evaluate(() => Array.from(document.querySelectorAll('[data-pane]')).map((b) => {
      const r = (b.closest('[data-crouton-pane]') ?? b).getBoundingClientRect()
      return { id: b.getAttribute('data-pane') ?? '', box: { x: r.x, y: r.y, w: r.width, h: r.height } }
    }))
    return Object.fromEntries(seen.filter(s => s.box.w > 0 && s.box.h > 0).map(s => [s.id, s.box]))
  }
  finally {
    await page.close()
  }
}

const leaf = (id: string, blockId: string, defaultSize?: number): LayoutLeaf =>
  ({ type: 'leaf', id, blockId, ...(defaultSize !== undefined ? { defaultSize } : {}), config: { 'data-pane': id } })
const row = (children: LayoutNode[], defaultSize?: number): LayoutNode =>
  ({ type: 'split', direction: 'horizontal', children, ...(defaultSize !== undefined ? { defaultSize } : {}) })

/** [label, tree, first child's pane id, second child's pane id] — the row whose stacking we read. */
const cases: Array<[string, LayoutTree, string, string]> = [
  ['Locations 50, chart 50', { renderer: 'panes', root: row([leaf('loc', 'bookings-locations', 50), leaf('chart', 'bookings-chart', 50)]) }, 'loc', 'chart'],
  ['Locations 90, chart 10', { renderer: 'panes', root: row([leaf('loc', 'bookings-locations', 90), leaf('chart', 'bookings-chart', 10)]) }, 'loc', 'chart'],
  ['Calendar 30, Locations 70', { renderer: 'panes', root: row([leaf('cal', 'bookings-calendar', 30), leaf('loc', 'bookings-locations', 70)]) }, 'cal', 'loc'],
  ['Calendar beside an inner row', { renderer: 'panes', root: row([leaf('cal', 'bookings-calendar', 50), row([leaf('loc', 'bookings-locations'), leaf('chart', 'bookings-chart')], 50)]) }, 'cal', 'loc'],
  // (#6004: the published page reads a fold as a button, so this case is written with `buttons`.)
  ['Calendar a button below 1100', {
    renderer: 'panes',
    exactBreakpoints: true,
    root: row([leaf('loc', 'bookings-locations', 30), leaf('chart', 'bookings-chart', 30), leaf('cal', 'bookings-calendar', 40)]),
    breakpoints: [{ minWidth: 0, buttons: ['bookings-calendar'] }, { minWidth: 1100, buttons: [] }],
  }, 'loc', 'chart'],
]

describe('T8 the page and the notes agree (#5821)', () => {
  for (const [label, tree, first, second] of cases) {
    for (const width of [1280, 768, 375]) {
      it(`${label} at ${width}px`, async () => {
        const check = checkLayoutForPlacement(tree, registry)
        expect(check.ok).toBe(true)
        const noted = check.notes.some(n => n.startsWith(`at ${width}px `))
        const boxes = await blockBoxes(await render(tree), width)
        const a = boxes[first]
        const b = boxes[second]
        expect(a, `${first} drawn`).toBeTruthy()
        expect(b, `${second} drawn`).toBeTruthy()
        const stacked = b!.y >= a!.y + a!.h - 1
        expect(stacked, `page stacked=${stacked}, notes=${JSON.stringify(check.notes)}`).toBe(noted)
      }, 30_000)
    }
  }
})
