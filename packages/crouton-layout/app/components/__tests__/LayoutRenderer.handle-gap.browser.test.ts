// @vitest-environment node
/**
 * Step 11b of #3955 (#5921) T1 + T4 — in the FULL-SCREEN editor the line you drag takes the same
 * space as the layout gap, so every block sits where the published page puts it.
 *
 *  - T1: at 558, 700 and 900 px with `--ui-layout-gap` at 8, 12 and 24, for two blocks, a row
 *    over a block and a row in a row, every block in the editor's frame has the page's left and
 *    width (±1 px, each relative to its own box). Opening the editor saves nothing.
 *  - T4 (here): the editor's handle box is one gap wide (a vertical split: one gap tall) and its
 *    `::after` line is 1 px, centred; a handle that is not interactive (the view-only in-place
 *    collapse) keeps the gap with `visibility: hidden`. Dragged to the end, « Bookings chart »
 *    (280) stops at 280 − one gap — the page's own floor — and the saved sizes are what is drawn.
 *
 * LIVE harness (`./live/harness.ts`): the real `LayoutBreakpointAuthor` → `LayoutResponsiveRenderer`
 * → `LayoutRenderer` → Nuxt UI `USplitter` (reka), and the page as the real
 * `LayoutResponsiveRenderer` in view mode (`./live/author.entry.ts`, `mountPage`), in real Chrome.
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry } from './live/harness'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/author.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const STAGE = '[data-testid="bp-stage"]'
/** The editor's device frame: the box its renderer draws in. */
const FRAME = `${STAGE} > div`
const PAGE = '#page'

const leaf = (blockId: string, defaultSize?: number): LayoutNode => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
const split = (direction: 'horizontal' | 'vertical', children: LayoutNode[], defaultSize?: number): LayoutNode =>
  ({ type: 'split', direction, children, ...(defaultSize != null ? { defaultSize } : {}) })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })

/**
 * A page running the bundle with `--ui-layout-gap` at `gap`: `#app` holds the full-screen
 * editor, `#page` the page at `pageWidth` (bordered like the editor's frame, so both draw in
 * the same box).
 */
async function open(gap: number, pageWidth = 0): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1600 } })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  const css = gap === 12 ? bundle.css : `${bundle.css}:root{--ui-layout-gap:${gap}px}`
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${css}</style></head><body>`
    + `<div id="app" style="width:1400px;height:900px"></div>`
    + `<div id="page" style="width:${pageWidth}px;height:520px;border:1px solid transparent;overflow:hidden"></div>`
    + `</body></html>`)
  await page.addScriptTag({ content: bundle.js, type: 'module' })
  try {
    await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
  } catch (e) {
    throw new Error(`the live entry did not start: ${errors.join(' | ') || String(e)}`)
  }
  return page
}

/** Mount the full-screen editor at `width` and the page in `#page`. */
async function mountBoth(page: Page, t: LayoutTree, width: number) {
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree: t, initialWidth: width })
  await page.evaluate(cfg => (window as any).__t.mountPage(cfg), { tree: t, host: '#page' })
  await page.waitForSelector(`${STAGE} [data-panel-group]`)
  await page.waitForTimeout(900)
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

interface R { x: number, y: number, w: number, h: number }
/** Every block under `box`, relative to `box`'s own rect. */
function blocksIn(page: Page, box: string): Promise<{ box: R, blocks: R[] }> {
  return page.evaluate((sel) => {
    const host = document.querySelector(sel)!
    const b = host.getBoundingClientRect()
    const rel = (e: Element) => {
      const r = e.getBoundingClientRect()
      return { x: r.x - b.x, y: r.y - b.y, w: r.width, h: r.height }
    }
    return {
      box: { x: 0, y: 0, w: b.width, h: b.height },
      blocks: Array.from(host.querySelectorAll('.test-block')).filter(e => e.getBoundingClientRect().width > 0).map(rel),
    }
  }, box)
}

/** Each handle under `box`: its box, its `::after` line, and its visibility. */
function handlesIn(page: Page, box: string) {
  return page.evaluate(sel => Array.from(document.querySelectorAll(`${sel} [data-slot="handle"]`), (h) => {
    const r = h.getBoundingClientRect()
    const s = getComputedStyle(h)
    const a = getComputedStyle(h, '::after')
    return {
      orientation: h.closest('[data-panel-group]')!.getAttribute('data-orientation'),
      w: r.width,
      h: r.height,
      visibility: s.visibility,
      display: s.display,
      after: { content: a.content, position: a.position, w: a.width, h: a.height, left: a.left, top: a.top, translate: a.translate },
    }
  }), box)
}

const near = (a: number, b: number, what: string, tol = 1) => expect(Math.abs(a - b), `${what}: ${a} vs ${b}`).toBeLessThanOrEqual(tol)

const LAYOUTS: { name: string, root: () => LayoutNode }[] = [
  { name: 'two blocks', root: () => split('horizontal', [leaf('a', 60), leaf('b', 40)]) },
  { name: 'a row over a block', root: () => split('vertical', [split('horizontal', [leaf('a', 50), leaf('b', 50)], 50), leaf('c', 50)]) },
  { name: 'a row in a row', root: () => split('horizontal', [leaf('a', 35), split('horizontal', [leaf('b', 50), leaf('c', 50)], 65)]) },
]

type Handle = Awaited<ReturnType<typeof handlesIn>>[number]

/** Per orientation: the handle's thickness, the line's thickness and offset, and its translate. */
const AXIS = {
  horizontal: { box: (h: Handle) => h.w, line: (h: Handle) => h.after.w, at: (h: Handle) => h.after.left, translate: /^(-50%|-0\.5px)( 0px)?$/ },
  vertical: { box: (h: Handle) => h.h, line: (h: Handle) => h.after.h, at: (h: Handle) => h.after.top, translate: /^0px (-50%|-0\.5px)$/ },
}

/** T4: one gap thick, visible, with a centred 1 px `::after` line. */
function expectEditorHandle(h: Handle, gap: number, name: string) {
  const axis = AXIS[h.orientation === 'vertical' ? 'vertical' : 'horizontal']
  near(axis.box(h), gap, `${name}: handle thickness`, 0.5)
  expect(h.visibility).toBe('visible')
  expect(h.after.position).toBe('absolute')
  expect(axis.line(h)).toBe('1px')
  near(Number.parseFloat(axis.at(h)), gap / 2, `${name}: line centred`, 0.5)
  // Tailwind's `-translate-*-1/2` (the `translate` property): half the line back.
  expect(h.after.translate, `${name}: line translate`).toMatch(axis.translate)
}

/** The editor's blocks have the page's lefts and widths (±1 px). */
async function expectSameBlocks(page: Page, width: number, name: string) {
  const ed = await blocksIn(page, FRAME)
  const pg = await blocksIn(page, PAGE)
  near(ed.box.w, width, `${name}: the editor frame`, 0.5)
  near(pg.box.w, width, `${name}: the page box`, 0.5)
  expect(ed.blocks.length, `${name}: blocks`).toBe(pg.blocks.length)
  expect(ed.blocks.length).toBeGreaterThanOrEqual(2)
  pg.blocks.forEach((p, i) => {
    near(ed.blocks[i]!.x, p.x, `${name}: block ${i} left`)
    near(ed.blocks[i]!.w, p.w, `${name}: block ${i} width`)
  })
}

/** One layout at one gap and width: same places as the page, one-gap handles, nothing saved. */
async function checkLayout(gap: number, width: number, { name, root }: typeof LAYOUTS[number]) {
  const page = await open(gap, width)
  try {
    await mountBoth(page, tree(root()), width)
    expect(await page.textContent('[data-testid="bp-width"]')).toBe(`${width}px`)
    await expectSameBlocks(page, width, name)
    const hs = await handlesIn(page, FRAME)
    expect(hs.length).toBeGreaterThan(0)
    hs.forEach(h => expectEditorHandle(h, gap, name))
    // Opening the editor saves nothing.
    expect(await emitted(page)).toEqual([])
  }
  finally { await page.close() }
}

describe('T1 — the full-screen editor draws every block where the page does (step 11b)', () => {
  for (const gap of [8, 12, 24]) {
    for (const width of [558, 700, 900]) {
      it(`gap ${gap}, ${width} px: every layout has the page's lefts and widths; one-gap handles; nothing saved`, async () => {
        for (const layout of LAYOUTS) await checkLayout(gap, width, layout)
      }, 180_000)
    }
  }
})

/** Group `sel`'s first handle centre and the group's box. */
async function firstHandle(page: Page, sel: string) {
  const g = (await page.locator(`${sel} [data-panel-group]`).first().boundingBox())!
  const h = (await page.locator(`${sel} [data-panel-group] > [data-slot="handle"]`).first().boundingBox())!
  return { g, x: h.x + h.width / 2, y: h.y + h.height / 2 }
}

/** The root sizes a saved tree resolves to at `w`. */
function sizesAt(t: LayoutTree, w: number): number[] {
  const root = resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w).root
  return root.type === 'split' ? root.children.map(c => c.defaultSize ?? 100 / root.children.length) : []
}

describe('T4 — the full-screen editor: dragged to the end, and the view-only handle (step 11b)', () => {
  for (const gap of [12, 24]) {
    it(`gap ${gap}: « Bookings chart » stops at 280 − ${gap}; the saved sizes are what is drawn`, async () => {
      const page = await open(gap, 900)
      try {
        await mountBoth(page, tree(split('horizontal', [leaf('a', 50), leaf('chart', 50)])), 900)
        expect(await emitted(page)).toEqual([])
        const { g, x, y } = await firstHandle(page, FRAME)
        await page.mouse.move(x, y)
        await page.mouse.down()
        for (let k = 1; k <= 12; k++) {
          await page.mouse.move(x + ((g.x + g.width + 40 - x) * k) / 12, y)
          await page.waitForTimeout(20)
        }
        await page.mouse.up()
        await page.waitForTimeout(900)
        const panels = await page.locator(`${FRAME} [data-panel-group]`).first().evaluate(el =>
          Array.from(el.querySelectorAll(':scope > [data-panel]'), p => p.getBoundingClientRect().width))
        near(panels[1]!, 280 - gap, 'the chart stops at its least width minus one gap', 2)
        const out = await emitted(page)
        expect(out.length).toBeGreaterThan(0)
        const saved = sizesAt(out.at(-1)!, 900)
        const total = panels[0]! + panels[1]!
        near(saved[0]!, (panels[0]! * 100) / total, 'saved share = drawn share (a)')
        near(saved[1]!, (panels[1]! * 100) / total, 'saved share = drawn share (chart)')
      }
      finally { await page.close() }
    }, 90_000)
  }

  for (const gap of [8, 24]) {
    it(`gap ${gap}: a handle that is not interactive keeps the gap, invisible`, async () => {
      const page = await open(gap, 1000)
      try {
        const inPlace: LayoutTree = {
          ...tree(split('horizontal', [leaf('a', 40), leaf('b', 30), leaf('c', 30)])),
          breakpoints: [{ minWidth: 0, collapsed: ['b'], collapseStyle: 'spring-drawer' }],
        }
        await page.evaluate(cfg => (window as any).__t.mountPage(cfg), { tree: inPlace, host: '#page', width: 1000, interactive: false })
        await page.waitForSelector(`${PAGE} [data-panel-group]`)
        await page.waitForTimeout(900)
        const hs = await handlesIn(page, PAGE)
        expect(hs).toHaveLength(2)
        for (const h of hs) {
          near(h.w, gap, 'a view-only handle is one gap wide', 0.5)
          expect(h.visibility).toBe('hidden')
          expect(h.display).not.toBe('none')
        }
        // The panels keep one gap between them.
        const gaps = await page.locator(`${PAGE} [data-panel-group]`).first().evaluate((el) => {
          const ps = Array.from(el.querySelectorAll(':scope > [data-panel]'), p => p.getBoundingClientRect())
          return ps.slice(1).map((p, i) => p.x - ps[i]!.right)
        })
        for (const d of gaps) near(d, gap, 'panels one gap apart', 0.5)
      }
      finally { await page.close() }
    }, 90_000)
  }
})
