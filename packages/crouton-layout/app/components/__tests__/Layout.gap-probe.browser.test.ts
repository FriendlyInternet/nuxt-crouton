// @vitest-environment node
/**
 * #5851 T6 — after mount, the gap is read from what the browser worked out, not taken as 12:
 * with `--ui-layout-gap` set on an ancestor of the frame to 8 and to 24 px, the page editor's
 * probe reads 8 / 24, « Aperçu »'s padded wrapper reads the same, the first block's left edge
 * sits that far inside the frame, and the two side-by-side widths add up to box − 2·gap − gap.
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → « Aperçu » through the real
 * `LayoutResponsiveRenderer` → `LayoutRenderer` (`./live/layout-box.entry.ts`, `preview`).
 * No skip: if Chrome cannot launch, this test fails.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser } from 'playwright-core'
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
const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId, defaultSize: 50 })
const TREE: LayoutTree = { renderer: 'panes', root: { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('b')] } }

describe('T6 — the gap read after mount is the one in use (#5851)', () => {
  for (const gap of [8, 24]) {
    it(`--ui-layout-gap: ${gap}px on an ancestor of the frame → ${gap}, not 12`, async () => {
      const ctx = await browser.newContext({ viewport: { width: BOX + 40, height: 900 } })
      const page = await ctx.newPage()
      try {
        await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${bundle.css}</style>`
          + `<style>#app{--ui-layout-gap:${gap}px}</style></head><body><div id="app" style="width:${BOX}px"></div></body></html>`)
        await page.addScriptTag({ content: bundle.js, type: 'module' })
        await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
        await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree: TREE, canvasHeight: '480px', preview: true })
        await page.waitForSelector('[data-testid="layout-frame"] [data-testid="editor-pane"]')
        await page.waitForTimeout(500)

        // The editor's probe (inside the frame) reads the gap in use.
        const probe = await page.locator('[data-testid="layout-gap-probe"]').evaluate(e => getComputedStyle(e).paddingLeft)
        expect(probe).toBe(`${gap}px`)

        // « Aperçu »: its padded wrapper, the first block's edge and the shared widths follow.
        await page.evaluate(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'layout.block.preview')
          ;(b as HTMLButtonElement).click()
        })
        await page.waitForSelector('[data-testid="layout-frame"] .test-block')
        await page.waitForTimeout(500)
        const seen = await page.evaluate(() => {
          const frame = document.querySelector('[data-testid="layout-frame"]')!
          const f = frame.getBoundingClientRect()
          const blocks = Array.from(frame.querySelectorAll('.test-block')).map((e) => {
            const r = e.getBoundingClientRect()
            return { x: r.x - f.x, y: r.y - f.y, w: r.width }
          })
          const wrapper = blocks.length ? frame.querySelector('.test-block')!.closest('[class*="p-(--ui-layout-gap)"]') : null
          return { frameW: f.width, blocks, wrapperPad: wrapper ? getComputedStyle(wrapper).paddingLeft : null }
        })
        expect(seen.frameW).toBe(BOX)
        expect(seen.wrapperPad).toBe(`${gap}px`)
        expect(seen.blocks).toHaveLength(2)
        expect(Math.abs(seen.blocks[0]!.x - gap)).toBeLessThanOrEqual(1)
        expect(Math.abs(seen.blocks[0]!.y - gap)).toBeLessThanOrEqual(1)
        expect(Math.abs(seen.blocks[0]!.w + seen.blocks[1]!.w - (BOX - 2 * gap - gap))).toBeLessThanOrEqual(1)
      }
      finally { await ctx.close() }
    }, 90_000)
  }
})
