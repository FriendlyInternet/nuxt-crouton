/**
 * Shared mount harness for the settings-panel tests of Layout.vue:
 * `Layout.remove-in-settings.test.ts` (#5454), `Layout.unlink.test.ts` (#6094) and the
 * saved-block editor tests (#6122: `Layout.edit-block`, `Layout.own-saved-block`,
 * `Layout.palette-tap`).
 *
 * Mounts the real Layout.vue, LayoutEditorPane, LayoutEditorNestedPane, LayoutRenderer
 * and LayoutStoreScope (same harness as Layout.save-as-block.test.ts); Nuxt UI is
 * stubbed with small pass-through components. Importing it registers the
 * `beforeEach` / `afterEach` below in the importing test file.
 *
 * Each test file keeps its own `vi.mock('@vueuse/core', …)` (the settings sheet on a
 * laptop screen, #5546), because `vi.mock` is hoisted per test file.
 */
import { vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import type { SavedLayoutBlock } from '../../utils/layout-groups'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorNestedPane from '../LayoutEditorNestedPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutStoreScope from '../LayoutStoreScope.vue'
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'

/** UDrawer / USlideover stand-in: inline while open — its title, its ✕ (the `close` label) and the body. */
const sheetStub = (kind: string) => defineComponent({
  props: { open: Boolean, title: { type: String, default: '' }, close: { type: [Boolean, Object], default: undefined } },
  emits: ['update:open'],
  setup: (p, { slots, emit }) => () => (p.open
    ? h('div', { 'data-stub': kind }, [
        h('span', { 'data-testid': 'sheet-title' }, p.title),
        h('button', { 'aria-label': (p.close as Record<string, string> | undefined)?.['aria-label'], 'onClick': () => emit('update:open', false) }),
        slots.body?.(),
      ])
    : null),
})

const blocks: CroutonLayoutBlockRegistry = {
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'TestProbe', source: 'bookings' },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'TestProbe' },
  'map': { id: 'map', name: 'Map', description: '', icon: '', component: 'TestProbe' },
}

// The saved-blocks load status Layout.vue reads through useFetch (#6094).
export let status = ref('success')

beforeEach(() => {
  status = ref('success')
  const registry = createLayoutStoreRegistry()
  const feed = { props: (s: { label: string }) => ({ label: s.label }) }
  registry.register({
    id: 'bookings',
    setup: ctx => ({ label: `${ctx.source}` }),
    feeds: { 'bookings-calendar': feed, 'bookings-list': feed },
  })
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: registry.get, list: registry.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${Object.values(p).join(',')}` : k) }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  // Layout.vue reads the team's saved blocks (#5426); none here, loaded as `status`.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn(), status }))
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  vi.stubGlobal('$fetch', vi.fn())
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
const Btn = defineComponent({
  inheritAttrs: false,
  props: { disabled: Boolean, type: { type: String, default: 'button' } },
  emits: ['click'],
  // Every attribute passes on: a list row is a UButton with its block id (#6122).
  setup: (p, { slots, emit, attrs }) => () => h('button', {
    ...attrs,
    'type': p.type,
    'disabled': p.disabled,
    'onClick': () => emit('click'),
  }, slots.default?.()),
})
const Input = defineComponent({
  props: { modelValue: { type: null, default: undefined }, items: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: p => () => h('input', { value: String(p.modelValue ?? '') }),
})
const Splitter = defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup: (p, { slots }) => () => h('div', p.items.map((_, index) => slots.pane?.({ index }))),
})
const Probe = defineComponent({
  props: { label: { type: String, default: 'none' } },
  setup: p => () => h('div', { class: 'probe' }, p.label),
})

export const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
export const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })

/** The saved block's own editor (#6122), stood in for: it records its props. */
export const EditSavedBlockStub = defineComponent({
  name: 'CroutonLayoutEditSavedBlock',
  props: { blockId: { type: String, default: '' }, open: Boolean },
  emits: ['update:open'],
  setup: p => () => h('div', { 'data-testid': 'edit-saved-block-stub', 'data-open': String(p.open), 'data-block-id': p.blockId }),
})

/**
 * Mount the real Layout.vue. `savedRows` (default none) is the team's saved list the
 * `useFetch` stub serves (#6122); `props` go on Layout.vue beside `modelValue`.
 */
export function mountLayout(model: LayoutTree | null, opts: { savedRows?: SavedLayoutBlock[], props?: Record<string, unknown> } = {}) {
  if (opts.savedRows) vi.stubGlobal('useFetch', () => ({ data: ref(opts.savedRows), refresh: vi.fn(), status }))
  const w = mount(Layout, {
    props: { modelValue: model, ...opts.props },
    global: {
      components: {
        CroutonLayoutEditSavedBlock: EditSavedBlockStub,
        CroutonLayoutEditorPane: LayoutEditorPane,
        CroutonLayoutEditorNestedPane: LayoutEditorNestedPane,
        CroutonLayoutEditorDropZones: LayoutEditorDropZones,
        CroutonLayoutRenderer: LayoutRenderer,
        CroutonLayoutStoreScope: LayoutStoreScope,
        CroutonLayoutSaveAsBlock: defineComponent({ name: 'CroutonLayoutSaveAsBlock', render: () => h('span', { 'data-testid': 'save-as-block' }) }),
        CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
        CroutonLayoutSettingsSheet: LayoutSettingsSheet,
        UDrawer: sheetStub('drawer'),
        USlideover: sheetStub('slideover'),
        TestProbe: Probe,
      },
      stubs: {
        UBadge: true, UIcon: true, UButton: Btn, UFormField: Pass, UTooltip: Pass, UModal: true,
        USwitch: Input, UInputNumber: Input, USelect: Input, UInput: Input, USplitter: Splitter,
        USeparator: defineComponent({ render: () => h('hr') }),
        // Pass-through, so a closing panel leaves the DOM at once (no leave animation).
        Transition: defineComponent({ setup: (_, { slots }) => () => slots.default?.() }),
        Teleport: true,
      },
    },
  })
  mounted.push(w)
  const emitted = () => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
  return { w, emitted, last: () => emitted().at(-1)! }
}

export const panel = (w: VueWrapper) => w.find('[data-testid="config-panel"]')
