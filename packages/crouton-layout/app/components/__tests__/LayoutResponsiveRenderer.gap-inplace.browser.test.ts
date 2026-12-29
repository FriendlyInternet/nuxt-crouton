// @vitest-environment node
/**
 * #5851 T12 — folded IN PLACE at a given width (« Aperçu » with a saved in-place style and no
 * buttons), the box still has its edge space exactly once: the first panel's left edge, the
 * last panel's right edge and the top sit one gap inside the host, and the splitter group is
 * the box minus two gaps. With `:root{--ui-layout-gap:24px}` they sit 24 px in.
 *
 * LIVE harness (`./live/harness.ts`): the real `LayoutResponsiveRenderer` → `LayoutRenderer` →
 * Nuxt UI `USplitter` (reka), `./live/responsive-inplace.entry.ts`. Between panels the gap is
 * the splitter's own one-gap-wide handle (step 11b, `LayoutRenderer.handle-gap.browser.test.ts`);
 * only the edge is checked here.
 * No skip: if Chrome cannot launch, this test fails.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser } from 'playwright-core'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry, openPage } from './live/harness'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/responsive-inplace.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const WIDTH = 1200
const TREE: LayoutTree = {
  renderer: 'panes',
  root: {
    type: 'split',
    direction: 'horizontal',
    children: [40, 30, 30].map((s, i) => ({ type: 'leaf', blockId: ['a', 'b', 'c'][i]!, defaultSize: s })),
  },
  breakpoints: [{ minWidth: 0, collapsed: ['b'], collapseStyle: 'spring-drawer' }],
}

describe('T12 — in-place collapse at a given width is padded once (#5851)', () => {
  for (const gap of [12, 24]) {
    it(`gap ${gap}: the panels sit ${gap} px inside the host; the group is the box minus two gaps`, async () => {
      const page = await openPage(browser, { js: bundle.js, css: gap === 12 ? bundle.css : `${bundle.css}:root{--ui-layout-gap:${gap}px}` }, { width: WIDTH, height: 600 })
      try {
        await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree: TREE, width: WIDTH })
        await page.waitForSelector('[data-panel-group]')
        await page.waitForTimeout(900)
        const s = await page.evaluate(() => {
          const host = document.querySelector('#app')!.firstElementChild!.getBoundingClientRect()
          const g = document.querySelector('[data-panel-group]')!
          const gr = g.getBoundingClientRect()
          const panels = Array.from(g.querySelectorAll(':scope > [data-panel]')).map(p => p.getBoundingClientRect())
          return {
            host: { x: host.x, y: host.y, w: host.width },
            group: { x: gr.x, y: gr.y, w: gr.width },
            first: panels[0]!.x,
            lastRight: panels.at(-1)!.right,
            top: panels[0]!.y,
            count: panels.length,
          }
        })
        expect(s.host.w).toBe(WIDTH)
        expect(s.count).toBe(3)
        expect(Math.abs(s.first - s.host.x - gap), 'first panel left').toBeLessThanOrEqual(1)
        expect(Math.abs(s.host.x + s.host.w - s.lastRight - gap), 'last panel right').toBeLessThanOrEqual(1)
        expect(Math.abs(s.top - s.host.y - gap), 'top').toBeLessThanOrEqual(1)
        // Exactly once: the group is the box minus the two edges, not minus four.
        expect(Math.abs(s.group.w - (WIDTH - 2 * gap)), 'group width').toBeLessThanOrEqual(1)
      }
      finally { await page.close() }
    }, 60_000)
  }
})
