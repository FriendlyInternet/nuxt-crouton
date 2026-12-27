/**
 * T4 (#5687) — where buttons sit, for the layout shapes that matter, in real Chrome with
 * no script (server HTML only, bounded as on pages):
 *  - two consecutive buttons share one line;
 *  - a sub-split whose blocks are all buttons hides, and its buttons sit in the parent, in order;
 *  - a one-block layout draws one row of buttons;
 *  - a button between two blocks sits just before its block's place;
 *  - a `minWidth: 40` block beside a button at 300 px shares the line.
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
  'stats': { id: 'stats', name: 'Stats', description: '', icon: 'i-lucide-bar-chart-3', component: 'TestBlock', minWidth: 200, minHeight: 100 },
  'tiny': { id: 'tiny', name: 'Tiny', description: '', icon: '', component: 'TestBlock', minWidth: 40, minHeight: 100 },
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
interface Seen {
  /** Visible blocks by leaf id. */
  blocks: Record<string, Box>
  /** Visible buttons by label, in DOM order. */
  buttons: { label: string, box: Box }[]
  /** Visible root button rows. */
  rows: number
}

async function layout(html: string, width: number): Promise<Seen> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const box = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }
      const visible = (el: Element) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0
      }
      const blocks: Record<string, unknown> = {}
      for (const b of Array.from(document.querySelectorAll('[data-pane]'))) {
        if (visible(b)) blocks[b.getAttribute('data-pane')!] = box(b.closest('[data-crouton-pane]') ?? b)
      }
      const buttons = Array.from(document.querySelectorAll('[data-crouton-button] button'))
        .filter(visible)
        .map(b => ({ label: b.textContent ?? '', box: box(b) }))
      const rows = Array.from(document.querySelectorAll('[data-crouton-button-row]')).filter(visible).length
      return { blocks, buttons, rows } as never
    })
  }
  finally {
    await page.close()
  }
}

const leaf = (id: string, blockId: string, defaultSize = 50): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize, config: { 'data-pane': id } })
const row = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode, buttons: string[]): LayoutTree => ({ renderer: 'panes', root, breakpoints: [{ minWidth: 0, buttons }] })

describe('T4 button shapes in real Chrome (#5687)', () => {
  it('two consecutive buttons share one line', async () => {
    const html = await render(tree(row([leaf('list', 'locations'), leaf('chart', 'bookings-chart'), leaf('stats', 'stats')]), ['chart', 'stats']))
    const s = await layout(html, 356)
    expect(Object.keys(s.blocks)).toEqual(['list'])
    expect(s.buttons.map(b => b.label)).toEqual(['Bookings chart', 'Stats'])
    const [a, b] = s.buttons.map(x => x.box)
    expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1)
    expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.w - 1)
  }, 30_000)

  it('a sub-split of two buttons hides, and its two buttons sit in the parent in order', async () => {
    const sub: LayoutNode = { type: 'split', direction: 'vertical', children: [leaf('chart', 'bookings-chart'), leaf('stats', 'stats')] }
    const html = await render(tree(row([leaf('list', 'locations'), sub]), ['chart', 'stats']))
    const s = await layout(html, 800)
    expect(Object.keys(s.blocks)).toEqual(['list'])
    // Each block once: exactly two visible buttons, chart first.
    expect(s.buttons.map(b => b.label)).toEqual(['Bookings chart', 'Stats'])
    const [a, b] = s.buttons.map(x => x.box)
    expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1)
    expect(b!.x).toBeGreaterThan(a!.x)
    // In the parent row, after the list.
    expect(a!.x).toBeGreaterThanOrEqual(s.blocks.list!.x + s.blocks.list!.w - 1)
    expect(s.rows).toBe(0)
  }, 30_000)

  it('a one-block layout draws one button row', async () => {
    const html = await render(tree(leaf('chart', 'bookings-chart'), ['chart']))
    const s = await layout(html, 356)
    expect(s.blocks).toEqual({})
    expect(s.rows).toBe(1)
    expect(s.buttons.map(b => b.label)).toEqual(['Bookings chart'])
  }, 30_000)

  it('a button between two blocks sits just before its block\'s place', async () => {
    const html = await render(tree(row([leaf('a', 'locations', 33), leaf('chart', 'bookings-chart', 34), leaf('c', 'locations', 33)]), ['chart']))
    const s = await layout(html, 1000)
    expect(Object.keys(s.blocks).sort()).toEqual(['a', 'c'])
    const btn = s.buttons[0]!.box
    const { a, c } = s.blocks
    expect(s.buttons).toHaveLength(1)
    expect(Math.abs(a!.y - c!.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(btn.y - a!.y)).toBeLessThanOrEqual(1)
    expect(btn.x).toBeGreaterThanOrEqual(a!.x + a!.w - 1)
    expect(btn.x + btn.w).toBeLessThanOrEqual(c!.x + 1)
  }, 30_000)

  it('a minWidth: 40 block beside a button at 300 px shares the line', async () => {
    const html = await render(tree(row([leaf('tiny', 'tiny'), leaf('loc', 'locations')]), ['loc']))
    const s = await layout(html, 300)
    const tiny = s.blocks.tiny!
    const btn = s.buttons[0]!.box
    expect(s.buttons.map(b => b.label)).toEqual(['Locations'])
    expect(Math.abs(btn.y - tiny.y)).toBeLessThanOrEqual(1)
    expect(btn.x).toBeGreaterThanOrEqual(tiny.x + tiny.w - 1)
    expect(btn.x + btn.w).toBeLessThanOrEqual(300 + 1)
  }, 30_000)
})
