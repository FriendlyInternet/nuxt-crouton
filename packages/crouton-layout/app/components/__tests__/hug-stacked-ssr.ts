/**
 * Shared harness for the #5878 browser tests (`LayoutResponsiveRenderer.hug-stacked*.browser`):
 * look-alike blocks, the server HTML of `CroutonLayoutResponsiveRenderer`, and one measure in
 * a `width`×`height` box in real Chrome (no script).
 *
 *  - `locations` — `hug`, `data-rows` rows of 40 px;
 *  - `chart`, `map` — `hug`, `data-rows` rows of 40 px (default 4);
 *  - `list` — `fill`, `minHeight` 240, `data-rows` rows of 40 px.
 */
import { vi } from 'vitest'
import { createSSRApp, defineComponent, h, ref, type PropType } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { Browser } from 'playwright-core'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const HUG = { width: 'fill', height: 'hug' } as const
const FILL = { width: 'fill', height: 'fill' } as const
const registry: CroutonLayoutBlockRegistry = {
  locations: { id: 'locations', name: 'Locations', description: '', icon: 'i-lucide-map-pin', component: 'TestBlock', minWidth: 220, minHeight: 100, sizing: HUG },
  chart: { id: 'chart', name: 'Bookings chart', description: '', icon: 'i-lucide-chart', component: 'TestBlock', minWidth: 280, minHeight: 100, sizing: HUG },
  map: { id: 'map', name: 'Map', description: '', icon: 'i-lucide-map', component: 'TestBlock', minWidth: 220, minHeight: 100, sizing: HUG },
  list: { id: 'list', name: 'Bookings list', description: '', icon: 'i-lucide-list', component: 'TestBlock', minWidth: 220, minHeight: 240, sizing: FILL },
  list2: { id: 'list2', name: 'Second list', description: '', icon: 'i-lucide-list', component: 'TestBlock', minWidth: 220, minHeight: 240, sizing: FILL },
  list3: { id: 'list3', name: 'Third list', description: '', icon: 'i-lucide-list', component: 'TestBlock', minWidth: 220, minHeight: 240, sizing: FILL },
}

// Tailwind is not loaded here: only the utilities that decide geometry on this render.
const CSS = '*{box-sizing:border-box}body{margin:0;font:14px sans-serif}'
  + ':root{--ui-layout-gap:12px}.p-\\(--ui-layout-gap\\){padding:var(--ui-layout-gap)}.gap-\\(--ui-layout-gap\\){gap:var(--ui-layout-gap)}'
  + '.relative{position:relative}.flex{display:flex}.flex-col{flex-direction:column}.flex-row{flex-direction:row}.flex-1{flex:1 1 0%}.flex-wrap{flex-wrap:wrap}'
  + '.content-start{align-content:flex-start}.items-start{align-items:flex-start}'
  + '.shrink-0{flex-shrink:0}.min-w-0{min-width:0}.min-h-0{min-height:0}.h-full{height:100%}.w-full{width:100%}.max-h-full{max-height:100%}.min-h-72{min-height:288px}'
  + '.overflow-auto{overflow:auto}.overflow-y-auto{overflow-y:auto}.overflow-x-auto{overflow-x:auto}.overflow-hidden{overflow:hidden}.overscroll-contain{overscroll-behavior:contain}'
  + '.croutonpane{container-type:inline-size}'

export function stubComposables() {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
}

/** A block of `data-rows` rows of 40 px; its content height is `rows × 40`. */
const TestBlock = defineComponent({
  setup: (_p, { attrs }) => () => {
    const rows = Number(attrs['data-rows'] ?? 4)
    return h('div', { 'data-pane': attrs['data-pane'], 'data-test': 'block' },
      Array.from({ length: rows }, (_, i) => h('div', { 'data-row': String(i), 'style': 'height:40px;border-bottom:1px solid #ddd' }, `Row ${i + 1}`)))
  },
})
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup: p => () => h('button', { style: 'display:inline-flex;align-items:center;padding:6px 12px;line-height:20px;border:0;margin:0' }, [h('span', { 'data-label': '' }, p.label)]),
})
const USplitterStub = defineComponent({
  props: { items: { type: Array as PropType<unknown[]>, default: () => [] }, orientation: { type: String, default: 'horizontal' } },
  setup: (p, { slots }) => () => h('div', { 'data-splitter': '', 'style': `display:flex;flex-direction:${p.orientation === 'vertical' ? 'column' : 'row'};height:100%;width:100%` },
    p.items.map((_, index) => h('div', { style: 'flex:1 1 0;min-width:0;min-height:0' },
      slots.pane?.({ index, collapsed: false, collapse: () => {}, expand: () => {}, resize: () => {} })))),
})

/** The published page: `interactive: false`, `bounded`, no `width` (the CSS path). */
const PAGE = { interactive: false, bounded: true }
/** « Aperçu »: a given `width`, `interactive: false`, `bounded`. */
export const APERCU = { interactive: false, bounded: true }
/** The full-screen editor: a given `width`, interactive, not bounded, inert blocks. */
export const EDITOR = { interactive: true, bounded: false, inertBlocks: true }

export async function render(tree: LayoutTree, props: Record<string, unknown> = PAGE): Promise<string> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, ...props }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', USplitterStub)
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', UButtonStub)
  a.component('TestBlock', TestBlock)
  return renderToString(a)
}

export interface Span { top: number, bottom: number, left: number, right: number }
export interface Seen {
  /** Each shown pane by its leaf id, relative to the box (px). */
  panes: Record<string, Span>
  /** Each shown button by its label, relative to the box. */
  buttons: Record<string, Span>
  /** Per pane: its last row after scrolling it into view, and the buttons then (relative). */
  lastRows: Record<string, { row: Span, buttons: Span[] }>
}

/** Lay `html` out in a `width`×`height` box and measure it (then scroll each last row in). */
export async function measure(browser: Browser, html: string, width: number, height = 480): Promise<Seen> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="margin:20px;width:${width}px;height:${height}px;overflow:hidden">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const box = document.getElementById('box')!.getBoundingClientRect()
      const span = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { top: r.top - box.top, bottom: r.bottom - box.top, left: r.left - box.left, right: r.right - box.left }
      }
      const shown = (el: Element) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
      const shownButtons = () => Array.from(document.querySelectorAll('[data-crouton-button] button')).filter(shown)
      const blocks = Array.from(document.querySelectorAll('[data-test="block"]')).filter(shown)
      const panes = Object.fromEntries(blocks.map(b => [b.getAttribute('data-pane'), span(b.closest('[data-crouton-pane]') ?? b)]))
      const buttons = Object.fromEntries(shownButtons().map(b => [b.textContent, span(b)]))
      const lastRows: Record<string, unknown> = {}
      for (const b of blocks) {
        const last = b.querySelector('[data-row]:last-child')
        if (!last) continue
        last.scrollIntoView({ block: 'end' })
        lastRows[b.getAttribute('data-pane')!] = { row: span(last), buttons: shownButtons().map(span) }
      }
      return { panes, buttons, lastRows } as never
    })
  }
  finally {
    await page.close()
  }
}

export const leaf = (id: string, blockId: string, rows = 4, defaultSize?: number): LayoutLeaf =>
  ({ type: 'leaf', id, blockId, config: { 'data-pane': id, 'data-rows': rows }, ...(defaultSize != null ? { defaultSize } : {}) })
export const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
export const col = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })
/** `buttons` drawn as buttons below `edge`, none at and above it. */
export const tree = (root: LayoutNode, buttons: string[] = [], edge = 600): LayoutTree => ({
  renderer: 'panes',
  ...(buttons.length ? { exactBreakpoints: true, breakpoints: [{ minWidth: 0, buttons }, { minWidth: edge, buttons: [] }] } : {}),
  root,
})

/** The layout gap and the box padding (#5851). */
export const GAP = 12

/** The table of #5878 (358×480): the published page's layouts. */
export const TABLE: { name: string, tree: LayoutTree, column?: boolean }[] = [
  { name: 'Locations (4) + chart as a button', tree: tree(row(leaf('loc', 'locations', 4), leaf('chart', 'chart')), ['chart']) },
  { name: 'Locations (40) + chart as a button', tree: tree(row(leaf('loc', 'locations', 40), leaf('chart', 'chart')), ['chart']) },
  { name: 'Locations (40), map, chart as a button', tree: tree(row(leaf('loc', 'locations', 40), leaf('map', 'map', 4), leaf('chart', 'chart')), ['chart']) },
  { name: 'Locations (4), list, chart as a button', tree: tree(row(leaf('loc', 'locations', 4), leaf('list', 'list', 3), leaf('chart', 'chart')), ['chart']) },
  { name: 'Locations (40), list, chart as a button', tree: tree(row(leaf('loc', 'locations', 40), leaf('list', 'list', 3), leaf('chart', 'chart')), ['chart']) },
  { name: 'three lists, chart as a button', tree: tree(row(leaf('list', 'list', 3), leaf('list2', 'list2', 3), leaf('list3', 'list3', 3), leaf('chart', 'chart')), ['chart']) },
  { name: 'Locations (4) + chart', tree: tree(row(leaf('loc', 'locations', 4), leaf('chart', 'chart'))) },
  { name: 'Locations (40) + chart', tree: tree(row(leaf('loc', 'locations', 40), leaf('chart', 'chart'))) },
  { name: 'Locations (4) + list', tree: tree(row(leaf('loc', 'locations', 4), leaf('list', 'list', 3))) },
  { name: 'Locations (40) + list', tree: tree(row(leaf('loc', 'locations', 40), leaf('list', 'list', 3))) },
  { name: 'a column 70 / 30, Locations + map', tree: tree(col(leaf('loc', 'locations', 40, 70), leaf('map', 'map', 4, 30))), column: true },
]
