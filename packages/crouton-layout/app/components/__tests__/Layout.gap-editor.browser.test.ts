// @vitest-environment node
/**
 * #5851 T13 + T14 — the page editor follows the page's layout gap.
 *
 *  - T13 « Largeur »: row « Calendar » (520) | « Calendar » (520), first pane selected, with the
 *    gap at 12 (the real `layout-gap.css`) and at 8 (set on an ancestor of the frame, read
 *    through the probe). At a box of 1040 + 2·gap − 1 there is no field and « Aperçu » draws
 *    the panes stacked; at 1040 + 2·gap the field is there and « Aperçu » draws them side by
 *    side. Opening the box at each width saves nothing (no emit after 2 s).
 *  - T14 the editor matches « Aperçu » at 356 px for stacked columns and buttons: (a) `a | b | cal`
 *    with `a` and `b` buttons (a run of two buttons above « Calendar »), (b) `cal | cal` stacked,
 *    (c) a vertical split over a row of two buttons. Every editor pane and button has
 *    « Aperçu »'s left and width (±1, relative to the frame); the first item is one gap inside
 *    the frame; neighbours in a column and buttons in a run are one gap apart; a button pane is
 *    as wide as its button; nothing is emitted.
 *
 * LIVE harness (`./live/harness.ts`): the real `Layout.vue` → real `LayoutEditorPane` → Nuxt UI
 * `USplitter`, the real settings sheet, and « Aperçu » through the real
 * `LayoutResponsiveRenderer` (`./live/layout-box.entry.ts` with `settings` and `preview`).
 * No skip: if Chrome cannot launch, these tests fail.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { buildEntry } from './live/harness'
import { setShownAs } from '../../utils/layout-sizes'

let browser: Browser
let bundle: { js: string, css: string }
beforeAll(async () => {
  bundle = await buildEntry(new URL('./live/layout-box.entry.ts', import.meta.url))
  browser = await chromium.launch({ channel: 'chrome' })
}, 180_000)
afterAll(() => browser?.close())

const FRAME = '[data-testid="layout-frame"]'
const FIELD = '[data-testid="width-share"]'

const leaf = (blockId: string, defaultSize?: number): LayoutNode => ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}) })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const col = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })

/** A mouse page with a `box` px column running the box (« Aperçu » real); `css` after the app's. */
async function start(t: LayoutTree, box: number, css = ''): Promise<{ ctx: BrowserContext, page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: box + 40, height: 900 } })
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${bundle.css}</style><style>${css}</style></head>`
    + `<body><div id="app" style="width:${box}px"></div></body></html>`)
  await page.addScriptTag({ content: bundle.js, type: 'module' })
  try {
    await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
  } catch (e) {
    throw new Error(`the live entry did not start: ${errors.join(' | ') || String(e)}`)
  }
  await page.evaluate(cfg => (window as any).__t.mount(cfg), { tree: t, canvasHeight: '480px', settings: true, preview: true })
  await page.waitForSelector(`${FRAME} [data-testid="editor-pane"]`)
  await page.waitForTimeout(700)
  return { ctx, page }
}
const emitted = (page: Page): Promise<LayoutTree[]> => page.evaluate(() => (window as any).__t.emitted)

/** Click the toolbar's « Aperçu » / « Modifier » toggle (in the DOM, so no overlay is in the way). */
async function togglePreview(page: Page) {
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => /layout\.block\.(?:preview|edit)$/.test(x.textContent?.trim() ?? ''))
    ;(b as HTMLButtonElement).click()
  })
  await page.waitForTimeout(500)
}

interface R { x: number, y: number, w: number, h: number }
interface Drawn { frame: R, panes: R[], buttons: R[], buttonPanes: R[] }

/** What the frame shows, relative to the frame: editor panes (or « Aperçu » blocks) and buttons. */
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
      : Array.from(frame.querySelectorAll('[data-testid="editor-pane"]:not([data-shown-as="button"])'))
    return {
      frame: { x: 0, y: 0, w: f.width, h: f.height },
      panes: panes.filter(shown).map(rel),
      buttons: Array.from(frame.querySelectorAll('[data-crouton-button] button')).filter(shown).map(rel),
      buttonPanes: Array.from(frame.querySelectorAll('[data-shown-as="button"]')).filter(shown).map(rel),
    }
  }, preview)
}

/** « Aperçu » draws the two panes side by side (`side`) or stacked. */
async function expectPreviewArrangement(page: Page, side: boolean) {
  await togglePreview(page)
  const pv = await drawnIn(page, true)
  expect(pv.panes).toHaveLength(2)
  const [p0, p1] = pv.panes
  if (side) expect(Math.abs(p0!.y - p1!.y), 'side by side').toBeLessThanOrEqual(1)
  else expect(p1!.y, 'stacked').toBeGreaterThanOrEqual(p0!.y + p0!.h - 0.5)
  await togglePreview(page)
}

/** Select the first pane: the field is there only where the row is side by side. */
async function expectWidthField(page: Page, side: boolean) {
  await page.locator(`${FRAME} [data-testid="editor-pane"][data-path="0"]`).click()
  await page.waitForTimeout(600)
  expect(await page.locator(FIELD).count()).toBe(side ? 1 : 0)
}

/** Nothing is saved within 2 s of opening the box (`t0`). */
async function expectNothingSavedSince(page: Page, t0: number) {
  const wait = 2000 - (Date.now() - t0)
  if (wait > 0) await page.waitForTimeout(wait)
  expect(await emitted(page)).toEqual([])
}

/** Each gap, two box widths: one pixel short of side by side, and exactly side by side. */
const T13_RUNS = [12, 8].flatMap(gap => [1040 + 2 * gap - 1, 1040 + 2 * gap].map(box => ({
  gap,
  box,
  side: box === 1040 + 2 * gap,
  css: gap === 12 ? '' : `#app{--ui-layout-gap:${gap}px}`
})))

describe('T13 — « Largeur » follows the layout gap (#5851)', () => {
  for (const { gap, box, side, css } of T13_RUNS) {
    it(`gap ${gap}, box ${box}: ${side ? 'the field, side by side' : 'no field, stacked'} in « Aperçu »; nothing saved`, async () => {
      const { ctx, page } = await start(tree(row(leaf('cal', 50), leaf('cal', 50))), box, css)
      try {
        const t0 = Date.now()
        const probe = await page.locator('[data-testid="layout-gap-probe"]').evaluate(e => getComputedStyle(e).paddingLeft)
        expect(probe, 'the probe reads the gap in use').toBe(`${gap}px`)
        const frameW = await page.locator(FRAME).evaluate(e => e.getBoundingClientRect().width)
        expect(frameW, 'the shown width is the column').toBe(box)
        await expectPreviewArrangement(page, side)
        await expectWidthField(page, side)
        await expectNothingSavedSince(page, t0)
      }
      finally { await ctx.close() }
    }, 90_000)
  }
})

const GAP = 12
const PHONE = 356
/** `a` and `b` (paths in `paths`) shown as buttons at the phone's edit width (479). */
const asButtons = (t: LayoutTree, ...paths: number[][]) => paths.reduce((acc, p) => setShownAs(acc, p, 479, 'button'), t)

/**
 * `sameButtons`: how many buttons « Aperçu » places like the editor. In (c) « Aperçu » (and the
 * published page) draws the row of buttons as one button under the other, the editor as a row —
 * a difference that predates the gap (main draws it the same way, #5912); only the first button
 * is compared there, and the editor's own run is checked for one gap.
 */
const CASES: { name: string, tree: () => LayoutTree, panes: number, buttons: number, sameButtons: number }[] = [
  { name: '(a) a | b | cal, a and b buttons: a run of two buttons above « Calendar »', tree: () => asButtons(tree(row(leaf('a'), leaf('b'), leaf('cal'))), [0], [1]), panes: 1, buttons: 2, sameButtons: 2 },
  { name: '(b) cal | cal: stacked, no buttons', tree: () => tree(row(leaf('cal'), leaf('cal'))), panes: 2, buttons: 0, sameButtons: 0 },
  { name: '(c) a vertical split over a row of two buttons', tree: () => asButtons(tree(col(row(leaf('a'), leaf('b')), leaf('cal'))), [0, 0], [0, 1]), panes: 1, buttons: 2, sameButtons: 1 },
]

const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), what).toBeLessThanOrEqual(1)

/** One gap at the frame's left and top edge. */
function expectEdgeSpace(ed: Drawn) {
  const all = [...ed.panes, ...ed.buttons]
  near(Math.min(...all.map(r => r.x)), GAP, 'left edge space')
  near(Math.min(...all.map(r => r.y)), GAP, 'top edge space')
}

/** Stacked panes are one gap apart. */
function expectPanesOneGapApart(panes: R[]) {
  for (let i = 1; i < panes.length; i++) near(panes[i]!.y - (panes[i - 1]!.y + panes[i - 1]!.h), GAP, `pane ${i} below pane ${i - 1}`)
}

/** Buttons in a run are one gap apart; each button pane is as wide as its button. */
function expectButtonRun(ed: Drawn) {
  for (let i = 1; i < ed.buttons.length; i++) near(ed.buttons[i]!.x - (ed.buttons[i - 1]!.x + ed.buttons[i - 1]!.w), GAP, `button ${i} after button ${i - 1}`)
  ed.buttonPanes.forEach((bp, i) => near(bp.w, ed.buttons[i]!.w, `button pane ${i} as wide as its button`))
}

/** The run of buttons sits one gap above the pane below it (when there are both). */
function expectPaneBelowButtons(ed: Drawn) {
  if (!ed.buttons.length || !ed.panes.length) return
  const runBottom = Math.max(...ed.buttons.map(b => b.y + b.h))
  near(ed.panes[0]!.y - runBottom, GAP, 'pane below the buttons')
}

/** « Aperçu » places the panes and the first `sameButtons` buttons like the editor. */
function expectSamePlaces(ed: Drawn, pv: Drawn, sameButtons: number) {
  pv.panes.forEach((p, i) => {
    near(ed.panes[i]!.x, p.x, `pane ${i} left`)
    near(ed.panes[i]!.w, p.w, `pane ${i} width`)
  })
  pv.buttons.slice(0, sameButtons).forEach((b, i) => {
    near(ed.buttons[i]!.x, b.x, `button ${i} left`)
    near(ed.buttons[i]!.w, b.w, `button ${i} width`)
  })
}

describe('T14 — the page editor matches « Aperçu » for stacked columns and buttons (#5851)', () => {
  for (const c of CASES) {
    it(`${c.name}: same left and width, one gap at the edge and between`, async () => {
      const { ctx, page } = await start(c.tree(), PHONE)
      try {
        const ed = await drawnIn(page, false)
        expect(ed.frame.w).toBe(PHONE)
        expect(ed.panes).toHaveLength(c.panes)
        expect(ed.buttons).toHaveLength(c.buttons)
        expectEdgeSpace(ed)
        expectPanesOneGapApart(ed.panes)
        expectButtonRun(ed)
        expectPaneBelowButtons(ed)

        await togglePreview(page)
        const pv = await drawnIn(page, true)
        expect(pv.panes).toHaveLength(c.panes)
        expect(pv.buttons).toHaveLength(c.buttons)
        expectSamePlaces(ed, pv, c.sameButtons)
        expect(await emitted(page)).toEqual([])
      }
      finally { await ctx.close() }
    }, 90_000)
  }
})
