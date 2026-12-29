/**
 * #5851 T1 + T3 — the published page has one padding and one gap, `--ui-layout-gap` (12 px).
 *
 *  - T1: at 390 and 900 px, in a fixed-height box and « S'adapter au contenu » (as tall as its
 *    content), for two blocks, a grid in a grid in a grid, a saved block, a button between two
 *    blocks, only buttons and one block alone, every distance between neighbours and to the
 *    box is 12 ±1 px.
 *  - T3: with the gap at 8, 12 and 24, a 220 + 280 row (box = row + 2·gap) stacks at row 499
 *    and sits side by side at 500 with exactly one gap between; a row of three likewise
 *    (100 + 150 + 200: 449 / 450).
 *
 * Real Chrome, the server HTML (no script), the repo's real Tailwind and the real
 * `layout-gap.css`; look-alike blocks with no padding of their own (`./gap-ssr.ts`).
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { LayoutNested, LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { col, layout, leaf, render, row, spacingErrors, stubComposables, tree } from './gap-ssr'

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1400, height: 1200 } })
}, 60_000)
afterAll(async () => { await browser?.close() })
beforeEach(() => stubComposables())
afterEach(() => vi.unstubAllGlobals())

const saved: LayoutNested = { type: 'nested', label: 'Saved', layout: { renderer: 'panes', root: row(leaf('c'), leaf('d')) } }

// `hugStack` (#5878): stacked in a fixed-height box, every shown block is `hug` (no sizing ⇒
// hug), so the lowest one ends at its content — the space left over is at the bottom of the
// box, and the bottom distance is not one gap any more. Every other distance still is.
const CASES: { name: string, root: LayoutNode, buttons?: string[], hugStack?: boolean }[] = [
  { name: 'two blocks', root: row(leaf('a'), leaf('b')), hugStack: true },
  { name: 'a grid in a grid in a grid', root: row(leaf('a'), col(leaf('e'), row(leaf('c'), leaf('d')))) },
  { name: 'a saved block', root: row(leaf('a'), saved) },
  { name: 'a button between two blocks', root: row(leaf('a'), leaf('chart'), leaf('b')), buttons: ['chart'], hugStack: true },
  { name: 'only buttons', root: row(leaf('a'), leaf('b')), buttons: ['a', 'b'] },
  { name: 'one block alone', root: leaf('a') },
]

/** Every case at both widths, in a fixed-height box and fit to content. */
const T1_RUNS = CASES.flatMap(c => [390, 900].flatMap(width =>
  [480, null].map(height => ({ c, width, height }))))

const modeName = (height: number | null) => height == null ? 'fit to content' : 'fixed height'

describe('T1 — one padding and one gap on the published page (#5851)', () => {
  for (const { c, width, height } of T1_RUNS) {
    it(`${c.name} at ${width} px, ${modeName(height)}: every distance is 12 ±1`, async () => {
      const html = await render(tree(c.root, c.buttons), { bounded: height != null })
      const s = await layout(page, html, width, height)
      expect(s.items.length, 'something is drawn').toBeGreaterThan(0)
      // Stacked (390) in a fixed-height box, hug blocks leave the rest of the box empty (#5878).
      const hugLeavesRoom = !!c.hugStack && height != null && width === 390
      expect(spacingErrors(s, 12, { bottom: !hugLeavesRoom })).toEqual([])
      if (hugLeavesRoom) {
        const low = Math.max(...s.items.filter(i => i.kind === 'block').map(i => i.r.y + i.r.h))
        expect(s.box.y + s.box.h - low, 'room left at the bottom').toBeGreaterThan(13)
      }
    }, 30_000)
  }
})

const gapCss = (gap: number) => `:root{--ui-layout-gap:${gap}px}`
const rects = (s: Awaited<ReturnType<typeof layout>>, ...names: string[]) =>
  names.map(n => s.items.find(i => i.name === n)!.r)

describe('T3 — a row stacks at the same row width, whatever the gap (#5851)', () => {
  for (const gap of [8, 12, 24]) {
    it(`gap ${gap}: 220 + 280 stacks at row 499, side by side at 500 with one gap between`, async () => {
      const html = await render(tree(row(leaf('a'), leaf('b'))))
      const narrow = await layout(page, html, 499 + 2 * gap, null, gapCss(gap))
      const [a1, b1] = rects(narrow, 'a', 'b')
      expect(b1!.y, 'stacked at 499').toBeGreaterThanOrEqual(a1!.y + a1!.h - 0.5)
      expect(Math.abs(b1!.y - (a1!.y + a1!.h) - gap)).toBeLessThanOrEqual(1)

      const wide = await layout(page, html, 500 + 2 * gap, null, gapCss(gap))
      const [a2, b2] = rects(wide, 'a', 'b')
      expect(Math.abs(a2!.y - b2!.y), 'side by side at 500').toBeLessThanOrEqual(1)
      expect(Math.abs(b2!.x - (a2!.x + a2!.w) - gap)).toBeLessThanOrEqual(1)
      expect(spacingErrors(wide, gap)).toEqual([])
    }, 30_000)

    it(`gap ${gap}: 100 + 150 + 200 stacks at row 449, side by side at 450`, async () => {
      const html = await render(tree(row(leaf('c'), leaf('e'), leaf('f'))))
      const narrow = await layout(page, html, 449 + 2 * gap, null, gapCss(gap))
      const [c1, e1] = rects(narrow, 'c', 'e')
      expect(e1!.y, 'stacked at 449').toBeGreaterThanOrEqual(c1!.y + c1!.h - 0.5)

      const wide = await layout(page, html, 450 + 2 * gap, null, gapCss(gap))
      const [c2, e2, f2] = rects(wide, 'c', 'e', 'f')
      expect(Math.abs(c2!.y - f2!.y), 'side by side at 450').toBeLessThanOrEqual(1)
      expect(Math.abs(e2!.x - (c2!.x + c2!.w) - gap)).toBeLessThanOrEqual(1)
      expect(Math.abs(f2!.x - (e2!.x + e2!.w) - gap)).toBeLessThanOrEqual(1)
      expect(spacingErrors(wide, gap)).toEqual([])
    }, 30_000)
  }
})
