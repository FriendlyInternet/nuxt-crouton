// @vitest-environment happy-dom
/**
 * P1 (#5222, T4) — the page's layout box has a fixed height, so `PaneBlock` renders the
 * layout BOUNDED: it fills the box and each pane's block scrolls inside its pane instead
 * of being cut off. Mounts the real PaneBlock.vue; the renderer is a stand-in that records
 * the props it receives.
 *
 * The package's vitest config stubs every .vue it does not list, so — like
 * pane-block-sources.test.ts — this test compiles the real PaneBlock.vue itself
 * (vue/compiler-sfc, template inlined) into a temporary module next to it and imports
 * that: same code, no change to the shared test config.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'

const file = resolve(__dirname, '../app/components/Blocks/Render/PaneBlock.vue')
const compiled = resolve(__dirname, `../app/components/Blocks/Render/.PaneBlock.bounded.${process.pid}.ts`)
let PaneBlock: Component

beforeAll(async () => {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, { id: 'pane-block-bounded', inlineTemplate: true })
  writeFileSync(compiled, content)
  PaneBlock = (await import(/* @vite-ignore */ compiled)).default
})
afterAll(() => rmSync(compiled, { force: true }))

let rendered: Record<string, unknown> | null = null

const Renderer = defineComponent({
  name: 'CroutonLayoutResponsiveRenderer',
  props: { tree: { type: Object, default: null }, interactive: { type: Boolean, default: true }, bounded: { type: Boolean, default: undefined } },
  setup(props) {
    rendered = { ...props }
    return () => h('div', { 'data-renderer': '' })
  }
})
const StoreScope = defineComponent({
  name: 'CroutonLayoutStoreScope',
  props: { stores: { type: Array, default: () => [] } },
  setup: (_p, { slots }) => () => h('div', {}, slots.default?.())
})

beforeEach(() => {
  rendered = null
  vi.stubGlobal('sanitizeLayoutTree', (t: unknown) => t)
  vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))
})
afterEach(() => vi.unstubAllGlobals())

describe('P1 PaneBlock renders its layout bounded (#5222)', () => {
  // covers: T4
  it('passes bounded=true and interactive=false to the responsive renderer', () => {
    const layout = { renderer: 'panes', root: { type: 'leaf', blockId: 'cal' } }
    const w = mount(PaneBlock, {
      props: { attrs: { layout, height: 480 } },
      global: { components: { CroutonLayoutStoreScope: StoreScope, CroutonLayoutResponsiveRenderer: Renderer } }
    })
    expect(w.find('[data-renderer]').exists()).toBe(true)
    expect(rendered?.bounded).toBe(true)
    expect(rendered?.interactive).toBe(false)
    expect(w.find('.pane-block').attributes('style')).toContain('height: 480px')
  })
})
