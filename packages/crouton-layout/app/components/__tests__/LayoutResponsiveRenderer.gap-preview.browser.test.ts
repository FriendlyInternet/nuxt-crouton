/**
 * #5851 T4 — « Aperçu » (a given `width`, view mode) and the full-screen editor (a given
 * `width`, interactive, `inertBlocks`) place every block and button where the published page
 * does (left / top / width ±1 px), in a fixed-height box, with a button in the row: at 390, at
 * 900, and at every width from the row's stack width + 2·gap to 30 px above it. The edge space
 * is the gap exactly once, and a row that is only buttons at a given width is padded once.
 *
 * Real Chrome, the server HTML, the repo's real Tailwind and the real `layout-gap.css`;
 * look-alike blocks (`./gap-ssr.ts`). No skip: if Chrome cannot launch, this test fails.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import { layout, leaf, render, row, spacingErrors, stubComposables, tree, type Seen } from './gap-ssr'

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1400, height: 1200 } })
}, 60_000)
afterAll(async () => { await browser?.close() })
beforeEach(() => stubComposables())
afterEach(() => vi.unstubAllGlobals())

const GAP = 12
const HEIGHT = 480
// « A » (220) | « Chart » (100, a button at every width) | « B » (280): the row stacks below
// 600 px of row (a button's block still counts, #5687), so below a 624 px box.
const T = tree(row(leaf('a', 'a', 40), leaf('chart', 'chart', 20), leaf('b', 'b', 40)), ['chart'])
const STACK_BOX = 600 + 2 * GAP

/** Each item's left / top / width relative to the box, by name. */
function placed(s: Seen): Record<string, [number, number, number]> {
  return Object.fromEntries(s.items.map(i => [i.name, [i.r.x - s.box.x, i.r.y - s.box.y, i.r.w]]))
}
function expectSamePlace(got: Seen, want: Seen, what: string) {
  const g = placed(got)
  const w = placed(want)
  expect(Object.keys(g).sort(), `${what}: the same items`).toEqual(Object.keys(w).sort())
  for (const [name, [x, y, wd]] of Object.entries(w)) {
    const [gx, gy, gw] = g[name]!
    expect(Math.abs(gx - x), `${what}: ${name} left`).toBeLessThanOrEqual(1)
    expect(Math.abs(gy - y), `${what}: ${name} top`).toBeLessThanOrEqual(1)
    expect(Math.abs(gw - wd), `${what}: ${name} width`).toBeLessThanOrEqual(1)
  }
}
/** The first item (left-most of the top-most) sits one gap inside the box, once. */
function expectEdgeOnce(s: Seen, what: string) {
  const left = Math.min(...s.items.map(i => i.r.x)) - s.box.x
  const top = Math.min(...s.items.map(i => i.r.y)) - s.box.y
  expect(Math.abs(left - GAP), `${what}: left edge space`).toBeLessThanOrEqual(1)
  expect(Math.abs(top - GAP), `${what}: top edge space`).toBeLessThanOrEqual(1)
}

async function three(width: number): Promise<{ page: Seen, preview: Seen, editor: Seen }> {
  return {
    page: await layout(page, await render(T, { bounded: true }), width, HEIGHT),
    preview: await layout(page, await render(T, { width, bounded: true }), width, HEIGHT),
    editor: await layout(page, await render(T, { width, interactive: true, inertBlocks: true }), width, HEIGHT),
  }
}

describe('T4 — « Aperçu » and the full-screen editor match the page (#5851)', () => {
  for (const width of [390, 900]) {
    it(`${width} px: every block and the button at the page's place; the edge space once`, async () => {
      const s = await three(width)
      expect(s.page.items.length).toBe(3)
      expect(spacingErrors(s.page, GAP, { bottom: false })).toEqual([])
      expectEdgeOnce(s.page, 'page')
      expectSamePlace(s.preview, s.page, '« Aperçu »')
      expectEdgeOnce(s.preview, '« Aperçu »')
      expectSamePlace(s.editor, s.page, 'full-screen editor')
      expectEdgeOnce(s.editor, 'full-screen editor')
    }, 60_000)
  }

  it(`every width from ${STACK_BOX} to ${STACK_BOX + 30} px: the same place in all three`, async () => {
    for (let width = STACK_BOX; width <= STACK_BOX + 30; width++) {
      const s = await three(width)
      expectSamePlace(s.preview, s.page, `« Aperçu » at ${width}`)
      expectSamePlace(s.editor, s.page, `full-screen editor at ${width}`)
      expectEdgeOnce(s.preview, `« Aperçu » at ${width}`)
    }
    // Just below: stacked in all three (the button on its own line, under « A »).
    const below = await three(STACK_BOX - 1)
    const a = below.page.items.find(i => i.name === 'a')!.r
    const b = below.page.items.find(i => i.name === 'b')!.r
    expect(b.y, 'stacked below the stack width').toBeGreaterThan(a.y + a.h - 0.5)
    expectSamePlace(below.preview, below.page, '« Aperçu » just below')
    expectSamePlace(below.editor, below.page, 'full-screen editor just below')
  }, 180_000)

  it('a row that is only buttons at a given width is padded once', async () => {
    const t = tree(row(leaf('a'), leaf('b')), ['a', 'b'])
    for (const props of [{ width: 390, bounded: true }, { width: 390, interactive: true, inertBlocks: true }]) {
      const s = await layout(page, await render(t, props), 390, HEIGHT)
      expect(s.items.map(i => i.kind)).toEqual(['button', 'button'])
      expectEdgeOnce(s, JSON.stringify(props))
      expect(spacingErrors(s, GAP, { bottom: false })).toEqual([])
    }
  }, 30_000)
})
