// @vitest-environment node
/**
 * Step 11b of #3955 (#5921) T2 + T4 — in the PAGE editor the line you drag takes the same space
 * as the layout gap, so every pane sits where « Aperçu » (the page) puts it.
 *
 *  - T2: at a 1000 px box with `--ui-layout-gap` at 12 and 24, for two blocks, a row over a block
 *    and a row with a button, every editor pane has « Aperçu »'s left and width (±1 px, relative
 *    to the frame); the button pane is as wide as its button and the panes share the rest.
 *    Opening the box saves nothing.
 *  - T4 (here): every handle box is one gap thick with a centred 4 px `::after` line. Dragged to
 *    the end, « Bookings chart » (280) stops at 280 − one gap and « Calendar » (520) at 520 − one
 *    gap; the saved sizes are what is drawn, and « Largeur »'s least / most for the chart are
 *    where those drags stop (±1 %, a row without a button).
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → `LayoutEditorPane` → Nuxt UI
 * `USplitter` (reka), the real settings sheet, and « Aperçu » through the real
 * `LayoutResponsiveRenderer` (`./live/layout-box.entry.ts` with `settings` and `preview`).
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry } from './live/harness'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/layout-box.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const BOX = 1000
const FRAME = '[data-testid="layout-frame"]'
const FIELD = '[data-testid="width-share"]'

const leaf = (blockId: string, defaultSize?: number, id?: string): LayoutNode =>
  ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}), ...(id ? { id } : {}) })
const row = (children: LayoutNode[], defaultSize?: number): LayoutNode =>
  ({ type: 'split', direction: 'horizontal', children, ...(defaultSize != null ? { defaultSize } : {}) })
const col = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })

/** A mouse page with a `BOX` px column running the box (« Aperçu » real), the gap at `gap`. */
async function start(tree: LayoutTree, gap: number): Promise<{ ctx: BrowserContext, page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: BOX + 40, height: 900 } })
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  const css = gap === 12 ? '' : `:root{--ui-layout-gap:${gap}px}`
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${bundle.css}</style><style>${css}</style></head>`
    + `<body><div id="app" style="width:${BOX}px"></div></body></html>`)
  await page.addScriptTag({ content: bundle.js, type: 'module' })
  try {
    await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
  } catch (e) {
    throw new Error(`the live entry did not start: ${errors.join(' | ') || String(e)}`)
  }
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree, canvasHeight: '480px', settings: true, preview: true })
  await page.waitForSelector(`${FRAME} [data-testid="editor-pane"]`)
  await page.waitForTimeout(900)
  return { ctx, page }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

/** Click the toolbar's « Aperçu » / « Modifier » toggle. */
async function togglePreview(page: Page) {
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => /layout\.block\.(?:preview|edit)$/.test(x.textContent?.trim() ?? ''))
    ;(b as HTMLButtonElement).click()
  })
  await page.waitForTimeout(600)
}

interface R { x: number, y: number, w: number, h: number }
interface Drawn { panes: R[], buttons: R[], buttonPanes: R[] }

/** What the frame shows, relative to the frame: editor leaf panes (or « Aperçu » blocks) and buttons. */
function drawnIn(page: Page, preview: boolean): Promise<Drawn> {
  return page.evaluate((pv) => {
    const frame = document.querySelector('[data-testid="layout-frame"]')!
    const f = frame.getBoundingClientRect()
    const rel = (e: Element) => {
      const r = e.getBoundingClientRect()
      return { x: r.x - f.x, y: r.y - f.y, w: r.width, h: r.height }
    }
    const shown = (e: Element) => e.getBoundingClientRect().width > 0
    const panes = pv
      ? Array.from(frame.querySelectorAll('.test-block'))
      : Array.from(frame.querySelectorAll('[data-testid="editor-pane"][data-block-id]:not([data-shown-as="button"])'))
    return {
      panes: panes.filter(shown).map(rel),
      buttons: Array.from(frame.querySelectorAll('[data-crouton-button] button')).filter(shown).map(rel),
      buttonPanes: Array.from(frame.querySelectorAll('[data-shown-as="button"]')).filter(shown).map(rel),
    }
  }, preview)
}

/** Every handle in the frame: thickness and its `::after` line. */
function handles(page: Page) {
  return page.locator(`${FRAME} [data-slot="handle"]`).evaluateAll(hs => hs.map((h) => {
    const r = h.getBoundingClientRect()
    const a = getComputedStyle(h, '::after')
    return {
      vertical: h.closest('[data-panel-group]')!.getAttribute('data-orientation') === 'vertical',
      w: r.width,
      h: r.height,
      after: { position: a.position, w: a.width, h: a.height, left: a.left, top: a.top, translate: a.translate },
    }
  }))
}

const near = (a: number, b: number, what: string, tol = 1) => expect(Math.abs(a - b), `${what}: ${a} vs ${b}`).toBeLessThanOrEqual(tol)

const CASES: { name: string, tree: () => LayoutTree, panes: number, buttons: number }[] = [
  { name: 'two blocks', tree: () => ({ renderer: 'panes', root: row([leaf('a', 60), leaf('b', 40)]) }), panes: 2, buttons: 0 },
  { name: 'a row over a block', tree: () => ({ renderer: 'panes', root: col([row([leaf('a', 50), leaf('b', 50)], 50), leaf('chart', 50)]) }), panes: 3, buttons: 0 },
  {
    name: 'a row with a button',
    tree: () => ({ renderer: 'panes', root: row([leaf('a', 50), leaf('b', 25, 'p1'), leaf('chart', 25)]), breakpoints: [{ minWidth: 0, buttons: ['p1'] }] }),
    panes: 2,
    buttons: 1,
  },
]

type Handle = Awaited<ReturnType<typeof handles>>[number]

/** Per orientation: the handle's thickness, the line's thickness and offset, and its translate. */
const AXIS = {
  horizontal: { box: (h: Handle) => h.w, line: (h: Handle) => h.after.w, at: (h: Handle) => h.after.left, translate: /^(-50%|-2px)( 0px)?$/ },
  vertical: { box: (h: Handle) => h.h, line: (h: Handle) => h.after.h, at: (h: Handle) => h.after.top, translate: /^0px (-50%|-2px)$/ },
}

/** T4: one gap thick, a centred 4 px line. */
function expectEditorHandle(h: Handle, gap: number) {
  const axis = AXIS[h.vertical ? 'vertical' : 'horizontal']
  near(axis.box(h), gap, 'handle thickness', 0.5)
  expect(h.after.position).toBe('absolute')
  expect(axis.line(h)).toBe('4px')
  near(Number.parseFloat(axis.at(h)), gap / 2, 'line centred', 0.5)
  expect(h.after.translate).toMatch(axis.translate)
}

/** « Aperçu »'s panes have the editor's lefts, tops and widths (±1 px). */
function expectSamePanes(ed: Drawn, pv: Drawn) {
  pv.panes.forEach((p, i) => {
    near(ed.panes[i]!.x, p.x, `pane ${i} left`)
    near(ed.panes[i]!.y, p.y, `pane ${i} top`)
    near(ed.panes[i]!.w, p.w, `pane ${i} width`)
  })
}

/** One case at one gap: « Aperçu »'s places, one-gap handles, nothing saved. */
async function checkCase(gap: number, c: typeof CASES[number]) {
  const { ctx, page } = await start(c.tree(), gap)
  try {
    const ed = await drawnIn(page, false)
    expect(ed.panes).toHaveLength(c.panes)
    expect(ed.buttons).toHaveLength(c.buttons)
    // A button pane is as wide as its button.
    ed.buttonPanes.forEach((bp, i) => near(bp.w, ed.buttons[i]!.w, `button pane ${i} as wide as its button`))
    const hs = await handles(page)
    expect(hs.length).toBeGreaterThan(0)
    hs.forEach(h => expectEditorHandle(h, gap))
    await togglePreview(page)
    const pv = await drawnIn(page, true)
    expect(pv.panes).toHaveLength(c.panes)
    expectSamePanes(ed, pv)
    expect(await emitted(page)).toEqual([])
  }
  finally { await ctx.close() }
}

describe('T2 — the page editor draws every pane where « Aperçu » does (step 11b)', () => {
  for (const gap of [12, 24]) {
    for (const c of CASES) {
      it(`gap ${gap}, ${c.name}: « Aperçu »'s lefts and widths; one-gap handles with a 4 px line; nothing saved`, () => checkCase(gap, c), 90_000)
    }
  }
})

/** The root sizes a saved tree resolves to at `w`. */
function sizesAt(t: LayoutTree, w: number): number[] {
  const root = resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w).root
  return root.type === 'split' ? root.children.map(c => c.defaultSize ?? 100 / root.children.length) : []
}

/** Drag the root row's line to `x` px from the group's left; returns the drawn panel widths. */
async function dragTo(page: Page, x: number): Promise<number[]> {
  const group = page.locator(`${FRAME} [data-panel-group]`).first()
  const g = (await group.boundingBox())!
  const h = (await group.locator(':scope > [data-slot="handle"]').first().boundingBox())!
  const [hx, y] = [h.x + h.width / 2, h.y + h.height / 2]
  await page.mouse.move(hx, y)
  await page.mouse.down()
  for (let k = 1; k <= 12; k++) {
    await page.mouse.move(hx + ((g.x + x - hx) * k) / 12, y)
    await page.waitForTimeout(20)
  }
  await page.mouse.up()
  await page.waitForTimeout(900)
  return group.evaluate(el => Array.from(el.querySelectorAll(':scope > [data-panel]'), p => p.getBoundingClientRect().width))
}

/** Select the chart pane and read « Largeur »'s least and most. */
async function chartRange(page: Page): Promise<{ least: number, most: number }> {
  const c = (await page.locator(`${FRAME} [data-testid="editor-pane"][data-block-id="chart"]`).boundingBox())!
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2)
  await page.waitForSelector(FIELD)
  await page.waitForTimeout(400)
  return {
    least: Number(await page.locator(FIELD).getAttribute('aria-valuemin')),
    most: Number(await page.locator(FIELD).getAttribute('aria-valuemax')),
  }
}

describe('T4 — the page editor: dragged to the end, and « Largeur » agrees (step 11b)', () => {
  for (const gap of [12, 24]) {
    it(`gap ${gap}: « Calendar » | « Bookings chart » stop at their least widths minus one gap; « Largeur » least / most are those stops`, async () => {
      const { ctx, page } = await start({ renderer: 'panes', root: row([leaf('cal', 60), leaf('chart', 40)]) }, gap)
      try {
        expect(await emitted(page)).toEqual([])
        const group = (await page.locator(`${FRAME} [data-panel-group]`).first().boundingBox())!
        const panels = group.width - gap

        // To the right, a little past where the chart stops (not far enough to fold it).
        const right = await dragTo(page, group.width - (280 - gap) - gap / 2 + 30)
        near(right[1]!, 280 - gap, 'the chart stops at 280 − one gap', 2)
        let saved = sizesAt((await emitted(page)).at(-1)!, BOX)
        near(saved[1]!, (right[1]! * 100) / (right[0]! + right[1]!), 'saved = drawn (chart)')

        // To the left, a little past where « Calendar » stops.
        const left = await dragTo(page, (520 - gap) + gap / 2 - 30)
        near(left[0]!, 520 - gap, '« Calendar » stops at 520 − one gap', 2)
        saved = sizesAt((await emitted(page)).at(-1)!, BOX)
        near(saved[0]!, (left[0]! * 100) / (left[0]! + left[1]!), 'saved = drawn (calendar)')

        // « Largeur » (read last: its sheet covers the right of the box) agrees with both stops.
        const { least, most } = await chartRange(page)
        near(least, (right[1]! * 100) / panels, '« Largeur » least = where the drag stops')
        near(most, (left[1]! * 100) / panels, '« Largeur » most = where the drag stops')
      }
      finally { await ctx.close() }
    }, 120_000)
  }
})
