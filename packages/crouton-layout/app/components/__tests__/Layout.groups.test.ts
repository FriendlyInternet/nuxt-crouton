/**
 * #5264 — groups in the real `CroutonLayout` editor (T2).
 *
 * G1: the inserter `add`, an edge `editApi.drop` (the palette drag path) and the
 *     empty-layout drop give an added block the same group.
 * G3: *Join group* / *Start a new group* on the last `bookings#2` leaf emit a tree
 *     without `sources['bookings#2']`; other keys are kept.
 * G5: changing the store's group setting writes `sources[<src>].options` and a
 *     following resize still carries it.
 *
 * Mounts the real `Layout.vue`; the editor pane is a stub that captures the edit
 * API, the Nuxt UI chrome is stubbed with tiny pass-through components, and the
 * block + store registries are stubbed (as in Layout.tree-extras.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref } from 'vue'
import type { CroutonLayoutStoreDefinition, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'
import { getNode } from '../../utils/layout-edit'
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
  'bookings-calendar': { id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'X', source: 'bookings' },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'X' },
  'text': { id: 'text', name: 'Text', description: '', icon: '', component: 'X' },
}
const bookingsStore: CroutonLayoutStoreDefinition = {
  id: 'bookings',
  setup: () => ({}),
  feeds: { 'bookings-list': {}, 'bookings-calendar': {} },
  optionsSchema: [{
    name: 'scope',
    type: 'select',
    label: 'Bookings shown',
    default: 'team',
    options: [{ label: 'Team bookings', value: 'team' }, { label: 'My bookings', value: 'personal' }],
  }],
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.n !== undefined ? `${k}:${p.n}` : k) }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({
    get: (id: string) => (id === 'bookings' ? bookingsStore : undefined),
    list: () => [bookingsStore],
  }))
  // Layout.vue reads the team's saved blocks (#5426); none here.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })

const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
const Btn = defineComponent({ emits: ['click'], setup: (_, { slots, emit }) => () => h('button', { onClick: () => emit('click') }, slots.default?.()) })
const Field = defineComponent({
  props: { modelValue: { type: null, default: undefined }, items: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup: props => () => h('div', { 'data-value': String(props.modelValue ?? '') }),
})

function mountLayout(model: LayoutTree | null, inserterActive = false) {
  let api: LayoutEditApi | undefined
  const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
  const w = mount(Layout, {
    props: { modelValue: model, inserterActive },
    global: {
      components: { CroutonLayoutSettingsSheet: LayoutSettingsSheet, UDrawer: sheetStub('drawer'), USlideover: sheetStub('slideover') },
      stubs: {
        CroutonLayoutEditorPane: EditorPane, CroutonLayoutRenderer: true, UBadge: true, UIcon: true,
        UButton: Btn, UFormField: Pass, USwitch: Field, UInputNumber: Field, USelect: Field, UInput: Field,
        Transition: false, Teleport: true,
      },
    },
  })
  mounted.push(w)
  return { w, api: () => api!, last: () => w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree }
}

describe('G1 — every way of adding picks the same group', () => {
  const model = (): LayoutTree => ({ renderer: 'panes', root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#2')) })

  it('the inserter add (selected bookings#2 Calendar) gives the List bookings#2', () => {
    const { api, last } = mountLayout(model(), true)
    api().select([1])
    useActiveLayoutInserter().add('bookings-list')
    expect(getNode(last().root, [1, 1])).toEqual({ type: 'leaf', blockId: 'bookings-list', source: 'bookings#2' })
  })

  it('an edge drop (palette drag path) with the same selection gives the same group', () => {
    const { api, last } = mountLayout(model())
    api().select([1])
    api().drop([1], 'bookings-list', 'right')
    expect(getNode(last().root, [1, 1])).toEqual({ type: 'leaf', blockId: 'bookings-list', source: 'bookings#2' })
  })

  it('the empty-layout drop gives the block default; a List gets none', async () => {
    const dropOn = async (w: VueWrapper, blockId: string) =>
      w.find('[data-testid="empty-drop"]').trigger('drop', { dataTransfer: { getData: () => blockId, types: ['application/x-crouton-block'] } })
    const a = mountLayout(null)
    await dropOn(a.w, 'bookings-calendar')
    expect(a.last().root).toEqual({ type: 'leaf', blockId: 'bookings-calendar', source: 'bookings' })
    const b = mountLayout(null)
    await dropOn(b.w, 'bookings-list')
    expect(b.last().root).toEqual({ type: 'leaf', blockId: 'bookings-list' })
  })
})

describe('G3 — leaving the last leaf of a group drops its sources key', () => {
  const sources = { 'bookings': { options: { scope: 'team' } }, 'bookings#2': { options: { scope: 'personal' } }, 'other': {} }
  const model = (): LayoutTree => ({
    renderer: 'panes',
    root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#2')),
    sources: structuredClone(sources),
  })

  it('Join group on the last bookings#2 leaf', async () => {
    const { w, api, last } = mountLayout(model())
    api().select([1])
    await nextTick()
    expect(w.find('[data-testid="group-name"]').text()).toBe('layout.block.groupName:2')
    w.findComponent<typeof Field>('[data-testid="group-join"]').vm.$emit('update:modelValue', 'bookings')
    expect((getNode(last().root, [1]) as { source?: string }).source).toBe('bookings')
    expect(last().sources).toEqual({ bookings: { options: { scope: 'team' } }, other: {} })
  })

  it('Start a new group on the last bookings#2 leaf', async () => {
    const { w, api, last } = mountLayout(model())
    api().select([1])
    await nextTick()
    await w.find('[data-testid="group-start-new"]').trigger('click')
    expect((getNode(last().root, [1]) as { source?: string }).source).toBe('bookings#3')
    expect(last().sources).toEqual({ bookings: { options: { scope: 'team' } }, other: {} })
  })

  it('removing the last bookings#2 leaf', () => {
    const { api, last } = mountLayout(model())
    api().remove([1])
    expect(last().sources).toEqual({ bookings: { options: { scope: 'team' } }, other: {} })
  })
})

describe('G5 — a group setting is saved in sources and kept', () => {
  it('scope → personal is emitted, and a following resize still carries it', async () => {
    const { w, api, last } = mountLayout({
      renderer: 'panes',
      root: split(leaf('bookings-calendar', 'bookings'), leaf('bookings-calendar', 'bookings#2')),
    })
    api().select([1])
    await nextTick()
    const field = w.findComponent<typeof Field>('[data-testid="group-field-scope"]')
    expect(field.attributes('data-value')).toBe('team')
    field.vm.$emit('update:modelValue', 'personal')
    expect(last().sources).toEqual({ 'bookings#2': { options: { scope: 'personal' } } })
    api().resize([], [30, 70])
    expect(last().sources).toEqual({ 'bookings#2': { options: { scope: 'personal' } } })
  })
})
