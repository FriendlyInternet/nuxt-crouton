/**
 * #5851 T2 — the variable wins: a site sets `--ui-layout-gap` its own way and every distance
 * follows, also in a grid in a grid. The package's own value sits in `@layer theme`, so an
 * app's `@theme`-style rule (`@layer theme`, `:root`), an `@layer base` rule and a plain
 * `:root` rule all beat it; and it follows Tailwind's `--spacing` (0.2rem → 9.6 px).
 *
 * Real Chrome, the server HTML of the published page and of « Aperçu » (a given width), the
 * repo's real Tailwind and the real `layout-gap.css`; look-alike blocks (`./gap-ssr.ts`).
 * No skip: if Chrome cannot launch, this test fails.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { GAP_CSS, col, cssFor, layout, leaf, registry, render, row, spacingErrors, stubComposables, tree } from './gap-ssr'

let browser: Browser
let page: Page
beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1400, height: 1200 } })
}, 60_000)
afterAll(async () => { await browser?.close() })
beforeEach(() => stubComposables())
afterEach(() => vi.unstubAllGlobals())

const SITES: { name: string, css: string, gap: number }[] = [
  { name: 'an @theme-style rule (@layer theme) at 8', css: '@layer theme{:root{--ui-layout-gap:8px}}', gap: 8 },
  { name: 'an @layer base rule at 24', css: '@layer base{:root{--ui-layout-gap:24px}}', gap: 24 },
  { name: 'a plain :root rule at 8', css: ':root{--ui-layout-gap:8px}', gap: 8 },
  { name: 'a plain :root rule at 24', css: ':root{--ui-layout-gap:24px}', gap: 24 },
  { name: '--spacing: 0.2rem', css: ':root{--spacing:0.2rem}', gap: 9.6 },
]
const LAYOUTS: { name: string, root: LayoutNode }[] = [
  { name: 'two blocks', root: row(leaf('a'), leaf('b')) },
  { name: 'a grid in a grid in a grid', root: row(leaf('a'), col(leaf('e'), row(leaf('c'), leaf('d')))) },
]

describe('T2 — the site\'s --ui-layout-gap wins (#5851)', () => {
  it('the package value is in @layer theme and is Tailwind\'s 3 spacing steps', () => {
    expect(GAP_CSS).toContain('@layer theme')
    expect(GAP_CSS).toContain('--ui-layout-gap: calc(var(--spacing, 0.25rem) * 3)')
  })

  it('every layout here uses only look-alike blocks, and the page CSS carries the package variable', async () => {
    const ids = (n: LayoutNode): string[] => n.type === 'leaf' ? [n.blockId] : n.type === 'split' ? n.children.flatMap(ids) : []
    for (const l of LAYOUTS) {
      for (const id of ids(l.root)) expect(registry[id], `block ${id}`).toBeDefined()
    }
    const css = await cssFor(await render(tree(LAYOUTS[0]!.root), { bounded: true }))
    expect(css).toContain('--ui-layout-gap')
  }, 30_000)

  for (const site of SITES) {
    for (const l of LAYOUTS) {
      it(`${site.name}: ${l.name}, page and « Aperçu », every distance is ${site.gap}`, async () => {
        const t = tree(l.root)
        const published = await layout(page, await render(t, { bounded: true }), 900, 480, site.css)
        expect(spacingErrors(published, site.gap)).toEqual([])
        const preview = await layout(page, await render(t, { width: 900, bounded: true }), 900, 480, site.css)
        expect(spacingErrors(preview, site.gap)).toEqual([])
      }, 30_000)
    }
  }
})
