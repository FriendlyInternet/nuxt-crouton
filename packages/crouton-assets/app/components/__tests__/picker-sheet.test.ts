// @vitest-environment happy-dom
/**
 * #4621 — on a phone, choosing or uploading an image never opens a window on top of another
 * window. Mounts the real Picker.vue (inside <Suspense>, it has a top-level `await useFetch`)
 * at a real happy-dom viewport so the real `useMediaQuery` picks the overlay. Nuxt UI parts
 * and the Nuxt composables are stubbed (there is no Nuxt app in a unit test); the overlay stubs
 * record how many overlays are open at once, so a nested upload window would be caught.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, onBeforeUnmount, ref, resolveComponent, Suspense, watch } from 'vue'
import en from '../../../i18n/locales/en.json'
import * as assetUtils from '../../utils/asset'
import Picker from '../Picker.vue'
import PickerLibrary from '../PickerLibrary.vue'
import PickerTrigger from '../PickerTrigger.vue'

function translate(key: string): string {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], en)
  return typeof value === 'string' ? value : key
}

// --- overlay bookkeeping: how many overlays are open at the same time ---
const openOverlays = new Set<symbol>()
let maxOpenOverlays = 0
function makeOverlay(name: string) {
  return defineComponent({
    name,
    props: { open: { type: Boolean, default: false } },
    emits: ['update:open'],
    setup(p, { slots }) {
      const id = Symbol(name)
      watch(() => p.open, (isOpen) => {
        if (isOpen) openOverlays.add(id)
        else openOverlays.delete(id)
        maxOpenOverlays = Math.max(maxOpenOverlays, openOverlays.size)
      }, { immediate: true })
      onBeforeUnmount(() => openOverlays.delete(id))
      // Like the real overlays: the content renders only while open
      return () => h('div', { 'data-overlay': name }, p.open ? (slots.content?.() ?? []) : [])
    }
  })
}
const UModal = makeOverlay('UModal')
const UDrawer = makeOverlay('UDrawer')

const UButton = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: undefined }, icon: { type: String, default: undefined }, disabled: Boolean },
  emits: ['click'],
  setup(p, { emit, attrs }) {
    return () => h('button', { ...attrs, 'data-icon': p.icon, 'disabled': p.disabled, 'onClick': (e: Event) => emit('click', e) }, p.label)
  }
})
const passthrough = (name: string, tag = 'div') => defineComponent({
  name,
  setup(_p, { attrs }) {
    return () => h(tag, { ...attrs, [`data-${name.toLowerCase()}`]: '' })
  }
})
const AssetTile = defineComponent({
  name: 'CroutonAssetsAssetTile',
  props: { asset: { type: Object, required: true }, selected: Boolean },
  emits: ['click', 'edit', 'delete'],
  setup(p, { emit }) {
    return () => h('div', { 'data-tile': p.asset.id, 'data-selected': p.selected, 'onClick': () => emit('click', p.asset) })
  }
})
const Uploader = defineComponent({
  name: 'CroutonAssetsUploader',
  props: { collection: String, crop: { type: [Boolean, Object], default: undefined } },
  emits: ['uploaded'],
  setup() {
    return () => h('div', { 'data-uploader': '' })
  }
})

const components = {
  UModal,
  UDrawer,
  UButton,
  UInput: passthrough('UInput', 'input'),
  USkeleton: passthrough('USkeleton'),
  UIcon: passthrough('UIcon', 'span'),
  // The picker's own parts are mounted for real
  CroutonAssetsPickerLibrary: PickerLibrary,
  CroutonAssetsPickerTrigger: PickerTrigger,
  CroutonAssetsAssetTile: AssetTile,
  CroutonAssetsUploader: Uploader
}

// --- the library the stubbed useFetch serves ---
const library = ref<Array<Record<string, any>>>([])
const refresh = vi.fn(async () => {
  library.value = [...library.value, { id: 'a2', filename: 'new.jpg', pathname: 'new.jpg', contentType: 'image/jpeg', alt: 'A new photo' }]
})

beforeEach(() => {
  openOverlays.clear()
  maxOpenOverlays = 0
  refresh.mockClear()
  library.value = [{ id: 'a1', filename: 'old.jpg', pathname: 'old.jpg', contentType: 'image/jpeg', alt: 'Old' }]

  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('resolveComponent', resolveComponent)
  vi.stubGlobal('useI18n', () => ({ t: translate }))
  vi.stubGlobal('useCrouton', () => ({ open: vi.fn() }))
  vi.stubGlobal('useCollections', () => ({ getConfig: () => undefined }))
  vi.stubGlobal('useRoute', () => ({ params: { team: 't1' } }))
  vi.stubGlobal('useNuxtApp', () => ({ hooks: { hook: vi.fn() } }))
  vi.stubGlobal('useFetch', async () => ({ data: library, pending: ref(false), refresh }))
  for (const [name, fn] of Object.entries(assetUtils)) vi.stubGlobal(name, fn)
})

async function mountPicker(width: number, props: Record<string, unknown> = {}) {
  ;(window as any).happyDOM.setViewport({ width, height: 800 })
  const events: { select: unknown[][], open: boolean[] } = { select: [], open: [] }
  const state = ref({ open: false, ...props })
  const Harness = defineComponent({
    setup() {
      return () => h(Suspense, null, {
        default: () => h(Picker, {
          ...state.value,
          'onSelect': (...args: unknown[]) => { events.select.push(args) },
          'onUpdate:open': (v: boolean) => {
            events.open.push(v)
            state.value = { ...state.value, open: v }
          }
        })
      })
    }
  })
  const wrapper = mount(Harness, { global: { components, mocks: { $t: translate, ...assetUtils } } })
  await flushPromises()
  await nextTick()
  return { wrapper, events, state }
}

describe('asset picker: one overlay, upload as a step (#4621)', () => {
  it('after the uploader emits uploaded(id), selects that record once with { uploaded: true } and closes — never a second window', async () => {
    const { wrapper, events } = await mountPicker(390, { open: true, initialStep: 'upload' })

    // Opened straight on the upload step, inside the one overlay
    expect(wrapper.find('[data-uploader]').exists()).toBe(true)
    expect(wrapper.find('[data-picker-grid]').exists()).toBe(false)

    wrapper.findComponent(Uploader).vm.$emit('uploaded', 'a2')
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(1)
    expect(events.select).toHaveLength(1)
    expect(events.select[0]![0]).toMatchObject({ id: 'a2', alt: 'A new photo' })
    expect(events.select[0]![1]).toEqual({ uploaded: true })
    expect(events.open.at(-1)).toBe(false)
    expect(maxOpenOverlays).toBe(1)
  })

  it('library « Upload » swaps the content of the same overlay instead of opening a second one', async () => {
    const { wrapper } = await mountPicker(1024, { open: true })

    expect(wrapper.find('[data-picker-grid]').exists()).toBe(true)
    await wrapper.find('[data-picker-upload]').trigger('click')
    await nextTick()

    expect(wrapper.find('[data-uploader]').exists()).toBe(true)
    expect(wrapper.findAllComponents(UModal)).toHaveLength(1)
    expect(wrapper.findAllComponents(UDrawer)).toHaveLength(0)
    expect(maxOpenOverlays).toBe(1)
  })

  it('« Select » emits the chosen asset with { uploaded: false }', async () => {
    const { wrapper, events } = await mountPicker(1024, { open: true })

    await wrapper.find('[data-tile="a1"]').trigger('click')
    await wrapper.find('[data-picker-select]').trigger('click')

    expect(events.select).toHaveLength(1)
    expect(events.select[0]![0]).toMatchObject({ id: 'a1' })
    expect(events.select[0]![1]).toEqual({ uploaded: false })
    expect(events.open.at(-1)).toBe(false)
  })

  it('at 390px the overlay is the bottom sheet (drawer); at 1024px the centred modal', async () => {
    const phone = await mountPicker(390, { open: true })
    expect(phone.wrapper.findAllComponents(UDrawer)).toHaveLength(1)
    expect(phone.wrapper.findAllComponents(UModal)).toHaveLength(0)
    expect(phone.wrapper.findComponent(UDrawer).attributes('direction')).toBe('bottom')
    expect(phone.wrapper.find('[data-picker-grid]').classes()).toContain('grid-cols-3')
    phone.wrapper.unmount()

    const desktop = await mountPicker(1024, { open: true })
    expect(desktop.wrapper.findAllComponents(UModal)).toHaveLength(1)
    expect(desktop.wrapper.findAllComponents(UDrawer)).toHaveLength(0)
  })

  it('back arrow returns to the library; closing and reopening without initialStep shows the library', async () => {
    const { wrapper, state } = await mountPicker(390, { open: true, initialStep: 'upload' })

    await wrapper.find('[data-picker-back]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-picker-grid]').exists()).toBe(true)
    expect(wrapper.find('[data-uploader]').exists()).toBe(false)

    // Go back to upload, then close and reopen as a plain « Browse » would
    await wrapper.find('[data-picker-upload]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-uploader]').exists()).toBe(true)

    state.value = { open: false }
    await nextTick()
    state.value = { open: true }
    await nextTick()

    expect(wrapper.find('[data-picker-grid]').exists()).toBe(true)
    expect(wrapper.find('[data-uploader]').exists()).toBe(false)
  })
})
