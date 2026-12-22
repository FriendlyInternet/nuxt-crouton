/**
 * T7 (#5546) — in real Chrome at 1280 px: selecting a block does not change the canvas width.
 *
 * Rule: opening a block's settings never changes the size of the layout box or of a block
 * in it. Before #5546 the settings were a `@2xl:w-64` column inside the box's row, so the
 * canvas lost 256 px the moment a block was selected.
 *
 * The real `Layout.vue` (editable) + real `LayoutEditorPane.vue` + real
 * `LayoutSettingsSheet.vue` are mounted in happy-dom; a block is selected by clicking its
 * pane. The box's HTML before and after is loaded into real Chrome (`playwright-core`,
 * `channel: 'chrome'`) with CSS compiled by the repo's real Tailwind (the
 * `LayoutEditorPane.stack.browser.test.ts` harness, #5504). The `USlideover` stub teleports
 * to body, as the real one does; its markup is placed after the box.
 *
 * No skip: if Chrome cannot launch, this test fails (a skipped test reads like a pass).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { Teleport, defineComponent, h, nextTick, ref } from 'vue'
import { chromium, type Browser } from 'playwright-core'
import { compile } from 'tailwindcss'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'

vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return {
    ...actual,
    useElementSize: () => ({ width: ref(1280), height: ref(600) }),
    // A laptop: the right slideover.
    useMediaQuery: () => ref(true),
  }
})

const blocks: CroutonLayoutBlockRegistry = {
  wide: { id: 'wide', name: 'Wide', description: '', icon: '', component: 'WideBlock', configSchema: [{ name: 'view', type: 'text' }] },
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
    resolveComponentName: (id: string) => (blocks[id] ? 'WideBlock' : null),
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const tree: LayoutTree = { renderer: 'panes', root: { type: 'leaf', blockId: 'wide' } }

const nothing = defineComponent({ render: () => null })
const slotDiv = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
/** USlideover / UDrawer stand-in: like the real ones, it teleports to body while open. */
const sheetStub = defineComponent({
  props: { open: Boolean, title: { type: String, default: '' } },
  setup: (p, { slots }) => () => (p.open
    ? h(Teleport, { to: 'body' }, [h('div', { 'data-stub': 'sheet', 'class': 'fixed inset-y-0 right-0 w-96' }, [h('p', p.title), slots.body?.()])])
    : null),
})

const theme = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8')
async function cssFor(markup: string): Promise<string> {
  const tokens = new Set<string>()
  for (const m of markup.matchAll(/class="([^"]*)"/g)) {
    for (const t of m[1]!.split(/\s+/)) if (t) tokens.add(t)
  }
  const compiler = await compile(`${theme}\n@tailwind utilities;`)
  return compiler.build([...tokens])
}

/** The canvas width in real Chrome, with the box 1280 px wide. */
async function canvasWidth(boxHtml: string, teleported: string, css: string): Promise<number> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  try {
    const page = await ctx.newPage()
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0"><div id="box" style="width:1280px;height:600px;overflow:hidden">${boxHtml}</div>${teleported}</body></html>`)
    return await page.evaluate(() => {
      const pane = document.querySelector('[data-testid="editor-pane"]') as HTMLElement
      // The canvas is the pane's parent: the `flex-1` column of the box's row.
      return pane.parentElement!.getBoundingClientRect().width
    })
  }
  finally { await ctx.close() }
}

describe('editor — selecting a block keeps the canvas width (#5546)', () => {
  // covers: T7
  it('1280 px: the canvas is as wide after selecting a block as before', async () => {
    const w = mount(Layout, {
      props: { modelValue: tree },
      attachTo: document.body,
      global: {
        components: {
          CroutonLayoutEditorPane: LayoutEditorPane,
          CroutonLayoutEditorDropZones: nothing,
          CroutonLayoutEditorNestedPane: nothing,
          CroutonLayoutSaveAsBlock: nothing,
          CroutonLayoutRenderer: nothing,
          CroutonLayoutStoreScope: slotDiv,
          CroutonLayoutSettingsSheet: LayoutSettingsSheet,
          USlideover: sheetStub,
          UDrawer: sheetStub,
          USplitter: nothing,
          UIcon: nothing,
          UBadge: defineComponent({ setup: (_, { slots }) => () => h('span', slots.default?.()) }),
          UButton: defineComponent({ setup: (_, { slots }) => () => h('button', slots.default?.()) }),
          UFormField: slotDiv,
          UInput: defineComponent({ render: () => h('input') }),
          USeparator: defineComponent({ render: () => h('hr') }),
          WideBlock: defineComponent({ render: () => h('div', { style: 'height:400px' }, 'wide') }),
        },
      },
    })
    try {
      const before = w.html()
      await w.find('[data-testid="editor-pane"]').trigger('click')
      for (let i = 0; i < 3; i++) {
        await flushPromises()
        await nextTick()
      }
      const after = w.html()
      // The settings are open — teleported out of the box.
      const teleported = [...document.body.querySelectorAll('[data-stub="sheet"]')].map(e => e.outerHTML).join('')
      expect(teleported).toContain('data-testid="config-panel"')
      const css = await cssFor(before + after + teleported)
      const widthBefore = await canvasWidth(before, '', css)
      const widthAfter = await canvasWidth(after, teleported, css)
      expect(widthBefore).toBeGreaterThan(800)
      expect(widthAfter).toBe(widthBefore)
    }
    finally { w.unmount() }
  }, 60_000)
})
