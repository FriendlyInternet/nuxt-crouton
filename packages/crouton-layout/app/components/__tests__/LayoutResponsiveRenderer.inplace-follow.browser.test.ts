// @vitest-environment node
/**
 * #5627 guard — folded IN PLACE, the splitter does not follow: `PaneCollapseSync` alone moves
 * a folded pane, so new sizes from outside leave it folded and thin, and nothing is emitted.
 *
 * LIVE harness (`./live/harness.ts`): the real `LayoutResponsiveRenderer` → `LayoutRenderer`
 * → Nuxt UI `USplitter` (reka), bundled by vite with `@nuxt/ui/vite`, in real Chrome.
 * This passes on main too (it guards the fix, it is not one of the ticket's T cases).
 *
 * No skip: if Chrome cannot launch, this test fails.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry, openPage, drawn } from './live/harness'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/responsive-inplace.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const tree = (sizes: number[]): LayoutTree => ({
  renderer: 'panes',
  root: {
    type: 'split',
    direction: 'horizontal',
    children: sizes.map((s, i) => ({ type: 'leaf', blockId: ['a', 'b', 'c'][i]!, defaultSize: s }))
  },
  breakpoints: [{ minWidth: 0, collapsed: ['b'], collapseStyle: 'spring-drawer' }]
})

describe('in-place fold: the follow stays off (#5627)', () => {
  // covers: G2
  it('G2 — new sizes from outside leave the folded pane thin, and send no layout-change', async () => {
    const page = await openPage(browser, bundle, { width: 1200, height: 600 })
    await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree: tree([40, 30, 30]), width: 1200 })
    await page.waitForSelector('[data-panel-group]')
    await page.waitForTimeout(900)
    const before = await drawn(page)
    expect(before).toHaveLength(3)
    expect(before[1]!).toBeLessThan(10)
    const emittedBefore = await page.evaluate(() => (window as any).__t.emitted.length)
    await page.evaluate(t => (window as any).__t.setModel(t), tree([20, 40, 40]))
    await page.waitForTimeout(900)
    const after = await drawn(page)
    expect(after).toHaveLength(3)
    expect(after[1]!).toBeLessThan(10)
    expect(await page.evaluate(() => (window as any).__t.emitted.length)).toBe(emittedBefore)
    await page.close()
  }, 60_000)
})
