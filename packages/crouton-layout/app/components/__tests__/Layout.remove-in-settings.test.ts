/**
 * #5454 (T4, T5) — removing a block happens in the settings panel, not on the pane.
 *
 * T4: with a leaf selected, the panel ends with « Retirer <name> » (`block-remove`);
 *     clicking it removes that leaf from the emitted tree and closes the panel.
 * T5: a selected nested box (a saved block) also opens the panel — header = its label
 *     (else `layout.block.savedBlock`) — the sheet's title since #5546 —, no group section, no config, no « no settings »
 *     text, only « Retirer » — and clicking it removes the nested node.
 *
 * #6094 (T3, T4) — « Délier de cette page » in a saved block's settings.
 *
 * T3: with a saved block (nested + `ref`) selected and the saved list loaded (`status`
 *     `'success'`), `block-unlink` stands above `block-remove` and is enabled — also when
 *     its ref has no row; while `'idle'` / `'pending'` it is disabled; a leaf or a nested
 *     box without `ref` shows no `block-unlink`.
 * T4: one click emits one tree with no `ref`: the main root and every breakpoint hold the
 *     same leaves with their own widths; `exactBreakpoints` and `sources` stay; the settings
 *     close.
 *
 * Mounts the real Layout.vue, LayoutEditorPane, LayoutEditorNestedPane, LayoutRenderer
 * and LayoutStoreScope (same harness as Layout.save-as-block.test.ts); Nuxt UI is
 * stubbed with small pass-through components.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { LayoutNested, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorNestedPane from '../LayoutEditorNestedPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutStoreScope from '../LayoutStoreScope.vue'
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'

// The settings sheet (#5546) on a laptop screen: the right slideover.
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, useMediaQuery: () => ref(true) }
})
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
let status = ref('success')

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
  setup: (p, { slots, emit, attrs }) => () => h('button', {
    'type': p.type,
    'disabled': p.disabled,
    'data-testid': attrs['data-testid'],
    'aria-label': attrs['aria-label'],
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

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })

function mountLayout(model: LayoutTree | null) {
  const w = mount(Layout, {
    props: { modelValue: model },
    global: {
      components: {
        CroutonLayoutEditorPane: LayoutEditorPane,
        CroutonLayoutEditorNestedPane: LayoutEditorNestedPane,
        CroutonLayoutEditorDropZones: LayoutEditorDropZones,
        CroutonLayoutRenderer: LayoutRenderer,
        CroutonLayoutStoreScope: LayoutStoreScope,
        CroutonLayoutSaveAsBlock: defineComponent({ render: () => null }),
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

const panel = (w: VueWrapper) => w.find('[data-testid="config-panel"]')

describe('« Retirer » lives in the settings panel (#5454)', () => {
  // covers: T4
  it('a selected leaf\'s panel removes that leaf and closes', async () => {
    const { w, last } = mountLayout({ renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-list')) })
    await w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    expect(panel(w).exists()).toBe(true)
    const remove = panel(w).find('[data-testid="block-remove"]')
    expect(remove.exists()).toBe(true)
    expect(remove.text()).toBe('layout.block.remove:Calendar')
    await remove.trigger('click')
    await nextTick()
    expect(last().root).toEqual(leaf('bookings-list'))
    expect(panel(w).exists()).toBe(false)
  })

  const inner = { renderer: 'panes' as const, root: leaf('bookings-list') }
  const nestedCases: { title: string, nested: LayoutNested, shown: string }[] = [
    { title: 'with a label', nested: { type: 'nested', label: 'Planning', layout: inner }, shown: 'Planning' },
    { title: 'with no label', nested: { type: 'nested', layout: inner }, shown: 'layout.block.savedBlock' },
  ]

  // covers: T5
  it.each(nestedCases)('a selected nested box ($title) opens the panel with only « Retirer », which removes it', async ({ nested, shown }) => {
    const { w, last } = mountLayout({ renderer: 'panes', root: split(nested, leaf('bookings-calendar', 'bookings')) })
    await w.find('[data-testid="editor-pane-nested"]').trigger('click')
    await nextTick()
    const p = panel(w)
    expect(p.exists()).toBe(true)
    expect(w.find('[data-testid="sheet-title"]').text()).toBe(shown)
    expect(p.find('[data-testid="group-section"]').exists()).toBe(false)
    expect(p.findAll('input')).toHaveLength(0)
    expect(p.text()).not.toContain('layout.block.noOptions')
    const remove = p.find('[data-testid="block-remove"]')
    expect(remove.text()).toBe(`layout.block.remove:${shown}`)
    await remove.trigger('click')
    await nextTick()
    expect(last().root).toEqual(leaf('bookings-calendar', 'bookings'))
    expect(panel(w).exists()).toBe(false)
  })
})

const sized = (n: LayoutNode, defaultSize: number): LayoutNode => ({ ...n, defaultSize })
const savedInner = split(sized(leaf('bookings-calendar', 'bookings'), 30), sized(leaf('bookings-list'), 70))
const savedBox = (extra: Partial<LayoutNested> = {}): LayoutNested =>
  ({ type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root: savedInner }, ...extra })

async function selectNested(w: VueWrapper) {
  await w.find('[data-testid="editor-pane-nested"]').trigger('click')
  await nextTick()
}

describe('T3 — « Délier » shows for a saved block, enabled once the list has loaded', () => {
  // covers: T3
  it('stands above « Retirer » and is enabled when status is success (also with no row for the ref)', async () => {
    const { w } = mountLayout({ renderer: 'panes', root: split(savedBox(), leaf('map')) })
    await selectNested(w)
    const buttons = panel(w).findAll('button[data-testid]').map(b => b.attributes('data-testid'))
    expect(buttons.indexOf('block-unlink')).toBeGreaterThanOrEqual(0)
    expect(buttons.indexOf('block-unlink')).toBeLessThan(buttons.indexOf('block-remove'))
    const unlink = panel(w).find('[data-testid="block-unlink"]')
    expect(unlink.text()).toBe('layout.block.unlink')
    expect(unlink.attributes('disabled')).toBeUndefined()
    expect(panel(w).text()).toContain('layout.block.unlinkHint')
  })

  // covers: T3
  it.each(['idle', 'pending'])('is disabled while status is %s', async (s) => {
    status.value = s
    const { w } = mountLayout({ renderer: 'panes', root: split(savedBox(), leaf('map')) })
    await selectNested(w)
    expect(panel(w).find('[data-testid="block-unlink"]').attributes('disabled')).toBeDefined()
  })

  // covers: T3
  it('is absent for a leaf and for a nested box without ref', async () => {
    const { ref: _r, ...noRef } = savedBox()
    const { w } = mountLayout({ renderer: 'panes', root: split(noRef as LayoutNested, leaf('map')) })
    await selectNested(w)
    expect(panel(w).exists()).toBe(true)
    expect(panel(w).find('[data-testid="block-unlink"]').exists()).toBe(false)

    const second = mountLayout({ renderer: 'panes', root: split(leaf('bookings-list'), leaf('map')) })
    await second.w.find('[data-testid="editor-pane"][data-path="0"]').trigger('click')
    await nextTick()
    expect(panel(second.w).exists()).toBe(true)
    expect(panel(second.w).find('[data-testid="block-unlink"]').exists()).toBe(false)
  })
})

describe('T4 — one click turns the saved block into loose blocks at every size', () => {
  // covers: T4
  it('emits one tree without the ref, keeps widths, exactBreakpoints and sources, and closes', async () => {
    const sources = { bookings: { options: { scope: 'team' } } }
    const model: LayoutTree = {
      renderer: 'panes',
      root: split(sized(savedBox(), 70), sized(leaf('map'), 30)),
      breakpoints: [{ minWidth: 801, root: split(sized(savedBox(), 40), sized(leaf('map'), 60)) }],
      exactBreakpoints: true,
      sources,
    }
    const { w, emitted } = mountLayout(model)
    await selectNested(w)
    const before = emitted().length
    await panel(w).find('[data-testid="block-unlink"]').trigger('click')
    await nextTick()
    const out = emitted().slice(before)
    expect(out).toHaveLength(1)
    const t = out[0]!
    expect(JSON.stringify(t)).not.toContain('saved-block-1')
    expect(t.root).toEqual(split(sized(savedInner, 70), sized(leaf('map'), 30)))
    expect(t.breakpoints).toHaveLength(1)
    expect(t.breakpoints![0]!.root).toEqual(split(sized(savedInner, 40), sized(leaf('map'), 60)))
    expect(t.exactBreakpoints).toBe(true)
    expect(t.sources).toEqual(sources)
    expect(panel(w).exists()).toBe(false)
  })
})
