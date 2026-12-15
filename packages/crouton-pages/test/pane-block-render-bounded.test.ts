// @vitest-environment happy-dom
/**
 * P1 (#5222, T4) — the page's layout box has a fixed height, so `PaneBlock` renders the
 * layout BOUNDED: it fills the box and each pane's block scrolls inside its pane instead
 * of being cut off. Mounts the real PaneBlock.vue (listed in vitest.config.ts MOUNTED_VUE);
 * the renderer is a stand-in that records the props it receives.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import PaneBlock from '../app/components/Blocks/Render/PaneBlock.vue'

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
