/**
 * T7 (#5454) — a tap where the old 🗑 sat (top right) lands on the pane itself, checked
 * in real Chrome with touch, on a selected and on an unselected pane; the pane has no button.
 *
 * The server HTML of a real `LayoutEditorPane` leaf is loaded into real Chrome
 * (`playwright-core`, `channel: 'chrome'`) with CSS compiled by the repo's real Tailwind,
 * in a touch context (no hover).
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { compile } from 'tailwindcss'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, pathKey } from '../../composables/useCroutonLayoutEdit'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
}, 60_000)
afterAll(async () => { await browser?.close() })

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref({}),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
    getBlock: () => ({ name: 'Calendar' }),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => vi.unstubAllGlobals())

const UButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_p, { attrs }) => () => h('button', { 'aria-label': attrs['aria-label'], 'style': 'width:24px;height:24px' }),
})

async function render(selected: boolean): Promise<string> {
  const editor = {
    selectedPath: ref(selected ? pathKey([1]) : null),
    select: vi.fn(),
    remove: vi.fn(),
    dragging: ref(false),
    drop: vi.fn(),
    resize: vi.fn(),
  }
  const app = createSSRApp(defineComponent({
    render: () => h('div', { style: 'width:400px;height:300px' }, [
      h(LayoutEditorPane, { node: { type: 'leaf', blockId: 'cal' }, path: [1] }),
    ]),
  }))
  app.provide(LAYOUT_EDIT_KEY, editor as never)
  app.component('UButton', UButtonStub)
  app.component('USplitter', defineComponent({ render: () => null }))
  app.component('CroutonLayoutEditorDropZones', defineComponent({ render: () => null }))
  return renderToString(app)
}

const theme = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8')
// The package's own `--ui-layout-gap` (#5851).
const gapCss = readFileSync(createRequire(import.meta.url).resolve('../../assets/css/layout-gap.css'), 'utf8')

async function cssFor(markup: string): Promise<string> {
  const tokens = new Set<string>()
  for (const m of markup.matchAll(/class="([^"]*)"/g)) {
    for (const t of m[1]!.split(/\s+/)) if (t) tokens.add(t)
  }
  const compiler = await compile(`${theme}\n${gapCss}\n@tailwind utilities;`)
  return compiler.build([...tokens])
}

async function load(ctx: BrowserContext, selected: boolean): Promise<Page> {
  const markup = await render(selected)
  const css = await cssFor(markup)
  const page = await ctx.newPage()
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${markup}</body></html>`)
  return page
}

/** What sits where the old 🗑 was (top right, 14px in), plus the button count. */
function probe(page: Page): Promise<{ hitId: string | null, inBtn: boolean, buttons: number, hover: boolean }> {
  return page.evaluate(() => {
    const pane = document.querySelector('[data-testid="editor-pane"]') as HTMLElement
    const r = pane.getBoundingClientRect()
    const el = document.elementFromPoint(r.right - 14, r.top + 14) as HTMLElement
    return {
      hitId: (el.closest('[data-testid]') as HTMLElement | null)?.getAttribute('data-testid') ?? null,
      inBtn: el.closest('button') !== null,
      buttons: document.querySelectorAll('button').length,
      hover: matchMedia('(hover: hover)').matches,
    }
  })
}

const touch = () => browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

describe('LayoutEditorPane — a tap at the top right is the pane (#5454)', () => {
  for (const selected of [false, true]) {
    // covers: T7
    it(`on touch, ${selected ? 'a selected' : 'an unselected'} pane: the old 🗑 spot is the pane and there is no button`, async () => {
      const ctx = await touch()
      try {
        const page = await load(ctx, selected)
        const p = await probe(page)
        expect(p.hover).toBe(false)
        expect(p.inBtn).toBe(false)
        expect(p.hitId).toBe('editor-pane')
        expect(p.buttons).toBe(0)
      }
      finally { await ctx.close() }
    }, 60_000)
  }
})
