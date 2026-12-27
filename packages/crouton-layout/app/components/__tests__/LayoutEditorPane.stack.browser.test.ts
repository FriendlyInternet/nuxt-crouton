/**
 * T8 (#5504) — in real Chrome, touch, 390 px wide: a stacked split in the editor scrolls
 * inside the box, so the second block can be reached.
 *
 * The server HTML of the real `Layout.vue` (editable) + real `LayoutEditorPane.vue` is loaded
 * into real Chrome (`playwright-core`, `channel: 'chrome'`) with CSS compiled by the repo's
 * real Tailwind, inside a 480 px `overflow-hidden` box (as crouton-pages' PaneBlockView).
 * The two blocks are 600 px tall each. The canvas class comes from source: without its
 * `min-h-0` the canvas grows to the stacked height, the column has nothing to scroll and
 * the box clips the second block.
 *
 * Every pane is measured at 390 px (`useElementSize` mocked — the server has no observer).
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { chromium, type Browser } from 'playwright-core'
import { compile } from 'tailwindcss'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'

vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useElementSize: () => ({ width: ref(390), height: ref(600) }) }
})

const blocks: CroutonLayoutBlockRegistry = {
  tall: { id: 'tall', name: 'Tall', description: '', icon: '', component: 'TallBlock', minWidth: 520 },
}

let browser: Browser
beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
}, 60_000)
afterAll(async () => { await browser?.close() })

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => (blocks[id] ? 'TallBlock' : null),
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})
afterEach(() => vi.unstubAllGlobals())

const tree: LayoutTree = {
  renderer: 'panes',
  root: {
    type: 'split',
    direction: 'horizontal',
    children: [
      { type: 'leaf', blockId: 'tall', defaultSize: 50 },
      { type: 'leaf', blockId: 'tall', defaultSize: 50 },
    ],
  },
}

const nothing = defineComponent({ render: () => null })

async function render(): Promise<string> {
  const app = createSSRApp(defineComponent({ render: () => h(Layout, { modelValue: tree }) }))
  app.component('CroutonLayoutEditorPane', LayoutEditorPane)
  app.component('CroutonLayoutEditorDropZones', nothing)
  app.component('CroutonLayoutEditorNestedPane', nothing)
  app.component('CroutonLayoutSaveAsBlock', nothing)
  app.component('CroutonLayoutRenderer', nothing)
  app.component('CroutonLayoutStoreScope', defineComponent({ setup: (_, { slots }) => () => slots.default?.() }))
  app.component('USplitter', nothing)
  app.component('UIcon', nothing)
  app.component('UBadge', defineComponent({ setup: (_, { slots }) => () => h('span', slots.default?.()) }))
  app.component('UButton', defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) }))
  app.component('TallBlock', defineComponent({ render: () => h('div', { style: 'height:600px' }, 'tall') }))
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

describe('editor — a stacked split scrolls inside the box (#5504)', () => {
  // covers: T8
  it('390 px touch: the column scrolls inside the 480 px box and the second pane can be reached', async () => {
    const markup = await render()
    expect(markup).toContain('data-testid="editor-stack"')
    const css = await cssFor(markup)
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
    try {
      const page = await ctx.newPage()
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0"><div id="box" style="width:390px;height:480px;overflow:hidden">${markup}</div></body></html>`)
      const r = await page.evaluate(() => {
        const box = document.getElementById('box')!.getBoundingClientRect()
        const stack = document.querySelector('[data-testid="editor-stack"]') as HTMLElement
        const before = { scrollHeight: stack.scrollHeight, clientHeight: stack.clientHeight, bottom: stack.getBoundingClientRect().bottom }
        stack.scrollTop = stack.scrollHeight
        const s = stack.getBoundingClientRect()
        const pane = document.querySelector('[data-testid="editor-pane"][data-path="1"]') as HTMLElement
        const p = pane.getBoundingClientRect()
        // Centre of the part of the second pane that is visible in the column.
        const top = Math.max(p.top, s.top)
        const bottom = Math.min(p.bottom, s.bottom)
        const x = (p.left + p.right) / 2
        const y = (top + bottom) / 2
        const hit = document.elementFromPoint(x, y)?.closest('[data-testid="editor-pane"]') as HTMLElement | null
        return { ...before, boxBottom: box.bottom, visible: bottom - top, paneBottom: p.bottom, stackBottom: s.bottom, hitPath: hit?.getAttribute('data-path') ?? null }
      })
      expect(r.scrollHeight).toBeGreaterThan(r.clientHeight)
      expect(r.bottom).toBeLessThanOrEqual(r.boxBottom + 0.5)
      expect(r.visible).toBeGreaterThan(0)
      // Scrolled to the end: the second pane's bottom is reached.
      expect(r.paneBottom).toBeLessThanOrEqual(r.stackBottom + 0.5)
      expect(r.hitPath).toBe('1')
    }
    finally { await ctx.close() }
  }, 60_000)
})
