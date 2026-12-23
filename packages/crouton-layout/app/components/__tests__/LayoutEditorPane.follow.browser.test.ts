// @vitest-environment node
/**
 * #5627 — the page editor's pane follows a new `node` without writing it back.
 *
 * LIVE harness (`./live/harness.ts`): the real `LayoutEditorPane` with the Nuxt UI
 * `USplitter` (reka), bundled by vite with `@nuxt/ui/vite` and running in real Chrome, under a
 * stub editor at `LAYOUT_EDIT_KEY` that records every `editor.resize` call — so a test can
 * assert "zero", not only "the last one is right".
 *
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { buildEntry, openPage, drawn, near } from './live/harness'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/editor-pane.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const split = (sizes: number[]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: sizes.map((s, i) => ({ type: 'leaf', blockId: ['a', 'b', 'c'][i]!, defaultSize: s }))
})

async function start(node: LayoutNode): Promise<Page> {
  const page = await openPage(browser, bundle, { width: 1200, height: 600 })
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { node })
  await page.waitForSelector('[data-panel-group]')
  await page.waitForTimeout(300)
  return page
}
const resizes = (page: Page): Promise<{ path: number[], sizes: number[] }[]> =>
  page.evaluate(() => (window as any).__t.resizes)

describe('LayoutEditorPane: the splitter follows a new node (#5627)', () => {
  // covers: T5
  it('T5 — two blocks, a new node 60/40 → 30/70 draws 30/70 and calls editor.resize 0 times', async () => {
    const page = await start(split([60, 40]))
    expect(near(await drawn(page), [60, 40])).toBe(true)
    const before = (await resizes(page)).length
    await page.evaluate(n => (window as any).__t.setNode(n), split([30, 70]))
    await page.waitForTimeout(300)
    expect(await drawn(page)).toSatisfy((d: number[]) => near(d, [30, 70]))
    expect((await resizes(page)).slice(before)).toEqual([])
    await page.close()
  }, 60_000)

  // covers: T6
  it('T6 — three in a row, 30/30/40 → 40/30/30 draws 40/30/30 and calls editor.resize 0 times (none 40/20/40)', async () => {
    const page = await start(split([30, 30, 40]))
    expect(near(await drawn(page), [30, 30, 40])).toBe(true)
    await page.evaluate(n => (window as any).__t.setNode(n), split([40, 30, 30]))
    await page.waitForTimeout(300)
    expect(await drawn(page)).toSatisfy((d: number[]) => near(d, [40, 30, 30]))
    expect(await resizes(page)).toEqual([])
    await page.close()
  }, 60_000)
})
