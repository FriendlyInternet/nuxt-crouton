/**
 * #6005 T1 — the old in-place fold is gone: a block folded with a saved in-place
 * `collapseStyle` (`spring-drawer`) is drawn as a side tab, never as the old in-place
 * handle — in « Aperçu » (`width` + `interactive: false`) and in an interactive host at a
 * given width with nothing stripping the style. The tab opens the drawer; Esc on the
 * drawer closes it (as `LayoutResponsiveRenderer.drawer.test.ts` T17).
 *
 * A `CroutonLayoutCollapseHandle` stub (class `.collapse-handle`) stays registered, so a
 * leftover in-place handle would be counted. On main both mounts drew 1 handle and 0 tabs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'
import { mount } from '@vue/test-utils'
import type { LayoutLeaf, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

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

const leaf = (blockId: string): LayoutLeaf => ({ type: 'leaf', blockId, defaultSize: 50, config: { 'data-pane': blockId } })
const tree: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('locations'), leaf('bookings-chart')] },
  breakpoints: [{ minWidth: 0, collapsed: ['bookings-chart'], collapseStyle: 'spring-drawer' }],
}

type Vm = { openLeaf: LayoutLeaf | null }
const tabs = (w: ReturnType<typeof mount>) =>
  w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('layout.editor.expandBlock'))

describe('a saved in-place collapseStyle draws a side tab, never the old handle (#6005 T1)', () => {
  for (const [host, interactive] of [['« Aperçu » (interactive: false)', false], ['an interactive host', true]] as const) {
    it(`${host}: no in-place handle, one side tab that opens and closes the drawer`, async () => {
      const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 500, interactive }, global, attachTo: document.body })
      try {
        expect(w.findAll('.collapse-handle')).toHaveLength(0)
        const found = tabs(w)
        expect(found).toHaveLength(1)
        expect(w.findAll('[data-pane="locations"]')).toHaveLength(1)

        await found[0]!.trigger('click')
        await nextTick()
        expect((w.vm as unknown as Vm).openLeaf?.blockId).toBe('bookings-chart')
        expect(w.find('[role="dialog"]').exists()).toBe(true)

        const drawer = w.find('[tabindex="-1"]')
        expect(drawer.exists()).toBe(true)
        await drawer.trigger('keydown', { key: 'Escape' })
        await nextTick()
        expect((w.vm as unknown as Vm).openLeaf).toBeNull()
      }
      finally {
        w.unmount()
      }
    })
  }
})
