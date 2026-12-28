/**
 * T7 (#5222) — the BOUNDED layout rule, checked in a real browser rather than by class names.
 *
 * The server HTML of a bare bounded `LayoutRenderer` is loaded into real Chrome
 * (`playwright-core`, `channel: 'chrome'` — the Chrome every ubuntu-latest runner ships)
 * inside a 480px box, with an inline stylesheet for the only utility classes a bare render
 * uses. Rule: every pane is at most the box height, a side-by-side row never scrolls the
 * box, a 1200px block scrolls inside its own pane, and a content-height block that drops
 * the scroll class (`TestTall`, `inheritAttrs:false`) still has a scroll container inside
 * its pane whose bottom reaches its last element.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  tall: { id: 'tall', name: 'Tall', description: '', icon: '', component: 'TestTall', minWidth: 300, minHeight: 160 },
  short: { id: 'short', name: 'Short', description: '', icon: '', component: 'TestShort', minWidth: 300, minHeight: 160 },
}

// Content-height on purpose: drops the leaf's `h-full w-full overflow-auto` class (the reviewer's case).
const TestTall = defineComponent({
  inheritAttrs: false,
  setup: () => () => h('div', { 'data-test': 'tall', 'style': 'height:1200px;position:relative' }, [
    h('div', { 'data-test': 'tall-last', 'style': 'position:absolute;bottom:0;left:0;height:16px;width:10px' }),
  ]),
})
// Takes the class (root fills the pane + scrolls), content is 1200px.
const TestShort = defineComponent({
  setup: () => () => h('div', { 'data-test': 'short' }, [h('div', { style: 'height:1200px' })]),
})

const CSS = '.h-full{height:100%}.w-full{width:100%}.overflow-auto{overflow:auto}.overflow-hidden{overflow:hidden}'
  + '.overscroll-contain{overscroll-behavior:contain}.min-h-0{min-height:0}.min-w-0{min-width:0}.croutonpane{container-type:inline-size}*{box-sizing:border-box}body{margin:0}'
  // The layout gap (#5851): the variable at its default, and its two utilities.
  + ':root{--ui-layout-gap:12px}.p-\\(--ui-layout-gap\\){padding:var(--ui-layout-gap)}.gap-\\(--ui-layout-gap\\){gap:var(--ui-layout-gap)}'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
}, 60_000)
afterAll(async () => { await browser?.close() })

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
})
afterEach(() => vi.unstubAllGlobals())

async function render(node: LayoutNode): Promise<string> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutRenderer, { node, interactive: false, bounded: true }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('TestTall', TestTall)
  a.component('TestShort', TestShort)
  return renderToString(a)
}

type Pair = [number, number]
interface Tall { scroll: Pair, container: Pair, last: Pair }
interface Measure {
  panes: number[]
  row: Pair
  /** `TestTall`'s scroll container inside its pane (scrolled to the bottom), or null when it has none. */
  tall: Tall | null
  short: Pair[]
}

/** `[top, bottom]` of `last` lies within the container's `[top, bottom]` (1px slack). */
function lastVisible(t: Tall): boolean {
  return t.last[0] >= t.container[0] - 1 && t.last[1] <= t.container[1] + 1
}

async function measure(html: string, width: number): Promise<Measure> {
  const page = await browser.newPage()
  try {
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
      + `<div id="box" style="width:${width}px;height:480px;overflow:hidden">${html}</div></body></html>`)
    const basic = await page.evaluate(() => {
      const box = document.getElementById('box')!
      const row = box.querySelector<HTMLElement>('.croutonviewgrid')!
      const panes = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-crouton-pane]')).map(p => p.getBoundingClientRect().height)
      const short = Array.from(box.querySelectorAll<HTMLElement>('[data-test="short"]')).map(s => [s.scrollHeight, s.clientHeight] as Pair)
      return { panes, row: [row.scrollHeight, row.clientHeight] as Pair, short }
    })
    const last = page.locator('[data-test="tall-last"]')
    const tall = (await last.count()) ? await last.evaluate(findTallScroller) : null
    return { ...basic, tall }
  }
  finally {
    await page.close()
  }
}

/** In the page: the nearest scrolling ancestor of `last` strictly inside its pane, scrolled to its end. */
function findTallScroller(last: Element): Tall | null {
  const pane = last.closest('[data-crouton-pane]')
  const chain: HTMLElement[] = []
  for (let e = last.parentElement; e && e !== pane; e = e.parentElement) chain.push(e)
  const c = chain.find(e => /^(auto|scroll)$/.test(getComputedStyle(e).overflowY))
  if (!c) return null
  c.scrollTop = c.scrollHeight
  const cr = c.getBoundingClientRect()
  const lr = last.getBoundingClientRect()
  return { scroll: [c.scrollHeight, c.clientHeight], container: [cr.top, cr.bottom], last: [lr.top, lr.bottom] }
}

const sideBySide: LayoutSplit = {
  type: 'split',
  direction: 'horizontal',
  children: [{ type: 'leaf', blockId: 'tall', defaultSize: 60 }, { type: 'leaf', blockId: 'short', defaultSize: 40 }],
}
const stackedRows: LayoutSplit = {
  type: 'split',
  direction: 'vertical',
  children: [{ type: 'leaf', blockId: 'short', defaultSize: 60 }, { type: 'leaf', blockId: 'short', defaultSize: 40 }],
}

describe('T7 bounded layout rule in real Chrome (#5222)', () => {
  // covers: T7
  it('(a) side by side: panes fit the box, the row does not scroll, each block scrolls inside its pane', async () => {
    const m = await measure(await render(sideBySide), 900)
    expect(m.panes).toHaveLength(2)
    expect(Math.max(...m.panes)).toBeLessThanOrEqual(481)
    expect(m.row[0]).toBeLessThanOrEqual(m.row[1] + 1)
    expect(m.tall).not.toBeNull()
    const tall = m.tall!
    expect(tall.scroll[0]).toBeGreaterThan(tall.scroll[1])
    expect(lastVisible(tall)).toBe(true)
    expect(m.short).toHaveLength(1)
    const [sh, ch] = m.short[0]!
    expect(sh).toBeGreaterThan(ch)
  }, 30_000)

  // covers: T7
  it('(b) stacked at 400px: each pane is at most one box tall and the stack scrolls', async () => {
    const m = await measure(await render(sideBySide), 400)
    expect(Math.max(...m.panes)).toBeLessThanOrEqual(481)
    expect(m.row[0]).toBeGreaterThan(m.row[1])
    expect(m.tall).not.toBeNull()
    expect(lastVisible(m.tall!)).toBe(true)
  }, 30_000)

  // covers: T8 — the owner's iPhone test: once the page had scrolled, a finger on the list
  // scrolled the whole page. A wheel over a pane already at its end (or top) must not move
  // the page; a wheel outside the box still does.
  it('(d) a pane at its end or top keeps the gesture; outside the box the page scrolls', async () => {
    const html = await render(sideBySide)
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
    try {
      await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>`
        + `<div style="height:100px"></div>`
        + `<div id="box" style="width:900px;height:480px;overflow:hidden">${html}</div>`
        + `<div id="after" style="height:3000px"></div></body></html>`)
      const short = page.locator('[data-test="short"]')
      const box = (await short.boundingBox())!
      const cx = box.x + box.width / 2
      const cy = box.y + Math.min(box.height, 300) / 2
      const settle = () => page.waitForTimeout(250)
      const scrollY = () => page.evaluate(() => window.scrollY)

      // At its end: a further wheel down stays in the pane.
      await short.evaluate((e) => { e.scrollTop = e.scrollHeight })
      await page.mouse.move(cx, cy)
      await page.mouse.wheel(0, 400)
      await settle()
      expect(await scrollY()).toBe(0)

      // Page scrolled a bit (the "after the page scrolled once" case), pane at its top:
      // a wheel up over the pane stays in the pane, the page does not move.
      await page.evaluate(() => window.scrollTo(0, 60))
      await short.evaluate((e) => { e.scrollTop = 0 })
      const y0 = await scrollY()
      expect(y0).toBeGreaterThan(0)
      const pos = (await short.boundingBox())!
      await page.mouse.move(pos.x + pos.width / 2, pos.y + 40)
      await page.mouse.wheel(0, -400)
      await settle()
      expect(await scrollY()).toBe(y0)

      // And the pane still scrolls itself.
      await page.mouse.wheel(0, 300)
      await settle()
      expect(await short.evaluate(e => e.scrollTop)).toBeGreaterThan(0)

      // Outside the box the page still scrolls.
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.mouse.move(cx, 50)
      await page.mouse.wheel(0, 400)
      await settle()
      expect(await scrollY()).toBeGreaterThan(0)
    }
    finally {
      await page.close()
    }
  }, 30_000)

  // covers: T7
  it('(c) vertical 60/40: rows share the box and both blocks scroll inside', async () => {
    const m = await measure(await render(stackedRows), 900)
    expect(m.panes).toHaveLength(2)
    // 480 − the 12 px padding above and below − one 12 px gap = 444, shared 60/40 (#5851).
    expect(Math.abs(m.panes[0]! - 266.4)).toBeLessThanOrEqual(2)
    expect(Math.abs(m.panes[1]! - 177.6)).toBeLessThanOrEqual(2)
    expect(m.short).toHaveLength(2)
    expect(m.short.every(([sh, ch]) => sh > ch)).toBe(true)
  }, 30_000)
})
