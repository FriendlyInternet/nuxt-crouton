// @vitest-environment node
/**
 * #5795 T6 — in real Chrome, opening a layout or changing the width saves nothing, and draws
 * every block at least at its smallest width (a small saved share never folds a block).
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → real `LayoutEditorPane` → Nuxt
 * UI `USplitter` (reka), `./live/layout-box.entry.ts` (« Bookings chart » needs 280 px). Every
 * `update:modelValue` is recorded and fed back as the v-model.
 *
 * - 85/15 at 1000 and 80/20 at 719 open with the chart at about 268 px (its 280 px minus one
 *   gap, the page's own floor — step 11b of #3955), and save nothing;
 * - a layout that already has a button in a row saves nothing in its first 2 s, and its button
 *   pane is as wide as its button (±2 px);
 * - « Tailles » 1000 → 479 → 1000 saves nothing.
 *
 * These already held before #5795; they guard the new minimum-width and constraint rules.
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry } from './live/harness'
import { editAtWidth } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/layout-box.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const FRAME = '[data-testid="layout-frame"]'
const leaf = (blockId: string, defaultSize?: number, id?: string): LayoutNode =>
  ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}), ...(id ? { id } : {}) })
const row = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })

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
  return { ctx, page }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

/** The width (px) of the pane drawing `blockId` in the frame. */
const paneWidth = (page: Page, blockId: string) =>
  page.locator(`${FRAME} [data-testid="editor-pane"][data-block-id="${blockId}"]`).first().evaluate(el => el.getBoundingClientRect().width)

/** Open « Tailles » and click a shortcut (0 = 479, 1 = 719, 2 = 959, 3 = 960). */
async function showShortcut(page: Page, i: number) {
  await page.click('[data-testid="layout-sizes-toggle"]')
  await page.waitForSelector('[data-testid="bp-shortcut"]')
  await page.locator('[data-testid="bp-shortcut"]').nth(i).click()
  await page.waitForTimeout(900)
}

describe('opening and changing the width save nothing (#5795 T6)', () => {
  // Title kept from #5795; the chart's smallest width is now drawn as 280 − one gap (step 11b).
  it('85/15 at 1000 opens with the chart at about 280 px, and saves nothing', async () => {
    const { ctx, page } = await start({ renderer: 'panes', root: row([leaf('a', 85), leaf('chart', 15)]) })
    try {
      await page.waitForTimeout(2000)
      // 280 − one 12 px gap (step 11b): the page's floor.
      expect(Math.abs((await paneWidth(page, 'chart')) - 268)).toBeLessThanOrEqual(4)
      expect(await page.locator(`${FRAME} [data-shown-as="button"]`).count()).toBe(0)
      expect(await emitted(page)).toEqual([])
    }
    finally { await ctx.close() }
  }, 90_000)

  it('80/20 at 719 opens with the chart at about 280 px, and saves nothing', async () => {
    const base: LayoutTree = { renderer: 'panes', root: row([leaf('a', 50), leaf('chart', 50)]) }
    const tree = editAtWidth(base, 719, v => ({ ...v, root: applySizes(v.root, [], [80, 20]) }))
    const { ctx, page } = await start(tree)
    try {
      await page.waitForTimeout(800)
      await showShortcut(page, 1)
      await page.waitForTimeout(1200)
      expect(Math.abs((await paneWidth(page, 'chart')) - 268)).toBeLessThanOrEqual(4)
      expect(await page.locator(`${FRAME} [data-shown-as="button"]`).count()).toBe(0)
      expect(await emitted(page)).toEqual([])
    }
    finally { await ctx.close() }
  }, 90_000)

  it('a layout with a button in a row saves nothing in its first 2 s; the button pane is as wide as its button', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: row([leaf('a', 50), leaf('chart', 50, 'p1')]), breakpoints: [{ minWidth: 0, buttons: ['p1'] }] }
    const { ctx, page } = await start(tree)
    try {
      await page.waitForTimeout(2000)
      expect(await emitted(page)).toEqual([])
      // The row keeps its line.
      expect(await page.locator(`${FRAME} [data-panel-group] > [data-slot="handle"]`).count()).toBe(1)
      const sizes = await page.locator(`${FRAME} [data-panel-group]`).first().evaluate((g) => {
        const panel = g.querySelectorAll(':scope > [data-panel]')[1]!
        const button = panel.querySelector('[data-shown-as="button"]')!
        return { panel: panel.getBoundingClientRect().width, button: button.getBoundingClientRect().width }
      })
      expect(Math.abs(sizes.panel - sizes.button)).toBeLessThanOrEqual(2)
    }
    finally { await ctx.close() }
  }, 90_000)

  it('a buttons-only column in a row is held at its buttons\' own width; nothing is saved', async () => {
    const col: LayoutNode = { type: 'split', direction: 'vertical', defaultSize: 40, children: [leaf('a', 50, 'p1'), leaf('b', 50, 'p2')] }
    const tree: LayoutTree = { renderer: 'panes', root: { type: 'split', direction: 'horizontal', children: [leaf('chart', 60), col] }, breakpoints: [{ minWidth: 0, buttons: ['p1', 'p2'] }] }
    const { ctx, page } = await start(tree)
    try {
      await page.waitForTimeout(2000)
      expect(await emitted(page)).toEqual([])
      const sizes = await page.locator(`${FRAME} [data-panel-group]`).first().evaluate((g) => {
        const panel = g.querySelectorAll(':scope > [data-panel]')[1]!
        // Its buttons sit side by side, as on the page (#5912): the panel is as wide as that row.
        const rects = Array.from(panel.querySelectorAll('[data-shown-as="button"]'), b => b.getBoundingClientRect())
        const span = Math.max(...rects.map(r => r.right)) - Math.min(...rects.map(r => r.left))
        return { panel: panel.getBoundingClientRect().width, span, count: rects.length }
      })
      expect(sizes.count).toBe(2)
      expect(sizes.span).toBeGreaterThan(0)
      expect(Math.abs(sizes.panel - sizes.span)).toBeLessThanOrEqual(2)
    }
    finally { await ctx.close() }
  }, 90_000)

  it('« Tailles » 1000 → 479 → 1000 saves nothing', async () => {
    const { ctx, page } = await start({ renderer: 'panes', root: row([leaf('a', 60), leaf('chart', 40)]) })
    try {
      await page.waitForTimeout(800)
      await showShortcut(page, 0)
      // Close « Tailles »: back to the box's own width.
      await page.click('[data-testid="layout-sizes-toggle"]')
      await page.waitForTimeout(1200)
      expect(await page.locator(FRAME).evaluate(el => (el as HTMLElement).offsetWidth)).toBeGreaterThan(900)
      expect(await emitted(page)).toEqual([])
    }
    finally { await ctx.close() }
  }, 90_000)
})
