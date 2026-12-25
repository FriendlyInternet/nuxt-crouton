/**
 * #5689 — buttons at a given `width`, mounted (the full-screen editor's frame:
 * `width` + `inertBlocks`, interactive):
 *  - the button is inert: a tap opens nothing and emits no `expand`;
 *  - a tree with no button at that width still draws a draggable `USplitter` (unchanged);
 *  - a fold-in-place style with a button at this width shows its folds as side tabs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, ref, type PropType } from 'vue'
import { mount } from '@vue/test-utils'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const registry: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: '', component: 'TestBlock', minWidth: 220, minHeight: 100 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: '', component: 'TestBlock', minWidth: 280, minHeight: 100 },
}

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
})
afterEach(() => vi.unstubAllGlobals())

const USplitterStub = defineComponent({
  name: 'USplitter',
  props: { items: { type: Array as PropType<unknown[]>, default: () => [] }, disabled: Boolean },
  setup: (p, { slots }) => () => h('div', { class: 'u-splitter' },
    p.items.map((_, index) => h('div', slots.pane?.({ index, collapsed: false, collapse: () => {}, expand: () => {}, resize: () => {} })))),
})
const global = {
  components: {
    CroutonLayoutRenderer: LayoutRenderer,
    CroutonLayoutCollapseHandle: defineComponent({ props: { blockId: String }, render() { return h('div', { class: 'collapse-handle' }) } }),
    CroutonPanel: defineComponent({ render: () => null }),
    USplitter: USplitterStub,
    UIcon: defineComponent({ render: () => null }),
    UButton: defineComponent({ props: { label: String }, emits: ['click'], setup: (p, { emit, attrs }) => () => h('button', { ...attrs, onClick: () => emit('click') }, p.label) }),
    TestBlock: defineComponent({ setup: (_p, { attrs }) => () => h('div', { 'data-test': 'block', 'data-pane': attrs['data-pane'] }) }),
  },
}

const leaf = (id: string, blockId: string): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize: 50, config: { 'data-pane': id } })
const root: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('list', 'locations'), leaf('chart', 'bookings-chart')] }
const tree = (buttons: string[], extra: Partial<LayoutTree> = {}): LayoutTree => ({
  renderer: 'panes',
  exactBreakpoints: true,
  root,
  breakpoints: [{ minWidth: 0, buttons }, { minWidth: 480, buttons: [] }],
  ...extra,
})

describe('buttons at a given width, in the full-screen editor (#5689)', () => {
  it('the button is inert: a tap opens nothing and emits no expand', async () => {
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree(['chart']), width: 356, inertBlocks: true }, global, attachTo: document.body })
    try {
      const item = w.find('[data-crouton-button]')
      expect(item.exists(), 'the chart is drawn as a button').toBe(true)
      expect(item.attributes('inert')).toBeDefined()
      expect(item.classes()).toContain('pointer-events-none')
      expect(w.findAll('[data-pane="chart"]'), 'not also as a block').toHaveLength(0)
      await item.find('button').trigger('click')
      expect(w.emitted('expand')).toBeUndefined()
      expect(w.find('[role="dialog"]').exists()).toBe(false)
      expect((w.vm as unknown as { openLeaf: unknown }).openLeaf).toBeNull()
    }
    finally {
      w.unmount()
    }
  })

  it('a tree with no button at that width still draws a draggable USplitter', () => {
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree([]), width: 1000, inertBlocks: true }, global })
    const splitter = w.findComponent({ name: 'USplitter' })
    expect(splitter.exists()).toBe(true)
    expect(splitter.props('disabled')).toBe(false)
    expect(w.find('[data-crouton-width-split]').exists()).toBe(false)
    expect(w.find('[data-crouton-button]').exists()).toBe(false)
  })

  it('a fold-in-place style with a button at this width: folds show as side tabs', () => {
    const t: LayoutTree = {
      renderer: 'panes',
      exactBreakpoints: true,
      root: { type: 'split', direction: 'horizontal', children: [leaf('list', 'locations'), leaf('chart', 'bookings-chart'), leaf('more', 'locations')] },
      breakpoints: [{ minWidth: 0, buttons: ['chart'], collapsed: ['more'], collapseStyle: 'spring-drawer' }],
    }
    const w = mount(LayoutResponsiveRenderer, { props: { tree: t, width: 900 }, global })
    expect(w.find('.collapse-handle').exists(), 'no in-place handle').toBe(false)
    expect(w.find('button[aria-label="locations"]').exists(), 'a side tab').toBe(true)
    expect(w.findAll('[data-crouton-button]')).toHaveLength(1)
  })
})
