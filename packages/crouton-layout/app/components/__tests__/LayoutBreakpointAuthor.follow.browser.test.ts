// @vitest-environment node
/**
 * #5627 — the full-screen editor's line sits where the shown width says, and only the user
 * moving it is an edit.
 *
 * LIVE harness (`./live/harness.ts`): the real `LayoutBreakpointAuthor` → real
 * `LayoutResponsiveRenderer` → `LayoutRenderer` → Nuxt UI `USplitter` (reka), bundled by
 * vite with `@nuxt/ui/vite` and running in real Chrome. The drawn split is read from the
 * panels in the page; drags go through `page.mouse`; every `update:modelValue` is recorded,
 * so a test can assert "zero", not only "the last one is right".
 *
 * Waits are 700 ms: past the author's 600 ms start window and its 400 ms width window.
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry, openPage, drawn, dragHandle, near } from './live/harness'
import { editAtWidth } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'
import { resolveLayoutAtWidth, prepareTiers, toEditorBands } from '../../utils/layout-responsive'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/author.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const leaf = (blockId: string, defaultSize: number): LayoutNode => ({ type: 'leaf', blockId, defaultSize })
const row = (direction: 'horizontal' | 'vertical', sizes: number[], ids = ['a', 'b', 'c']): LayoutTree => ({
  renderer: 'panes',
  root: { type: 'split', direction, children: sizes.map((s, i) => leaf(ids[i]!, s)) }
})
/** The tree with a point at `w` whose root sizes are `sizes` (and optional folds). */
const withPoint = (tree: LayoutTree, w: number, sizes: number[], collapsed?: string[]): LayoutTree =>
  editAtWidth(tree, w, v => ({ ...v, root: applySizes(v.root, [], sizes), ...(collapsed ? { collapsed } : {}) }))

/** The root sizes a tree resolves to at width `w`. */
function sizesAt(tree: LayoutTree, w: number): number[] {
  const root = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), w).root
  return root.type === 'split' ? root.children.map(c => c.defaultSize ?? 100 / root.children.length) : []
}

const FRAME = '[data-testid="bp-stage"]'

async function start(tree: LayoutTree, initialWidth: number): Promise<Page> {
  const page = await openPage(browser, bundle)
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, initialWidth })
  await page.waitForSelector(`${FRAME} [data-panel-group]`)
  await page.waitForTimeout(700)
  return page
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

describe('full-screen editor: the splitter follows the shown sizes (#5627)', () => {
  // covers: T1
  it('T1 — blocks under each other: going to 479 draws the point\'s 30/70, with zero edits', async () => {
    const tree = withPoint(row('vertical', [60, 40]), 479, [30, 70])
    const page = await start(tree, 1280)
    expect(near(await drawn(page, FRAME), [60, 40])).toBe(true)
    await page.click('[data-testid="bp-shortcut"]:first-child')
    await page.waitForTimeout(700)
    expect(await page.textContent('[data-testid="bp-width"]')).toBe('479px')
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [30, 70]))
    expect(await emitted(page)).toEqual([])
    await page.close()
  }, 60_000)

  // covers: T2
  it('T2 — side by side: « Supprimer ce point » at 850 draws the base 60/40; only the removal is emitted', async () => {
    const tree = withPoint(row('horizontal', [60, 40]), 850, [45, 55])
    const page = await start(tree, 850)
    expect(near(await drawn(page, FRAME), [45, 55])).toBe(true)
    await page.click('[data-testid="bp-remove-point"]')
    await page.waitForTimeout(700)
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [60, 40]))
    const out = await emitted(page)
    expect(out).toHaveLength(1)
    expect(out[0]!.breakpoints ?? []).toEqual([])
    await page.close()
  }, 60_000)

  // covers: T2
  it('T2 — three in a row: removing the 850 point draws 40/30/30, and nothing 40/20/40 is emitted', async () => {
    const tree = withPoint(row('horizontal', [40, 30, 30]), 850, [30, 30, 40])
    const page = await start(tree, 850)
    expect(near(await drawn(page, FRAME), [30, 30, 40])).toBe(true)
    await page.click('[data-testid="bp-remove-point"]')
    await page.waitForTimeout(700)
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [40, 30, 30]))
    const out = await emitted(page)
    expect(out).toHaveLength(1)
    expect(sizesAt(out[0]!, 850)).toEqual([40, 30, 30])
    await page.close()
  }, 60_000)

  // covers: T3
  it('T3 — a change from outside: a new modelValue at 40/30/30 is drawn with zero edits', async () => {
    const page = await start(row('horizontal', [30, 30, 40]), 1280)
    expect(near(await drawn(page, FRAME), [30, 30, 40])).toBe(true)
    await page.evaluate(t => (window as any).__t.setModel(t), row('horizontal', [40, 30, 30]))
    await page.waitForTimeout(300)
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [40, 30, 30]))
    expect(await emitted(page)).toEqual([])
    await page.close()
  }, 60_000)

  // covers: T4
  it('T4 — after the removal, a +1 % drag saves about 61/39, not 45.9/54.1', async () => {
    const tree = withPoint(row('horizontal', [60, 40]), 850, [45, 55])
    const page = await start(tree, 850)
    await page.click('[data-testid="bp-remove-point"]')
    await page.waitForTimeout(700)
    await dragHandle(page, 0, 1, { sel: FRAME })
    await page.waitForTimeout(100)
    const out = await emitted(page)
    expect(out.length).toBeGreaterThan(1)
    expect(sizesAt(out[out.length - 1]!, 850)).toSatisfy((s: number[]) => near(s, [61, 39], 1))
    await page.close()
  }, 60_000)

  // covers: T7
  it('T7 — the middle block folded at 850 with its own widths: removing the point draws all three at the base widths', async () => {
    const tree = withPoint(row('horizontal', [40, 30, 30]), 850, [25, 30, 45], ['b'])
    const page = await start(tree, 850)
    expect(await drawn(page, FRAME)).toHaveLength(2)
    await page.click('[data-testid="bp-remove-point"]')
    await page.waitForTimeout(700)
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [40, 30, 30]))
    expect(await emitted(page)).toHaveLength(1)
    await page.close()
  }, 60_000)

  // covers: T7
  it('T7 — the middle block folded in the base: it stays a side tab and the other two get the base widths scaled to 100', async () => {
    const base = editAtWidth(row('horizontal', [40, 30, 30]), 1280, v => ({ ...v, collapsed: ['b'] }))
    const tree = withPoint(base, 850, [20, 30, 50])
    const page = await start(tree, 850)
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [28.6, 71.4]))
    await page.click('[data-testid="bp-remove-point"]')
    await page.waitForTimeout(700)
    expect(await drawn(page, FRAME)).toSatisfy((d: number[]) => near(d, [57.1, 42.9]))
    expect(await emitted(page)).toHaveLength(1)
    await page.close()
  }, 60_000)

  // covers: G1
  it('G1 — during a drag the line stays with the pointer; the sizes coming back do not move it, one edit per move', async () => {
    const page = await start(row('horizontal', [50, 50]), 1280)
    const before = await drawn(page, FRAME)
    await dragHandle(page, 0, 6, { sel: FRAME, steps: 3 })
    await page.waitForTimeout(300)
    const after = await drawn(page, FRAME)
    expect(after).toSatisfy((d: number[]) => near(d, [before[0]! + 6, before[1]! - 6], 1))
    const out = await emitted(page)
    expect(out).toHaveLength(3)
    expect(sizesAt(out[2]!, 1280)).toSatisfy((s: number[]) => near(s, after, 0.5))
    await page.close()
  }, 60_000)
})
