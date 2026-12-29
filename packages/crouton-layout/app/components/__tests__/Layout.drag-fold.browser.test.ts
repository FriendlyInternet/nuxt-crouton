// @vitest-environment node
/**
 * #5795 T5 + T7 — in real Chrome, dragging a line in the page editor's box past a block's
 * smallest width folds that block into its button, and dragging back opens it again.
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → real `LayoutEditorPane` → Nuxt
 * UI `USplitter` (reka), `./live/layout-box.entry.ts` (« Bookings chart » needs 280 px). Every
 * `update:modelValue` is recorded and fed back as the v-model.
 *
 * T5 — the ticket's table at 1000 px, ±4 px, and nothing is saved after the release.
 * T7 — a row in a column in a row folds and opens in one drag while the outer lines stay; one
 *      arrow key that folds the last of three blocks is exactly one edit and the first block
 *      does not move.
 *
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry } from './live/harness'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'
import { getNode } from '../../utils/layout-edit'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/layout-box.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const FRAME = '[data-testid="layout-frame"]'
const leaf = (blockId: string, defaultSize?: number): LayoutNode => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
const split = (direction: 'horizontal' | 'vertical', children: LayoutNode[], defaultSize?: number): LayoutNode =>
  ({ type: 'split', direction, children, ...(defaultSize != null ? { defaultSize } : {}) })

async function start(tree: LayoutTree, box = 1000): Promise<{ ctx: BrowserContext, page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: box + 40, height: 900 } })
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${bundle.css}</style></head>`
    + `<body><div id="app" style="width:${box}px"></div></body></html>`)
  await page.addScriptTag({ content: bundle.js, type: 'module' })
  try {
    await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
  } catch (e) {
    throw new Error(`the live entry did not start: ${errors.join(' | ') || String(e)}`)
  }
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, canvasHeight: '480px' })
  await page.waitForSelector(`${FRAME} [data-testid="editor-pane"]`)
  await page.waitForTimeout(900)
  return { ctx, page }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

/** The `nth` splitter group in the frame (document order: outer first). */
const group = (page: Page, nth = 0) => page.locator(`${FRAME} [data-panel-group]`).nth(nth)

/** Each panel's drawn width (px) in the `nth` group, and whether it holds a button. */
async function panels(page: Page, nth = 0): Promise<{ w: number, button: boolean }[]> {
  return group(page, nth).evaluate(g => Array.from(g.querySelectorAll(':scope > [data-panel]'), p => ({
    w: Math.round(p.getBoundingClientRect().width),
    button: !!p.querySelector(':scope > div > [data-shown-as="button"]'),
  })))
}
const widths = async (page: Page, nth = 0) => (await panels(page, nth)).map(p => p.w)

/** The pointer's x while a drag is held (`press: false` continues from there). */
let held = 0
/**
 * Press the `i`-th handle of group `nth` (unless `press: false`: continue the held drag) and
 * move it to each x (px from the group's left). Release with `release`.
 */
async function drag(page: Page, xs: number[], opts: { nth?: number, press?: boolean } = {}) {
  const { left, x: hx, y } = await firstHandle(page, opts.nth ?? 0)
  let x = opts.press === false ? held : await pressAt(page, hx, y)
  for (const target of xs) x = await moveTo(page, x, left + target, y)
  held = x
}

/** Group `nth`'s left edge and the centre of its first handle (page px). */
async function firstHandle(page: Page, nth: number): Promise<{ left: number, x: number, y: number }> {
  const g = (await group(page, nth).boundingBox())!
  const h = (await group(page, nth).locator(':scope > [data-slot="handle"]').first().boundingBox())!
  return { left: g.x, x: h.x + h.width / 2, y: h.y + h.height / 2 }
}

/** Press the mouse at (x, y); returns x. */
async function pressAt(page: Page, x: number, y: number): Promise<number> {
  await page.mouse.move(x, y)
  await page.mouse.down()
  return x
}

/** Move the held mouse from `from` to `to` in 12 steps; returns `to`. */
async function moveTo(page: Page, from: number, to: number, y: number): Promise<number> {
  const steps = 12
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(from + ((to - from) * k) / steps, y)
    await page.waitForTimeout(20)
  }
  await page.waitForTimeout(100)
  return to
}
const release = (page: Page) => page.mouse.up()

/** The saved row at `path` drawn at `w`: whole-percent shares and which children are buttons. */
function savedAt(tree: LayoutTree, w: number, path: number[] = []) {
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), w)
  const node = getNode(r.root, path) as Extract<LayoutNode, { type: 'split' }>
  const b = new Set(r.buttons)
  return {
    shares: node.children.map(c => Math.round(c.defaultSize ?? 100 / node.children.length)),
    buttons: node.children.flatMap((c, i) => (isButtonLeaf(c, b) ? [i] : [])),
  }
}

/** A leaf named (by pane id or block id) in the button list. */
function isButtonLeaf(c: LayoutNode, b: Set<string>): boolean {
  if (c.type !== 'leaf') return false
  return b.has(c.blockId) || (!!c.id && b.has(c.id))
}

const near = (a: number, b: number, tol = 4) => Math.abs(a - b) <= tol
/**
 * The row inside the 1000 px box's 12 px edge space (#5851) is 976 px: a drag to `x` px of the
 * old 1000 px row lands at the same percent of this one.
 */
const INNER = 1000 - 2 * 12
const at = (x: number) => Math.round((x * INNER) / 1000)

describe('a drag folds a block into its button and back (#5795 T5)', () => {
  it('the ticket table at 1000 px', async () => {
    const { ctx, page } = await start({ renderer: 'panes', root: split('horizontal', [leaf('a', 50), leaf('chart', 50)]) })
    try {
      const total = (await widths(page)).reduce((a, b) => a + b, 0)
      // Row 1 — to 760: the chart stops at its smallest width minus one gap (280 − 12 = 268, the
      // page's own floor, step 11b), still a block. The handle is one gap wide (12 px, was 4).
      await drag(page, [at(760)])
      let p = await panels(page)
      expect(p[1]!.button).toBe(false)
      expect(near(p[1]!.w, 280 - 12)).toBe(true)
      expect(near(p[0]!.w, INNER - (280 - 12) - 12)).toBe(true)
      let saved = savedAt((await emitted(page)).at(-1)!, 1000)
      expect(saved.buttons).toEqual([])
      expect(saved.shares).toEqual([Math.round(p[0]!.w * 100 / total), Math.round(p[1]!.w * 100 / total)])
      // The panels share 976 − 12 = 964 px: 696 / 268 → 72/28 (71/29 with the 4 px handle).
      expect(saved.shares).toEqual([72, 28])

      // Row 2 — on to 850 in the same drag: the chart folds into its button; saved 50/50 (the
      // share it had at pointer-down), as a button.
      await drag(page, [at(850)], { press: false })
      p = await panels(page)
      expect(p[1]!.button).toBe(true)
      expect(p[1]!.w).toBeLessThan(140)
      await release(page)
      const n2 = (await emitted(page)).length
      await page.waitForTimeout(700)
      // Nothing is saved after the release.
      expect((await emitted(page)).length).toBe(n2)
      saved = savedAt((await emitted(page)).at(-1)!, 1000)
      expect(saved.buttons).toEqual([1])
      expect(saved.shares).toEqual([50, 50])
      // The button pane is as wide as its button.
      p = await panels(page)
      const btn = await page.locator(`${FRAME} [data-testid="editor-button-measure"]`).first().boundingBox()
      expect(near(p[1]!.w, btn!.width, 2)).toBe(true)

      // Row 3 — from the button back to 700: a block again, 71/29 (70/30 with the 4 px handle:
      // reka converts the pointer's move against the row with its handles, now one 12 px gap,
      // so the line lands a few px short of the pointer — the accepted drag follow, step 11b).
      await drag(page, [at(700)])
      p = await panels(page)
      expect(p[1]!.button).toBe(false)
      await release(page)
      await page.waitForTimeout(300)
      saved = savedAt((await emitted(page)).at(-1)!, 1000)
      expect(saved.buttons).toEqual([])
      p = await panels(page)
      expect(saved.shares).toEqual([Math.round(p[0]!.w * 100 / (p[0]!.w + p[1]!.w)), Math.round(p[1]!.w * 100 / (p[0]!.w + p[1]!.w))])
      expect(saved.shares).toEqual([71, 29])

      // Row 4 — to 900 and back to 600 in one drag: 60/40, a block.
      const before = (await emitted(page)).length
      await drag(page, [at(900), at(600)])
      await release(page)
      await page.waitForTimeout(300)
      const all = await emitted(page)
      saved = savedAt(all.at(-1)!, 1000)
      expect(saved.buttons).toEqual([])
      expect(saved.shares).toEqual([60, 40])
      expect(all.length).toBeGreaterThan(before)
      const n4 = all.length
      await page.waitForTimeout(700)
      expect((await emitted(page)).length).toBe(n4)
    }
    finally { await ctx.close() }
  }, 120_000)
})

/** The centre (x, y) of every handle in the frame, in document order. */
const handleCentres = (page: Page) => page.locator(`${FRAME} [data-slot="handle"]`).evaluateAll(hs => hs.map((h) => {
  const r = h.getBoundingClientRect()
  return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]
}))

describe('folding inside nested rows, and with the keyboard (#5795 T7)', () => {
  it('a row in a column in a row folds a block and opens it again in one drag; the outer lines stay', async () => {
    // Outer row: A | column; the column: a row (B | chart) over B.
    const root = split('horizontal', [leaf('a', 40), split('vertical', [split('horizontal', [leaf('b', 50), leaf('chart', 50)], 50), leaf('b', 50)], 60)])
    const { ctx, page } = await start({ renderer: 'panes', root })
    try {
      // Groups in document order: outer row 0, column 1, inner row 2.
      const outer = await handleCentres(page)
      const inner = (await group(page, 2).boundingBox())!
      await drag(page, [inner.width - 40], { nth: 2 })
      let p = await panels(page, 2)
      expect(p[1]!.button).toBe(true)
      await drag(page, [inner.width * 0.4], { nth: 2, press: false })
      p = await panels(page, 2)
      expect(p[1]!.button).toBe(false)
      await release(page)
      await page.waitForTimeout(500)
      const saved = savedAt((await emitted(page)).at(-1)!, 1000, [1, 0])
      expect(saved.buttons).toEqual([])
      // The outer row's line and the column's line did not move.
      const after = await handleCentres(page)
      expect(near(after[0]![0]!, outer[0]![0]!, 2)).toBe(true)
      expect(near(after[1]![1]!, outer[1]![1]!, 2)).toBe(true)
    }
    finally { await ctx.close() }
  }, 120_000)

  it('three blocks at 30/42/28: one ArrowRight on the second line folds the last — one edit, the first block stays', async () => {
    const { ctx, page } = await start({ renderer: 'panes', root: split('horizontal', [leaf('a', 30), leaf('b', 42), leaf('chart', 28)]) })
    try {
      const before = await widths(page)
      await group(page).locator(':scope > [data-slot="handle"]').nth(1).focus()
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(1000)
      const p = await panels(page)
      expect(p[2]!.button).toBe(true)
      const all = await emitted(page)
      expect(all).toHaveLength(1)
      expect(savedAt(all[0]!, 1000).buttons).toEqual([2])
      // The key moves only the second line. The one shift left is the button's first
      // measurement (drawn at the 100 px start value, then ~115 px): the panes give that room
      // by their shares, ~5 px here — without the constraint rule it jumped 299 → 378.
      expect(near(p[0]!.w, before[0]!, 6)).toBe(true)
    }
    finally { await ctx.close() }
  }, 120_000)
})
