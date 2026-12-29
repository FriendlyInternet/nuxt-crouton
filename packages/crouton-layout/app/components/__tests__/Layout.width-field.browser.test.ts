// @vitest-environment node
/**
 * #5763 T5 — « Largeur » in real Chrome with the real Nuxt UI `UInputNumber` (reka-ui number
 * field), at a 1000 px laptop column: clicking into the field and leaving it saves nothing;
 * typing 40 + Enter makes the pane 40 % of the frame with exactly one emit (the blur after
 * adds none); and a narrow size (« Tailles » → 479) sits in the middle of the box's area.
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → real `LayoutEditorPane` →
 * Nuxt UI `USplitter`, with the real settings sheet (`./live/layout-box.entry.ts` mounted with
 * `settings: true`). Every `update:modelValue` is recorded and fed back as the v-model.
 *
 * Waits are 700 ms: past the 600 ms start window and the 400 ms reflow window.
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry } from './live/harness'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/layout-box.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const BOX = 1000
const FRAME = '[data-testid="layout-frame"]'
const CLIP = '[data-testid="layout-clip"]'
const FIELD = '[data-testid="width-share"]'
const pane = (path: string) => `${FRAME} [data-testid="editor-pane"][data-path="${path}"]`

const leaf = (blockId: string, defaultSize?: number): LayoutNode => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
const pairTree = (): LayoutTree => ({ renderer: 'panes', root: { type: 'split', direction: 'horizontal', children: [leaf('a', 50), leaf('b', 50)] } })

/** A mouse page with a `BOX` px wide column running the box, with the real settings sheet. */
async function start(tree: LayoutTree): Promise<{ ctx: BrowserContext, page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: BOX + 40, height: 900 } })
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
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, canvasHeight: '480px', settings: true })
  await page.waitForSelector(`${FRAME} [data-testid="editor-pane"]`)
  await page.waitForTimeout(700)
  return { ctx, page }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

describe('« Largeur » with the real number field (#5763 T5)', () => {
  it('focus and leave saves nothing; 40 + Enter makes the pane 40 % of the frame, one emit', async () => {
    const { ctx, page } = await start(pairTree())
    try {
      // Select the left pane: the settings open on the right.
      const a = (await page.locator(pane('0')).boundingBox())!
      await page.mouse.click(a.x + a.width / 4, a.y + a.height / 2)
      await page.waitForSelector(FIELD)
      await page.waitForTimeout(400)
      expect(await page.locator(FIELD).inputValue()).toBe('50')

      // Click in and Tab out without typing: the field re-sends its value, nothing is saved.
      await page.locator(FIELD).click()
      await page.keyboard.press('Tab')
      await page.waitForTimeout(400)
      expect(await emitted(page)).toHaveLength(0)

      // Type 40 and press Enter: one emit; the line in the box follows.
      await page.locator(FIELD).click()
      await page.locator(FIELD).fill('40')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(700)
      expect(await emitted(page)).toHaveLength(1)
      const frame = (await page.locator(FRAME).boundingBox())!
      const left = (await page.locator(pane('0')).boundingBox())!
      // 40 % of the panels: the row inside the frame's 12 px edge space on both sides (#5851),
      // less the one 12 px handle between them (step 11b).
      expect(Math.abs(left.width - (frame.width - 2 * 12 - 12) * 0.4)).toBeLessThanOrEqual(4)
      expect(await page.locator(FIELD).inputValue()).toBe('40')

      // The blur that follows adds no emit.
      await page.keyboard.press('Tab')
      await page.waitForTimeout(400)
      expect(await emitted(page)).toHaveLength(1)
    }
    finally { await ctx.close() }
  }, 90_000)

  // #5795 T8: a row with a button is drawn with the splitter, so the least is really drawn.
  it('in a row with a button, typing the least gives that pane its smallest width (±4 px)', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'horizontal', children: [leaf('a', 50), leaf('chart', 25), { type: 'leaf', blockId: 'b', id: 'p1', defaultSize: 25 }] },
      breakpoints: [{ minWidth: 0, buttons: ['p1'] }],
    }
    const { ctx, page } = await start(tree)
    try {
      const c = (await page.locator(pane('1')).boundingBox())!
      await page.mouse.click(c.x + c.width / 4, c.y + c.height / 2)
      await page.waitForSelector(FIELD)
      await page.waitForTimeout(400)
      const least = Number(await page.locator(FIELD).getAttribute('aria-valuemin'))
      expect(least).toBeGreaterThanOrEqual(28)
      expect(Number(await page.locator(FIELD).inputValue())).toBeGreaterThan(least)
      await page.locator(FIELD).click()
      await page.locator(FIELD).fill(String(least))
      await page.keyboard.press('Enter')
      await page.waitForTimeout(900)
      expect(await emitted(page)).toHaveLength(1)
      const chart = (await page.locator(pane('1')).boundingBox())!
      // Its smallest width minus one 12 px gap, the page's floor (step 11b).
      expect(Math.abs(chart.width - (280 - 12))).toBeLessThanOrEqual(4)
    }
    finally { await ctx.close() }
  }, 90_000)

  it('« Tailles » → 479: the box sits in the middle of its area', async () => {
    const { ctx, page } = await start(pairTree())
    try {
      await page.click('[data-testid="layout-sizes-toggle"]')
      await page.waitForSelector('[data-testid="bp-shortcut"]')
      await page.locator('[data-testid="bp-shortcut"]').first().click()
      await page.waitForTimeout(700)
      const gaps = await page.locator(CLIP).evaluate((el) => {
        const area = el.parentElement!.getBoundingClientRect()
        const r = el.getBoundingClientRect()
        return { left: r.left - area.left, right: area.right - r.right, width: r.width }
      })
      expect(Math.round(gaps.width)).toBe(479)
      expect(gaps.left).toBeGreaterThan(100)
      expect(Math.abs(gaps.left - gaps.right)).toBeLessThanOrEqual(1)
    }
    finally { await ctx.close() }
  }, 90_000)
})
