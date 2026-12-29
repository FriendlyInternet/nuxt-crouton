/**
 * T8 (#5576) — a published layout marked `exactBreakpoints` changes at exactly its saved
 * widths, checked in real Chrome rather than by class names.
 *
 * The server HTML of `CroutonLayoutResponsiveRenderer` (`interactive=false`) is loaded into
 * real Chrome (`playwright-core`, `channel: 'chrome'`) with no script, inside boxes of 560,
 * 560.5, 561, 850, 850.5 and 851 px, plus an inline stylesheet for the few utility classes
 * the render uses. Rules: below 561 `stats` is a button (its pane hidden); from 561 up to (not incl.) 851 the
 * two panes are 50/50; from 851 they are 60/40 (a half pixel belongs to the smaller band).
 * A row whose block floors sum above the box stacks, and a bounded vertical split's row
 * heights follow `--r-<band>`.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  'collection-list': { id: 'collection-list', name: 'List', description: '', icon: '', component: 'TestBlock', minWidth: 260, minHeight: 100 },
  'stats': { id: 'stats', name: 'Stats', description: '', icon: '', component: 'TestBlock', minWidth: 200, minHeight: 100 },
  'wide': { id: 'wide', name: 'Wide', description: '', icon: '', component: 'TestBlock', minWidth: 400, minHeight: 100 },
}

// Tailwind is not loaded here: only the utilities that decide geometry on this render.
const CSS = '*{box-sizing:border-box}body{margin:0}'
  + '.relative{position:relative}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1 1 0%}'
  + '.shrink-0{flex-shrink:0}.min-w-0{min-width:0}.min-h-0{min-height:0}.h-full{height:100%}.w-full{width:100%}'
  + '.overflow-auto{overflow:auto}.croutonpane{container-type:inline-size}'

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

async function render(tree: LayoutTree, bounded = false): Promise<string> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, bounded }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', defineComponent({ setup: (_p, { slots }) => () => h('button', { style: 'width:32px;height:32px' }, slots.default?.()) }))
  a.component('TestBlock', TestBlock)
  return renderToString(a)
}

interface Box { x: number, y: number, w: number, h: number, shown: boolean }
type Panes = Record<string, Box>

/** Each pane (by its leaf id's block) laid out in a `width`×480 box. */
async function panes(html: string, width: number): Promise<Panes> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    return await page.evaluate(() => {
      const out: Record<string, { x: number, y: number, w: number, h: number, shown: boolean }> = {}
      for (const p of Array.from(document.querySelectorAll<HTMLElement>('[data-crouton-pane]'))) {
        const key = p.querySelector('[data-pane]')?.getAttribute('data-pane') ?? ''
        const r = p.getBoundingClientRect()
        out[key] = { x: r.x, y: r.y, w: r.width, h: r.height, shown: getComputedStyle(p).display !== 'none' && r.width > 0 }
      }
      return out
    })
  }
  finally {
    await page.close()
  }
}

const leaf = (id: string, blockId: string, defaultSize: number): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize, config: { 'data-pane': id } })
const row = (a: number, b: number): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: [leaf('list', 'collection-list', a), leaf('stats', 'stats', b)],
})
const MARKED: LayoutTree = {
  renderer: 'panes',
  exactBreakpoints: true,
  root: row(40, 60),
  breakpoints: [
    // (#6004: the published path reads a fold as a button, so band 0 is written as one.)
    { minWidth: 0, buttons: ['stats'] },
    { minWidth: 561, buttons: [], root: row(50, 50) },
    { minWidth: 851, root: row(60, 40) },
  ],
}

/** `list : stats` width share, as a fraction of their sum. */
const share = (p: Panes) => p.list!.w / (p.list!.w + p.stats!.w)

describe('T8 exact breakpoint widths in real Chrome (#5576)', () => {
  let html = ''

  it('560 and 560.5: stats is hidden (band 0)', async () => {
    html = await render(MARKED)
    for (const w of [560, 560.5]) {
      const p = await panes(html, w)
      expect(p.stats!.shown, `stats @${w}`).toBe(false)
      expect(p.list!.shown, `list @${w}`).toBe(true)
    }
  }, 30_000)

  it('561, 850 and 850.5: 50/50 side by side', async () => {
    html = await render(MARKED)
    for (const w of [561, 850, 850.5]) {
      const p = await panes(html, w)
      expect(p.stats!.shown, `stats @${w}`).toBe(true)
      expect(Math.abs(p.list!.y - p.stats!.y), `one row @${w}`).toBeLessThanOrEqual(1)
      expect(Math.abs(p.list!.w - p.stats!.w), `50/50 @${w}`).toBeLessThanOrEqual(1)
    }
  }, 30_000)

  it('851: 60/40 side by side', async () => {
    html = await render(MARKED)
    const p = await panes(html, 851)
    expect(Math.abs(p.list!.y - p.stats!.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(share(p) - 0.6)).toBeLessThanOrEqual(1 / 851)
  }, 30_000)

  it('block floors summing above the box: the row stacks', async () => {
    const wideRow = (a: number, b: number): LayoutSplit => ({
      type: 'split',
      direction: 'horizontal',
      children: [leaf('list', 'wide', a), leaf('stats', 'wide', b)],
    })
    const tree: LayoutTree = { renderer: 'panes', exactBreakpoints: true, root: wideRow(50, 50), breakpoints: [{ minWidth: 561, root: wideRow(60, 40) }] }
    const h = await render(tree)
    const narrow = await panes(h, 700)
    expect(narrow.stats!.y).toBeGreaterThan(narrow.list!.y + 50)
    expect(Math.abs(narrow.list!.w - 700)).toBeLessThanOrEqual(1)
    // 1100 px: 60/40 = 659/440, both above the 400 px floors → one row.
    const wide = await panes(h, 1100)
    expect(Math.abs(wide.list!.y - wide.stats!.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(share(wide) - 0.6)).toBeLessThanOrEqual(1 / 1100)
  }, 30_000)

  it('a bounded vertical split: row heights follow --r-<band>', async () => {
    const col = (a: number, b: number): LayoutNode => ({
      type: 'split',
      direction: 'vertical',
      children: [leaf('list', 'collection-list', a), leaf('stats', 'stats', b)],
    })
    const tree: LayoutTree = { renderer: 'panes', exactBreakpoints: true, root: col(60, 40), breakpoints: [{ minWidth: 561, root: col(25, 75) }] }
    const h = await render(tree, true)
    const below = await panes(h, 560.5)
    expect(below.list!.h / (below.list!.h + below.stats!.h)).toBeCloseTo(0.6, 1)
    const above = await panes(h, 561)
    expect(above.list!.h / (above.list!.h + above.stats!.h)).toBeCloseTo(0.25, 1)
  }, 30_000)
})
