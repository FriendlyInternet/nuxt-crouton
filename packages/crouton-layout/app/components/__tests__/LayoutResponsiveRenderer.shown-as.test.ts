/**
 * #5735 T7 — the choice reaches what visitors see: after `setShownAs(…, 479, 'button')` on
 * one of two copies of a block, the published renderer (mounted at a given `width`) draws
 * exactly one button for that block at 356 and none at 1000. Nothing about the saved format
 * or the renderer changed; this proves the edit writes what it already draws (#5687).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, ref, type PropType } from 'vue'
import { mount } from '@vue/test-utils'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { setShownAs } from '../../utils/layout-sizes'

const registry: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: '', component: 'TestBlock', minWidth: 120, minHeight: 100 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: '', component: 'TestBlock', minWidth: 120, minHeight: 100 },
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

const leaf = (blockId: string, pane: string): LayoutLeaf => ({ type: 'leaf', blockId, defaultSize: 100 / 3, config: { 'data-pane': pane } })
const root: LayoutNode = {
  type: 'split',
  direction: 'horizontal',
  children: [leaf('bookings-chart', 'first'), leaf('bookings-chart', 'second'), leaf('locations', 'list')],
}
const start: LayoutTree = { renderer: 'panes', root }

describe('the published renderer draws the choice (#5735 T7)', () => {
  const chosen = setShownAs(start, [0], 479, 'button')

  it('at 356 exactly one button, for the tapped copy; the other copy stays a block', () => {
    const w = mount(LayoutResponsiveRenderer, { props: { tree: chosen, width: 356, inertBlocks: true }, global, attachTo: document.body })
    try {
      const items = w.findAll('[data-crouton-button]')
      expect(items).toHaveLength(1)
      expect(items[0]!.text()).toBe('Bookings chart')
      expect(w.findAll('[data-pane="first"]')).toHaveLength(0)
      expect(w.findAll('[data-pane="second"]')).toHaveLength(1)
      expect(w.findAll('[data-pane="list"]')).toHaveLength(1)
    }
    finally {
      w.unmount()
    }
  })

  it('at 1000 no button: every block is drawn', () => {
    const w = mount(LayoutResponsiveRenderer, { props: { tree: chosen, width: 1000, inertBlocks: true }, global, attachTo: document.body })
    try {
      expect(w.findAll('[data-crouton-button]')).toHaveLength(0)
      expect(w.findAll('[data-pane="first"]')).toHaveLength(1)
      expect(w.findAll('[data-pane="second"]')).toHaveLength(1)
    }
    finally {
      w.unmount()
    }
  })
})
