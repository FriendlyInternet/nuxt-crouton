/**
 * T1 + T3 (#5431) — the pane toolbar is only tappable while it is shown, checked in real Chrome.
 *
 * The server HTML of a real `LayoutEditorPane` leaf is loaded into real Chrome
 * (`playwright-core`, `channel: 'chrome'`) with CSS compiled by the repo's real Tailwind,
 * in a touch context (no hover) and a mouse context. Rule: on touch, the point under an
 * unselected pane's 🗑 is the pane itself (a tap selects, never deletes); with a mouse,
 * hovering reveals a clickable toolbar; a selected pane's 🗑 stays tappable on touch.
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
  return renderToString(app)
}

const theme = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8')

async function cssFor(markup: string): Promise<string> {
  const tokens = new Set<string>()
  for (const m of markup.matchAll(/class="([^"]*)"/g)) {
    for (const t of m[1]!.split(/\s+/)) if (t) tokens.add(t)
  }
  const compiler = await compile(`${theme}\n@tailwind utilities;`)
  return compiler.build([...tokens])
}

async function load(ctx: BrowserContext, selected: boolean): Promise<Page> {
  const markup = await render(selected)
  const css = await cssFor(markup)
  const page = await ctx.newPage()
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${markup}</body></html>`)
  return page
}

interface Probe { x: number, y: number, inBtn: boolean, hit: string | null, hitId: string | null, op: string, pe: string, hover: boolean }

/** What sits under the 🗑's centre, plus the toolbar's computed opacity / pointer-events. */
function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    const btn = document.querySelector('[aria-label^="layout.block.remove"]') as HTMLElement
    const r = btn.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const el = document.elementFromPoint(x, y) as HTMLElement
    const hitBtn = el.closest('button')
    const hitTagged = el.closest('[data-testid]') as HTMLElement
    const cs = getComputedStyle(document.querySelector('[data-testid="pane-toolbar"]') as HTMLElement)
    return {
      x,
      y,
      inBtn: hitBtn !== null,
      hit: hitBtn && hitBtn.getAttribute('aria-label'),
      hitId: hitTagged.getAttribute('data-testid'),
      op: cs.opacity,
      pe: cs.pointerEvents,
      hover: matchMedia('(hover: hover)').matches,
    }
  })
}

async function toolbarStyle(page: Page): Promise<{ op: string, pe: string }> {
  return page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('[data-testid="pane-toolbar"]') as HTMLElement)
    return { op: cs.opacity, pe: cs.pointerEvents }
  })
}

const touch = () => browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
const mouse = () => browser.newContext({ viewport: { width: 1280, height: 800 } })

describe('LayoutEditorPane toolbar — tappable only while shown (#5431)', () => {
  it('T1: on touch, the point under an unselected pane\'s 🗑 is the pane, not a button', async () => {
    const ctx = await touch()
    try {
      const page = await load(ctx, false)
      const p = await probe(page)
      expect(p.hover).toBe(false)
      expect(p.inBtn).toBe(false)
      expect(p.hitId).toBe('editor-pane')
      expect(p.op).toBe('0')
      expect(p.pe).toBe('none')
      await page.touchscreen.tap(p.x, p.y)
      expect((await toolbarStyle(page)).op).toBe('0')
    }
    finally { await ctx.close() }
  }, 60_000)

  it('T3: a mouse hover reveals a clickable toolbar', async () => {
    const ctx = await mouse()
    try {
      const page = await load(ctx, false)
      await page.mouse.move(200, 150)
      await page.waitForTimeout(300)
      const p = await probe(page)
      expect(p.hover).toBe(true)
      expect(p.op).toBe('1')
      expect(p.pe).toBe('auto')
      expect(p.hit).toMatch(/^layout\.block\.remove/)
    }
    finally { await ctx.close() }
  }, 60_000)

  it('T3: on touch, a tap on the pane (sticky hover) does not reveal the unselected toolbar', async () => {
    const ctx = await touch()
    try {
      const page = await load(ctx, false)
      await page.touchscreen.tap(200, 150)
      await page.waitForTimeout(300)
      expect(await toolbarStyle(page)).toEqual({ op: '0', pe: 'none' })
    }
    finally { await ctx.close() }
  }, 60_000)

  it('T3: on touch, a selected pane\'s 🗑 stays tappable', async () => {
    const ctx = await touch()
    try {
      const page = await load(ctx, true)
      const p = await probe(page)
      expect(p.hit).toMatch(/^layout\.block\.remove/)
      expect(p.pe).toBe('auto')
      expect(p.op).toBe('1')
    }
    finally { await ctx.close() }
  }, 60_000)
})
