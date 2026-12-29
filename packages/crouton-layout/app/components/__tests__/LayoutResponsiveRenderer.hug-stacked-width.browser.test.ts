/**
 * #5878 T2 — « Aperçu » (`width` + `bounded` + `interactive: false`) and the full-screen editor
 * (`width`, interactive, not bounded) draw blocks below each other at the same heights as the
 * published page: every top and bottom within 1 px, for every row of the ticket's table but
 * the column (a column with a drag line may still differ in the full-screen editor). Real
 * Chrome, the server HTML, no script, a 358×480 box.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { chromium, type Browser } from 'playwright-core'
import { APERCU, EDITOR, TABLE, measure, render, stubComposables, type Seen } from './hug-stacked-ssr'

let browser: Browser
beforeAll(async () => { browser = await chromium.launch({ channel: 'chrome' }) }, 60_000)
afterAll(async () => { await browser?.close() })
beforeEach(() => stubComposables())
afterEach(() => vi.unstubAllGlobals())

const W = 358

function expectSameAsPage(given: Seen, page: Seen) {
  for (const key of ['panes', 'buttons'] as const) {
    expect(Object.keys(given[key]).sort(), `${key}: the same set`).toEqual(Object.keys(page[key]).sort())
    for (const [k, p] of Object.entries(page[key])) {
      const g = given[key][k]!
      expect(Math.abs(g.top - p.top), `${k} top: ${g.top} vs page ${p.top}`).toBeLessThanOrEqual(1)
      expect(Math.abs(g.bottom - p.bottom), `${k} bottom: ${g.bottom} vs page ${p.bottom}`).toBeLessThanOrEqual(1)
    }
  }
}

const ROWS = TABLE.filter(c => !c.column)

describe('T2 « Aperçu » and the full-screen editor match the page (#5878)', () => {
  for (const c of ROWS) {
    it(`${c.name}: « Aperçu » and the full-screen editor`, async () => {
      const page = await measure(browser, await render(c.tree), W)
      const apercu = await measure(browser, await render(c.tree, { ...APERCU, width: W }), W)
      expectSameAsPage(apercu, page)
      const editor = await measure(browser, await render(c.tree, { ...EDITOR, width: W }), W)
      expectSameAsPage(editor, page)
    }, 30_000)
  }

  it('the full-screen editor: a long list is at most the box, not 40 rows tall', async () => {
    const c = TABLE.find(t => t.name === 'Locations (40) + chart')!
    const editor = await measure(browser, await render(c.tree, { ...EDITOR, width: W }), W)
    // Was 1771 px tall before #5878 (the whole list, no cap).
    expect(editor.panes.loc!.bottom - editor.panes.loc!.top).toBeLessThanOrEqual(480 - 24 + 1)
  }, 30_000)
})
