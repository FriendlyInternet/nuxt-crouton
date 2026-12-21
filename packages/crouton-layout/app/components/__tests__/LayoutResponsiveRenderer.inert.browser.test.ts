/**
 * T4 (#5468) — in real Chrome with touch, the editor frame's blocks take no tap: a tap on a
 * block's button hits nothing in the block and fires no click, while the splitter handle
 * and the fold tab are still what a tap lands on.
 *
 * The server HTML of a real `LayoutResponsiveRenderer` (`inertBlocks: true`, the flag the
 * breakpoint author sets — T1 proves that) over the real `LayoutRenderer`, with `USplitter`
 * as the reka-ui stand-in so a real handle is in the markup, is loaded into real Chrome
 * (`playwright-core`, `channel: 'chrome'`) with CSS from the repo's real Tailwind. The
 * renderer is drawn directly (not the whole author) because the author scales its frame
 * from a measured stage, which a static page cannot measure.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref, type PropType } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import { chromium, type Browser, type Page } from 'playwright-core'
import { compile } from 'tailwindcss'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch({ channel: 'chrome' })
}, 60_000)
afterAll(async () => { await browser?.close() })

const registry: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestBlock' },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.name ? `Open ${p.name}` : k) }))
})
afterEach(() => vi.unstubAllGlobals())

/** Nuxt UI's `Splitter.vue` template, on the real reka-ui splitter. */
type Item = { defaultSize?: number, minSize?: number, maxSize?: number, slot?: string }
const USplitter = defineComponent({
  props: {
    orientation: { type: String as PropType<'horizontal' | 'vertical'>, default: 'horizontal' },
    items: { type: Array as PropType<Item[]>, default: () => [] },
  },
  setup(props, { slots }) {
    return () => h(SplitterGroup, { direction: props.orientation, class: 'flex h-full w-full' }, () =>
      props.items.flatMap((item, index) => [
        ...(index > 0 ? [h(SplitterResizeHandle, { key: `h${index}`, class: 'splitter-handle w-3 shrink-0 bg-black' })] : []),
        h(SplitterPanel, { key: index, defaultSize: item.defaultSize, minSize: item.minSize, maxSize: item.maxSize }, () =>
          slots[item.slot || `panel-${index}`]?.({ item, index })),
      ]))
  },
})
const UButton = defineComponent({
  inheritAttrs: false,
  setup: (_p, { attrs, slots }) => () =>
    h('button', { class: ['fold-tab', attrs.class], title: attrs.title, style: 'min-width:40px;min-height:40px' }, slots.default?.()),
})
const TestBlock = defineComponent({
  setup: () => () => h('button', { class: 'blk-btn', style: 'width:80px;height:40px' }, '«'),
})

const leaf = (id: string, size: number): LayoutLeaf => ({ type: 'leaf', blockId: id, defaultSize: size })
const root: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('a', 40), leaf('b', 30), leaf('c', 30)] }
const tree: LayoutTree = { renderer: 'panes', root, breakpoints: [{ minWidth: 720, collapsed: ['c'] }] }

async function render(): Promise<string> {
  const app = createSSRApp(defineComponent({
    render: () => h('div', { style: 'width:800px;height:400px' }, [
      h(LayoutResponsiveRenderer, { tree, width: 800, inertBlocks: true }),
    ]),
  }))
  app.component('CroutonLayoutRenderer', LayoutRenderer)
  app.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  app.component('CroutonPanel', defineComponent({ render: () => null }))
  app.component('UIcon', defineComponent({ render: () => null }))
  app.component('UButton', UButton)
  app.component('USplitter', USplitter)
  app.component('TestBlock', TestBlock)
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

/** What a tap at the centre of `selector` lands on: the element itself (or inside it)? */
function hits(page: Page, selector: string): Promise<boolean | null> {
  return page.evaluate((sel) => {
    const target = document.querySelector(sel) as HTMLElement | null
    if (!target) return null
    const r = target.getBoundingClientRect()
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!el && (el === target || target.contains(el))
  }, selector)
}
function centre(page: Page, selector: string): Promise<{ x: number, y: number }> {
  return page.evaluate((sel) => {
    const r = (document.querySelector(sel) as HTMLElement).getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, selector)
}

describe('LayoutResponsiveRenderer — inert blocks in real Chrome, touch (#5468)', () => {
  // covers: T4
  it('a tap on a block\'s button hits nothing in the block and fires no click; the handle and the fold tab are hit', async () => {
    const markup = await render()
    expect(markup).toContain('blk-btn')
    expect(markup).toContain('splitter-handle')
    expect(markup).toContain('title="Open c"')
    const css = await cssFor(markup)
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 900, height: 600 } })
    try {
      const page = await ctx.newPage()
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${markup}</body></html>`)
      await page.evaluate(() => {
        const w = window as unknown as { __clicks: number }
        w.__clicks = 0
        document.querySelector('.blk-btn')!.addEventListener('click', () => { w.__clicks++ })
      })

      expect(await hits(page, '.blk-btn')).toBe(false)
      const at = await centre(page, '.blk-btn')
      await page.touchscreen.tap(at.x, at.y)
      expect(await page.evaluate(() => (window as unknown as { __clicks: number }).__clicks)).toBe(0)

      expect(await hits(page, '.splitter-handle')).toBe(true)
      expect(await hits(page, 'button[title="Open c"]')).toBe(true)
    }
    finally { await ctx.close() }
  }, 60_000)
})
