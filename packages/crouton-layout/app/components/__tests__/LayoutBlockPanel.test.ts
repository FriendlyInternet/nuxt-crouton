/**
 * CroutonLayoutBlockPanel (#5532) — opens one registered layout block in the page side
 * panel. `useCrouton` is the same small in-memory panel stack as
 * LayoutResponsiveRenderer.drawer.test.ts (open / close / removeState semantics, full at
 * 5), `CroutonPanel` a stub that draws its body while open and emits `after:leave` once it
 * closes. The body is the REAL `LayoutRenderer` (registered as `CroutonLayoutRenderer`),
 * fed a registry where `bookings-map` resolves to a marker component.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, watch } from 'vue'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutBlockPanel from '../LayoutBlockPanel.vue'
import LayoutRenderer from '../LayoutRenderer.vue'

const blocks: CroutonLayoutBlockRegistry = {
  'bookings-map': { id: 'bookings-map', name: 'Map', description: '', icon: 'i-lucide-map', component: 'TestMapMarker', openable: true },
}
const MapMarker = defineComponent({ setup: () => () => h('div', { class: 'map-marker' }, 'map') })

interface Entry { id: string, isOpen: boolean, containerType: string, title?: string }
function fakeStack() {
  const croutonStates = ref<Entry[]>([])
  let n = 0
  return {
    croutonStates,
    openBlockPanel: vi.fn((title: string) => {
      if (croutonStates.value.length >= 5) return null
      const id = `e${++n}`
      croutonStates.value.push({ id, isOpen: true, containerType: 'block', title })
      return id
    }),
    close: (id?: string) => {
      const s = id ? croutonStates.value.find(x => x.id === id) : croutonStates.value.at(-1)
      if (s) s.isOpen = false
    },
    removeState: (id: string) => {
      const i = croutonStates.value.findIndex(x => x.id === id)
      if (i !== -1) croutonStates.value.splice(i, 1)
    },
  }
}
let stack: ReturnType<typeof fakeStack>

beforeEach(() => {
  stack = fakeStack()
  vi.stubGlobal('useCrouton', () => stack)
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  const registry = createLayoutStoreRegistry()
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: registry.get, list: registry.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const global = {
  components: {
    TestMapMarker: MapMarker,
    CroutonLayoutRenderer: LayoutRenderer,
    CroutonPanel: defineComponent({
      name: 'CroutonPanel',
      props: { open: Boolean, title: String, level: Number },
      emits: ['update:open', 'after:leave'],
      setup(props, { slots, emit }) {
        watch(() => props.open, (o) => { if (!o) nextTick(() => emit('after:leave')) })
        return () => h('div', { 'class': 'crouton-panel-stub', 'data-title': props.title }, props.open
          ? [h('button', { 'class': 'panel-close', 'onClick': () => emit('update:open', false) }), slots.body?.()]
          : [])
      },
    }),
  },
}

async function settle() {
  await nextTick()
  await nextTick()
  await nextTick()
}

describe('CroutonLayoutBlockPanel (#5532)', () => {
  // covers: T2
  it('opens one block entry titled « Carte », draws the registered block; closing then after-leave removes the entry', async () => {
    const w = mount(LayoutBlockPanel, { props: { blockId: 'bookings-map', title: 'Carte', open: true }, global })
    await settle()
    expect(stack.croutonStates.value).toHaveLength(1)
    expect(stack.croutonStates.value[0]).toMatchObject({ containerType: 'block', title: 'Carte', isOpen: true })
    expect(w.find('.crouton-panel-stub').attributes('data-title')).toBe('Carte')
    expect(w.find('.map-marker').exists()).toBe(true)

    // ✕ on the panel → the entry closes, `open` goes false, after-leave removes the entry.
    await w.find('.panel-close').trigger('click')
    await settle()
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
    expect(stack.croutonStates.value).toHaveLength(0)
    expect(w.find('.map-marker').exists()).toBe(false)
    w.unmount()
  })

  // covers: T2
  it('unmounting while open removes the entry (one entry per panel, never left behind)', async () => {
    const w = mount(LayoutBlockPanel, { props: { blockId: 'bookings-map', title: 'Carte', open: true }, global })
    await settle()
    expect(stack.croutonStates.value).toHaveLength(1)
    w.unmount()
    expect(stack.croutonStates.value).toHaveLength(0)
  })

  // covers: T3
  it('an unknown blockId shows the layout.block.unknownBlock text and mounts no block', async () => {
    const w = mount(LayoutBlockPanel, { props: { blockId: 'nope', title: 'Nope', open: true }, global })
    await settle()
    const body = w.find('.crouton-panel-stub')
    expect(body.text()).toContain('layout.block.unknownBlock')
    expect(body.find('code').text()).toBe('nope')
    expect(w.find('.map-marker').exists()).toBe(false)
    w.unmount()
  })

  // covers: T5
  it('with 5 entries already on the stack, opening adds nothing, emits update:open false and draws nothing', async () => {
    for (let i = 0; i < 5; i++) stack.openBlockPanel(`other ${i}`)
    const w = mount(LayoutBlockPanel, { props: { blockId: 'bookings-map', title: 'Carte', open: true }, global })
    await settle()
    expect(stack.croutonStates.value).toHaveLength(5)
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
    expect(w.find('.crouton-panel-stub').exists()).toBe(false)
    expect(w.find('.map-marker').exists()).toBe(false)
    w.unmount()
  })

  it('stays closed until `open` becomes true', async () => {
    const w = mount(LayoutBlockPanel, { props: { blockId: 'bookings-map', title: 'Carte', open: false }, global })
    await settle()
    expect(stack.croutonStates.value).toHaveLength(0)
    await w.setProps({ open: true })
    await settle()
    expect(stack.croutonStates.value).toHaveLength(1)
    w.unmount()
  })
})
