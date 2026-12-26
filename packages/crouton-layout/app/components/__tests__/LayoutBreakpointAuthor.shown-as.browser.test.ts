// @vitest-environment node
/**
 * #5832 T10 — in the full-screen editor a drag is saved while another block is a button
 * (#5511 was: a drag is lost while a block is folded).
 *
 * LIVE harness (`./live/harness.ts`): the real `LayoutBreakpointAuthor` → real
 * `LayoutResponsiveRenderer` → `LayoutRenderer` → Nuxt UI `USplitter` / `UTabs`, bundled
 * by vite and running in real Chrome. « Button » is chosen by clicking the row's real tab.
 *
 *  - `[a | b]` above `c` at 1280: `c` → « Button », then drag the a|b line: the last emit
 *    has the new widths and `c` is still a button.
 *  - `[a | b | c]` with `b` → « Button »: no splitter handle in the frame, and a drag
 *    attempt emits nothing.
 *
 * Waits are 700 ms: past the author's 600 ms start window and its 400 ms width window.
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry, openPage, near } from './live/harness'
import { isLeafButton, prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/author.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const leaf = (blockId: string, defaultSize: number): LayoutLeaf => ({ type: 'leaf', blockId, id: `p${blockId}`, defaultSize })
const split = (direction: 'horizontal' | 'vertical', children: LayoutNode[]): LayoutNode => ({ type: 'split', direction, children })

const FRAME = '[data-testid="bp-stage"]'
/** The horizontal splitter group in the frame whose panels hold blocks a and b. */
const AB_GROUP = `${FRAME} [data-panel-group][data-orientation="horizontal"]`

async function start(tree: LayoutTree, initialWidth: number): Promise<Page> {
  const page = await openPage(browser, bundle)
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, initialWidth })
  await page.waitForSelector(`${FRAME} [data-panel-group]`)
  await page.waitForTimeout(700)
  return page
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)
/** Click « Button » in the editor row `i` (leaf order). */
async function chooseButton(page: Page, i: number) {
  await page.locator('[data-testid="bp-leaf-row"]').nth(i).getByRole('tab', { name: 'layout.block.shownButton' }).click()
  await page.waitForTimeout(700)
}
/** Panel sizes (percent) of the a|b group, as drawn. */
const drawnAB = (page: Page): Promise<number[]> => page.locator(AB_GROUP).first().evaluate((g) => {
  const sizes = Array.from(g.querySelectorAll(':scope > [data-panel]'), p => p.getBoundingClientRect().width)
  const sum = sizes.reduce((a, b) => a + b, 0)
  return sizes.map(v => Math.round((v / sum) * 1000) / 10)
})
/** Drag the first handle of the a|b group by `dPct` percent of its width. */
async function dragAB(page: Page, dPct: number) {
  const group = page.locator(AB_GROUP).first()
  const g = (await group.boundingBox())!
  const h = (await group.locator(':scope > [data-slot="handle"]').first().boundingBox())!
  const x = h.x + h.width / 2
  const y = h.y + h.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let k = 1; k <= 4; k++) {
    await page.mouse.move(x + (g.width * dPct / 100) * k / 4, y)
    await page.waitForTimeout(30)
  }
  await page.mouse.up()
  await page.waitForTimeout(100)
}
/** The a|b sizes and whether pane `pc` is a button, as the tree resolves at `w`. */
function readAt(tree: LayoutTree, w: number, id: string) {
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), w)
  const l = leavesOf(r.root).find(x => x.id === id)!
  return { ab: abSizes(r.root), button: isLeafButton(l, new Set(r.buttons), new Set(r.collapsed)) }
}
/** Every leaf under `n` (splits only; these fixtures have no nested boxes). */
const leavesOf = (n: LayoutNode): LayoutLeaf[] => (n.type === 'leaf' ? [n] : n.type === 'split' ? n.children.flatMap(leavesOf) : [])
/** The splits under `n`, `n` included. */
const splitsOf = (n: LayoutNode): Extract<LayoutNode, { type: 'split' }>[] =>
  (n.type === 'split' ? [n, ...n.children.flatMap(splitsOf)] : [])
/** The sizes of the a and b leaves in the split that holds `a`. */
function abSizes(root: LayoutNode): number[] {
  const s = splitsOf(root).find(sp => sp.children.some(c => c.type === 'leaf' && c.blockId === 'a'))
  return (s?.children ?? []).filter(c => c.type === 'leaf' && c.blockId !== 'c').map(c => c.defaultSize ?? 0)
}

describe('full-screen editor: a drag is saved while another block is a button (#5832 T10)', () => {
  it('[a | b] above c at 1280: c → « Button », then the a|b drag saves the new widths and c stays a button', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: split('vertical', [split('horizontal', [leaf('a', 50), leaf('b', 50)]), leaf('c', 50)]),
    }
    const page = await start(tree, 1280)
    await chooseButton(page, 2)
    const afterChoice = await emitted(page)
    expect(afterChoice).toHaveLength(1)
    expect(readAt(afterChoice[0]!, 1280, 'pc').button).toBe(true)
    expect(near(await drawnAB(page), [50, 50])).toBe(true)

    await dragAB(page, 10)
    const out = await emitted(page)
    expect(out.length).toBeGreaterThan(1)
    const last = readAt(out.at(-1)!, 1280, 'pc')
    expect(last.button).toBe(true)
    expect(last.ab).toSatisfy((s: number[]) => near(s, [60, 40], 2))
    expect(await drawnAB(page)).toSatisfy((d: number[]) => near(d, [60, 40], 2))
    await page.close()
  }, 60_000)

  it('[a | b | c] with b → « Button »: no splitter handle in the frame and zero emits after a drag attempt', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: split('horizontal', [leaf('a', 40), leaf('b', 30), leaf('c', 30)]) }
    const page = await start(tree, 1280)
    await chooseButton(page, 1)
    const afterChoice = await emitted(page)
    expect(afterChoice).toHaveLength(1)
    expect(readAt(afterChoice[0]!, 1280, 'pb').button).toBe(true)
    expect(await page.locator(`${FRAME} [data-slot="handle"]`).count()).toBe(0)

    // Try to drag where the a|b line used to be: the boundary between the first two blocks.
    const a = (await page.locator(`${FRAME} [data-crouton-pane]`).first().boundingBox())!
    await page.mouse.move(a.x + a.width, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width + 60, a.y + a.height / 2, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(700)
    expect(await emitted(page)).toHaveLength(1)
    await page.close()
  }, 60_000)
})
