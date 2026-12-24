// @vitest-environment node
/**
 * T7 + T5's real-splitter case (#5628) — the page editor's box on a phone-sized column,
 * showing a wider width scaled down to fit, in real Chrome with touch.
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → real `LayoutEditorPane` →
 * Nuxt UI `USplitter` (reka), with the real width slider, bundled by vite with
 * `@nuxt/ui/vite` (`./live/layout-box.entry.ts`). Drags go through `page.mouse`, taps through
 * `page.touchscreen`; every `update:modelValue` is recorded and fed back as the v-model.
 *
 * Waits are 700 ms: past the 600 ms start window and the 400 ms width / add windows.
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry, drawn } from './live/harness'
import { pointsOf } from '../../utils/layout-sizes'
import { resolveLayoutAtWidth, prepareTiers, toEditorBands } from '../../utils/layout-responsive'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/layout-box.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const BOX = 356
const FRAME = '[data-testid="layout-frame"]'
const CLIP = '[data-testid="layout-clip"]'

const leaf = (blockId: string, defaultSize?: number): LayoutNode => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
function sizesAt(tree: LayoutTree, w: number): number[] {
  const root = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), w).root
  return root.type === 'split' ? root.children.map(c => c.defaultSize ?? 100 / root.children.length) : []
}

/** A touch phone page with a `BOX` px wide column, running the box. */
async function start(tree: LayoutTree): Promise<{ ctx: BrowserContext, page: Page }> {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: BOX + 40, height: 900 } })
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${bundle.css}</style></head>`
    + `<body><div id="app" style="width:${BOX}px"></div></body></html>`)
  await page.addScriptTag({ content: bundle.js, type: 'module' })
  try {
    await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
  } catch (e) {
    throw new Error(`the live entry did not start: ${errors.join(' | ') || String(e)}`)
  }
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, canvasHeight: '480px' })
  await page.waitForSelector(`${FRAME} [data-testid="editor-pane"]`)
  await page.waitForTimeout(700)
  return { ctx, page }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

/** Open « Tailles » and tap a shortcut (0 = 479 … 3 = 960). */
async function showShortcut(page: Page, i: number) {
  await page.tap('[data-testid="layout-sizes-toggle"]')
  await page.waitForSelector('[data-testid="bp-shortcut"]')
  await page.locator('[data-testid="bp-shortcut"]').nth(i).tap()
  await page.waitForTimeout(700)
}

describe('page editor box: a wider width scaled into a phone column (#5628)', () => {
  // covers: T7
  it('T7 — 960 in 356 px: the frame fits, a drag lands under the finger, a tap selects, the box never scrolls', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: { type: 'split', direction: 'vertical', children: [leaf('a', 50), leaf('b', 50)] } }
    const { ctx, page } = await start(tree)
    try {
      expect(await page.textContent('[data-testid="layout-width-text"]')).toBe('layout.block.widthOwn')
      await showShortcut(page, 3)
      expect(await page.textContent('[data-testid="layout-width-text"]')).toBe('layout.block.widthShown · layout.block.widthScaled')

      // The frame is 960 CSS px wide, scaled to fit the column.
      const frame = (await page.locator(FRAME).boundingBox())!
      const clip = (await page.locator(CLIP).boundingBox())!
      expect(await page.locator(FRAME).evaluate(el => (el as HTMLElement).offsetWidth)).toBe(960)
      expect(frame.width).toBeLessThanOrEqual(BOX + 0.5)
      expect(frame.width).toBeGreaterThan(BOX * 0.9)
      expect(clip.width).toBeLessThanOrEqual(BOX + 0.5)
      expect(Math.abs(clip.height - frame.height)).toBeLessThan(1)

      // Drag the handle to 30 % of the group: the line lands within 2 % of the finger.
      const group = (await page.locator(`${FRAME} [data-panel-group]`).first().boundingBox())!
      const handle = (await page.locator(`${FRAME} [data-panel-group] > [data-slot="handle"]`).first().boundingBox())!
      const x = handle.x + handle.width / 2
      const targetY = group.y + group.height * 0.3
      await page.mouse.move(x, handle.y + handle.height / 2)
      await page.mouse.down()
      for (let k = 1; k <= 4; k++) {
        await page.mouse.move(x, handle.y + handle.height / 2 + ((targetY - handle.y - handle.height / 2) * k) / 4)
        await page.waitForTimeout(30)
      }
      await page.mouse.up()
      await page.waitForTimeout(100)
      const d = await drawn(page, FRAME)
      expect(Math.abs(d[0]! - 30)).toBeLessThanOrEqual(2)
      const out = await emitted(page)
      expect(out.length).toBeGreaterThan(0)
      const last = out.at(-1)!
      expect(Math.abs(sizesAt(last, 960)[0]! - 30)).toBeLessThanOrEqual(2)
      // At 960 a drag changes the base: no point.
      expect(pointsOf(last)).toEqual([])

      // A tap on the lower block selects it, and the box does not scroll to it.
      const lower = (await page.locator(`${FRAME} [data-testid="editor-pane"][data-path="1"]`).boundingBox())!
      await page.touchscreen.tap(lower.x + lower.width / 2, lower.y + lower.height / 2)
      await page.waitForTimeout(200)
      expect(await page.locator(`${FRAME} [data-testid="editor-pane"][data-path="1"]`).getAttribute('class')).toContain('ring-primary')
      expect(await page.locator(CLIP).evaluate(el => el.scrollTop)).toBe(0)
      expect(await page.locator(FRAME).evaluate(el => el.scrollTop)).toBe(0)
    }
    finally { await ctx.close() }
  }, 90_000)

  // covers: T5
  it('T5 — adding « Calendar » (520 px) next to « Bookings chart » (280 px) at 850 makes no point', async () => {
    const { ctx, page } = await start({ renderer: 'panes', root: leaf('chart') })
    try {
      // « Large » (959), then the slider's own arrow keys down to 850.
      await showShortcut(page, 2)
      await page.focus('[role="slider"]')
      for (let k = 0; k < 109; k++) await page.keyboard.press('ArrowLeft')
      await page.waitForTimeout(700)
      expect(await page.textContent('[data-testid="layout-width-text"]')).toContain('layout.block.widthShown')
      expect(await page.locator(FRAME).evaluate(el => (el as HTMLElement).offsetWidth)).toBe(850)

      expect(await page.evaluate(() => (window as any).__t.add('cal'))).toBe(true)
      await page.waitForSelector(`${FRAME} [data-block-id="cal"]`)
      await page.waitForTimeout(1000)
      const out = await emitted(page)
      expect(out.length).toBeGreaterThan(0)
      for (const t of out) expect(pointsOf(t)).toEqual([])
      // Side by side at 850, and the splitter really adjusted for « Calendar ».
      expect((await drawn(page, FRAME)).length).toBe(2)
    }
    finally { await ctx.close() }
  }, 90_000)
})
