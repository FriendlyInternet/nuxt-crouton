// @vitest-environment node
/**
 * #5735 T6 — « Bouton » in a block's settings, in real Chrome: the page editor's box draws
 * the block as a small button in its own place, at a phone column (356 px, the bottom
 * drawer, touch) and at a laptop column (1000 px, the right slideover, mouse).
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → real `LayoutEditorPane` → the
 * real `LayoutBlockButton`, with the real settings sheet and `UTabs`
 * (`./live/layout-box.entry.ts` mounted with `settings: true`). Every `update:modelValue` is
 * recorded and fed back as the v-model.
 *
 * The button is `inert` with no pointer events (#5689), so `elementFromPoint` at its centre
 * lands on its own pane (never on anything drawn over it). Waits are 700 ms: past the 600 ms
 * start window. No skip: if Chrome cannot launch, these tests fail.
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

const FRAME = '[data-testid="layout-frame"]'
const pane = (path: string) => `${FRAME} [data-testid="editor-pane"][data-path="${path}"]`

const leaf = (blockId: string, defaultSize?: number): LayoutNode => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
const split = (direction: 'horizontal' | 'vertical', children: LayoutNode[]): LayoutNode => ({ type: 'split', direction, children })

/** A page with a `box` px wide column running the box; touch below 480. */
async function start(tree: LayoutTree, box: number): Promise<{ ctx: BrowserContext, page: Page, touch: boolean }> {
  const touch = box < 480
  const ctx = await browser.newContext({ hasTouch: touch, isMobile: touch, viewport: { width: box + 40, height: 900 } })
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
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, canvasHeight: '480px', settings: true })
  await page.waitForSelector(`${FRAME} [data-testid="editor-pane"]`)
  await page.waitForTimeout(700)
  return { ctx, page, touch }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

/** Tap (touch) or click a pane at its centre, as a user does. */
async function tapPane(page: Page, touch: boolean, path: string) {
  const b = (await page.locator(pane(path)).boundingBox())!
  if (touch) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
  else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(400)
}
/** Choose « Bloc » / « Bouton » in the open sheet. */
async function choose(page: Page, touch: boolean, which: 'shownBlock' | 'shownButton') {
  const tab = page.locator('[data-testid="shown-as-tabs"] [role="tab"]', { hasText: `layout.block.${which}` })
  await tab.waitFor()
  if (touch) await tab.tap()
  else await tab.click()
  await page.waitForTimeout(400)
}
const activeTab = (page: Page) => page.locator('[data-testid="shown-as-tabs"] [role="tab"][data-state="active"]').textContent()

/** The element at the button's centre sits in the pane at `path` (nothing is drawn over it). */
async function nothingOver(page: Page, path: string): Promise<boolean> {
  return page.evaluate((p) => {
    const btn = document.querySelector(`[data-testid="editor-pane"][data-path="${p}"] [data-crouton-button]`)
    if (!btn) return false
    const r = btn.getBoundingClientRect()
    const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !!el && el.closest('[data-testid="editor-pane"]')?.getAttribute('data-path') === p
  }, path)
}

describe('« Bouton » draws the block as a button in the box (#5735 T6)', () => {
  for (const box of [356, 1000]) {
    it(`at ${box} px: the pane is as big as its button, a tap selects it, the other block gets the room, one emit`, async () => {
      const tree: LayoutTree = { renderer: 'panes', root: split('horizontal', [leaf('a', 50), leaf('b', 50)]) }
      const { ctx, page, touch } = await start(tree, box)
      try {
        const before = (await page.locator(pane('1')).boundingBox())!
        await tapPane(page, touch, '0')
        expect(await activeTab(page)).toBe('layout.block.shownBlock')
        await choose(page, touch, 'shownButton')

        expect(await emitted(page)).toHaveLength(1)
        expect(await page.locator(pane('0')).getAttribute('data-shown-as')).toBe('button')
        expect(await page.locator(`${pane('0')} [data-crouton-button]`).count()).toBe(1)
        const a = (await page.locator(pane('0')).boundingBox())!
        expect(a.width).toBeGreaterThan(0)
        expect(a.height).toBeGreaterThan(0)
        expect(a.height).toBeLessThan(60)
        expect(await nothingOver(page, '0')).toBe(true)
        // The other block gets the room.
        const b = (await page.locator(pane('1')).boundingBox())!
        expect(b.width * b.height).toBeGreaterThan(before.width * before.height)
        // The settings stay open on the same block, now on « Bouton ».
        expect(await activeTab(page)).toBe('layout.block.shownButton')

        // Select the other block, then tap the button: its settings come back.
        await tapPane(page, touch, '1')
        expect(await activeTab(page)).toBe('layout.block.shownBlock')
        await tapPane(page, touch, '0')
        expect(await page.locator(pane('0')).getAttribute('class')).toContain('ring-primary')
        expect(await activeTab(page)).toBe('layout.block.shownButton')
        expect(await emitted(page)).toHaveLength(1)
      }
      finally { await ctx.close() }
    }, 90_000)
  }

  it('two neighbour buttons share one line in the stacked column', async () => {
    // « Calendar » needs 520 px, so at 356 the split is the stacked column.
    const tree: LayoutTree = { renderer: 'panes', root: split('horizontal', [leaf('a', 30), leaf('b', 30), leaf('cal', 40)]) }
    const { ctx, page, touch } = await start(tree, 356)
    try {
      expect(await page.locator(`${FRAME} [data-testid="editor-stack"]`).count()).toBe(1)
      await tapPane(page, touch, '0')
      await choose(page, touch, 'shownButton')
      await tapPane(page, touch, '1')
      await choose(page, touch, 'shownButton')
      expect(await emitted(page)).toHaveLength(2)
      const a = (await page.locator(pane('0')).boundingBox())!
      const b = (await page.locator(pane('1')).boundingBox())!
      expect(Math.abs(a.y - b.y)).toBeLessThan(1)
      expect(b.x).toBeGreaterThan(a.x)
      expect(await page.locator(`${FRAME} [data-testid="editor-button-row"]`).count()).toBe(1)
      // The calendar below grows into the free height.
      const cal = (await page.locator(pane('2')).boundingBox())!
      expect(cal.y).toBeGreaterThan(a.y + a.height - 1)
      expect(cal.height).toBeGreaterThan(288)
    }
    finally { await ctx.close() }
  }, 90_000)

  it('a sub-split of two buttons has no empty height', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: split('vertical', [leaf('a', 60), split('horizontal', [leaf('b', 50), leaf('c', 50)])]) }
    const { ctx, page, touch } = await start(tree, 356)
    try {
      await tapPane(page, touch, '1.0')
      await choose(page, touch, 'shownButton')
      await tapPane(page, touch, '1.1')
      await choose(page, touch, 'shownButton')
      expect(await emitted(page)).toHaveLength(2)
      const b = (await page.locator(pane('1.0')).boundingBox())!
      const c = (await page.locator(pane('1.1')).boundingBox())!
      // As on the page (#5912): in the vertical split the two buttons sit one under the other,
      // one gap apart, same left.
      const gap = await page.evaluate(() => {
        const v = getComputedStyle(document.querySelector('[data-testid="layout-frame"]')!).getPropertyValue('--ui-layout-gap')
        return Number.parseFloat(v) || 12
      })
      expect(Math.abs(b.x - c.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(c.y - (b.y + b.height) - gap)).toBeLessThanOrEqual(1)
      // No empty height: from b's top to c's bottom is just the two buttons and one gap.
      expect(c.y + c.height - b.y).toBeLessThanOrEqual(b.height + c.height + gap + 4)
      // The block above takes the rest of the box.
      const a = (await page.locator(pane('0')).boundingBox())!
      expect(a.height).toBeGreaterThan(300)
    }
    finally { await ctx.close() }
  }, 90_000)
})
