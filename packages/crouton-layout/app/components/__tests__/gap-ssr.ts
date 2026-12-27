/**
 * Shared set-up for the layout-gap browser tests (#5851 T1–T4): the server HTML of the real
 * `LayoutResponsiveRenderer` → `LayoutRenderer`, styled by the repo's real Tailwind plus the
 * package's own `layout-gap.css`, laid out in real Chrome, and a check that every distance
 * between neighbours and to the box is one gap.
 *
 * The blocks are look-alikes with no padding of their own, so a distance is the layout's only.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { vi } from 'vitest'
import { createSSRApp, defineComponent, h, ref, type PropType } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { compile } from 'tailwindcss'
import type { Page } from 'playwright-core'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const req = createRequire(import.meta.url)
const theme = readFileSync(req.resolve('tailwindcss/theme.css'), 'utf8')
/** The package's real `--ui-layout-gap` file, as the app loads it. */
export const GAP_CSS = readFileSync(req.resolve('../../assets/css/layout-gap.css'), 'utf8')

const block = (id: string, minWidth: number) =>
  ({ id, name: id.toUpperCase(), description: '', icon: '', component: 'TestBlock', minWidth, minHeight: 100 })
/** Look-alike blocks: `a` 220, `b` 280, `c`/`d` 100, `e` 150, `f` 200, `chart` 100 (its button). */
export const registry: CroutonLayoutBlockRegistry = {
  a: block('a', 220),
  b: block('b', 280),
  c: block('c', 100),
  d: block('d', 100),
  e: block('e', 150),
  f: block('f', 200),
  chart: block('chart', 100),
} as unknown as CroutonLayoutBlockRegistry

/** Stub the auto-imported composables (call in `beforeEach`). */
export function stubComposables(): void {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
}

// A block with no padding of its own: as wide as its pane, at least its `minHeight` (100) tall.
const TestBlock = defineComponent({
  setup: (_p, { attrs }) => () => h('div', { 'data-pane': attrs['data-pane'], 'data-test': 'block', 'style': 'min-height:100px' }),
})
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup: p => () => h('button', { style: 'display:inline-flex;align-items:center;padding:6px 12px;line-height:20px;border:0;margin:0' }, p.label),
})
// The editor's splitter (no buttons there): one pane per item, side by side.
const USplitterStub = defineComponent({
  props: { items: { type: Array as PropType<unknown[]>, default: () => [] } },
  setup: (p, { slots }) => () => h('div', { 'data-splitter': '', 'style': 'display:flex;height:100%;width:100%' },
    p.items.map((_, index) => h('div', { style: 'flex:1 1 0;min-width:0;height:100%' },
      slots.pane?.({ index, collapsed: false, collapse: () => {}, expand: () => {}, resize: () => {} })))),
})

/** The server HTML of the responsive renderer. Default: the published page (`interactive:false`, no width). */
export async function render(tree: LayoutTree, props: Record<string, unknown> = {}): Promise<string> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, ...props }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', USplitterStub)
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', UButtonStub)
  a.component('TestBlock', TestBlock)
  return renderToString(a)
}

/** The repo's real Tailwind for every class in `html`, after the real `layout-gap.css`. */
export async function cssFor(html: string): Promise<string> {
  const tokens = new Set<string>()
  for (const m of html.matchAll(/class="([^"]*)"/g)) {
    for (const t of m[1]!.split(/\s+/)) if (t) tokens.add(t)
  }
  const compiler = await compile(`${theme}\n${GAP_CSS}\n@tailwind utilities;`)
  return compiler.build([...tokens])
}

export interface Rect { x: number, y: number, w: number, h: number }
export interface Item { name: string, kind: 'block' | 'button', r: Rect }
export interface Seen { box: Rect, items: Item[] }

/**
 * Lay `html` out in a `width` px box — `height` px tall (fixed) or `null` (as tall as its
 * content) — with `extraCss` after the app's CSS (a site's own `--ui-layout-gap`), and measure
 * every drawn block and button.
 */
export async function layout(page: Page, html: string, width: number, height: number | null, extraCss = ''): Promise<Seen> {
  const css = await cssFor(html)
  const h = height == null ? '' : `height:${height}px;`
  await page.setContent(`<!doctype html><html><head><style>${css}</style><style>*{box-sizing:border-box}body{margin:0;font:14px sans-serif}${extraCss}</style></head><body>`
    + `<div id="box" style="margin:20px;width:${width}px;${h}overflow:hidden">${html}</div></body></html>`)
  return page.evaluate(() => {
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const shown = (el: Element) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
    const blocks = Array.from(document.querySelectorAll('[data-test="block"]')).filter(shown)
      .map(b => ({ name: b.getAttribute('data-pane') ?? '?', kind: 'block', r: rect(b) }))
    const buttons = Array.from(document.querySelectorAll('[data-crouton-button] button')).filter(shown)
      .map(b => ({ name: `button:${b.textContent}`, kind: 'button', r: rect(b) }))
    return { box: rect(document.getElementById('box')!), items: [...blocks, ...buttons] } as never
  })
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 1

/**
 * Every distance that should be one `gap` (±`tol`), as a list of the ones that are not:
 * each item to its nearest neighbour on the left and right (any item wholly on that side — a
 * shorter pane stays at the top of its row), above and below (an item whose span overlaps it
 * across), or — with none there — to the box: left and top always,
 * right for blocks (they fill their row; a button is as wide as its text), and the bottom of
 * the lowest block when `bottom` is set.
 */
export function spacingErrors(s: Seen, gap: number, { tol = 1, bottom = true } = {}): string[] {
  const errs: string[] = []
  const { box, items } = s
  const check = (what: string, d: number) => {
    if (Math.abs(d - gap) > tol) errs.push(`${what}: ${d.toFixed(1)} (want ${gap})`)
  }
  for (const it of items) {
    const { x, y, w, h } = it.r
    const hOver = (o: Item) => overlap(x, x + w, o.r.x, o.r.x + o.r.w)
    const others = items.filter(o => o !== it)
    // Beside it: an item that starts before this one ends (top-aligned rows; not a later line).
    const beside = (o: Item) => o.r.y < y + h - 0.5
    const left = others.filter(o => beside(o) && o.r.x + o.r.w <= x + 0.5).map(o => x - (o.r.x + o.r.w))
    const right = others.filter(o => beside(o) && o.r.x >= x + w - 0.5).map(o => o.r.x - (x + w))
    const up = others.filter(o => hOver(o) && o.r.y + o.r.h <= y + 0.5).map(o => y - (o.r.y + o.r.h))
    const down = others.filter(o => hOver(o) && o.r.y >= y + h - 0.5).map(o => o.r.y - (y + h))
    check(`${it.name} left`, left.length ? Math.min(...left) : x - box.x)
    check(`${it.name} top`, up.length ? Math.min(...up) : y - box.y)
    if (right.length) check(`${it.name} right`, Math.min(...right))
    else if (it.kind === 'block') check(`${it.name} right edge`, box.x + box.w - (x + w))
    if (down.length) check(`${it.name} below`, Math.min(...down))
  }
  const blocks = items.filter(i => i.kind === 'block')
  if (bottom && blocks.length) check('lowest block to the bottom', box.y + box.h - Math.max(...blocks.map(b => b.r.y + b.r.h)))
  return errs
}

export const leaf = (id: string, blockId = id, defaultSize?: number): LayoutLeaf =>
  ({ type: 'leaf', id, blockId, config: { 'data-pane': id }, ...(defaultSize != null ? { defaultSize } : {}) })
export const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
export const col = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })
/** A tree with `buttons` drawn as buttons at every width (none when empty). */
export const tree = (root: LayoutNode, buttons: string[] = []): LayoutTree => ({
  renderer: 'panes',
  ...(buttons.length ? { exactBreakpoints: true, breakpoints: [{ minWidth: 0, buttons }] } : {}),
  root,
})
