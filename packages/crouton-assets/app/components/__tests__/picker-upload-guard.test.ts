// @vitest-environment happy-dom
/**
 * #5946 — the picker's upload step asks before Esc / an outside tap / the back arrow drops a
 * chosen, not yet uploaded file; on a phone the drawer cannot be swiped away while it holds one.
 *
 * Mounts the real Picker.vue (inside <Suspense>, it has a top-level `await useFetch`) with the
 * real Uploader.vue, PickerLibrary.vue and PickerTrigger.vue at a real happy-dom viewport, as
 * picker-sheet.test.ts does. `useLeaveGuard` is crouton-core's real one; `useOverlay` answers
 * from a script (as form-update-guard.test.ts). Only CroutonImageUpload is stubbed among the
 * crouton parts (it "chooses" photo.jpg on click); Nuxt UI parts and Nuxt composables are stubbed.
 *
 * Run: pnpm --filter @fyit/crouton-assets exec vitest run app/components/__tests__/picker-upload-guard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, onMounted, provide, ref, resolveComponent, Suspense, watch } from 'vue'
import en from '../../../i18n/locales/en.json'
import * as assetUtils from '../../utils/asset'
import Picker from '../Picker.vue'
import PickerLibrary from '../PickerLibrary.vue'
import PickerTrigger from '../PickerTrigger.vue'
import Uploader from '../Uploader.vue'
import { recordFormGuardKey } from '../../../../crouton-core/app/utils/record-form-guard'

type LeaveAnswer = 'save' | 'discard' | 'stay'

function translate(key: string): string {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], en)
  return typeof value === 'string' ? value : key
}

// Overlays: content renders only while open; the props they got are kept as attrs
function makeOverlay(name: string) {
  return defineComponent({
    name,
    inheritAttrs: false,
    props: { open: { type: Boolean, default: false } },
    emits: ['update:open'],
    setup(p, { slots }) {
      return () => h('div', { 'data-overlay': name }, p.open ? (slots.content?.() ?? []) : [])
    }
  })
}
const UModal = makeOverlay('UModal')
const UDrawer = makeOverlay('UDrawer')

const UButton = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: undefined }, icon: { type: String, default: undefined }, disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(p, { emit, attrs, slots }) {
    return () => h('button', { ...attrs, 'data-icon': p.icon, 'disabled': p.disabled, 'onClick': (e: Event) => emit('click', e) }, slots.default?.() ?? p.label)
  }
})
const UInput = defineComponent({
  name: 'UInput',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(p, { emit, attrs }) {
    return () => h('input', {
      ...attrs,
      'value': p.modelValue,
      'onInput': (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
    })
  }
})
const passthrough = (name: string, tag = 'div') => defineComponent({
  name,
  setup(_p, { attrs }) {
    return () => h(tag, { ...attrs, [`data-${name.toLowerCase()}`]: '' })
  }
})
const slotted = (name: string) => defineComponent({
  name,
  setup(_p, { slots }) {
    return () => h('div', { [`data-${name.toLowerCase()}`]: '' }, slots.default?.())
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
// "Chooses" photo.jpg on click
const ImageUpload = defineComponent({
  name: 'CroutonImageUpload',
  props: { modelValue: { type: String, default: undefined }, crop: Boolean },
  emits: ['update:modelValue', 'file-selected'],
  setup(_p, { emit }) {
    return () => h('button', {
      'data-choose': '',
      'onClick': () => {
        emit('update:modelValue', 'blob:photo')
        emit('file-selected', new File(['img'], 'photo.jpg', { type: 'image/jpeg' }))
      }
    })
  }
})
// The real library, counting how often it mounts (to see it was not shown in between)
let libraryMounts = 0
const CountedLibrary = defineComponent({
  name: 'CountedPickerLibrary',
  inheritAttrs: false,
  setup(_p, { attrs }) {
    onMounted(() => { libraryMounts++ })
    return () => h(PickerLibrary as any, attrs)
  }
})

const components = {
  UModal,
  UDrawer,
  UButton,
  UInput,
  UFormField: slotted('UFormField'),
  UTooltip: slotted('UTooltip'),
  USkeleton: passthrough('USkeleton'),
  UIcon: passthrough('UIcon', 'span'),
  CroutonAssetsPickerLibrary: CountedLibrary,
  CroutonAssetsPickerTrigger: PickerTrigger,
  CroutonAssetsAssetTile: AssetTile,
  CroutonAssetsUploader: Uploader,
  CroutonImageUpload: ImageUpload
}

// --- the library the stubbed useFetch serves ---
const library = ref<Array<Record<string, any>>>([])
const refresh = vi.fn(async () => {
  library.value = [...library.value, { id: 'a2', filename: 'photo.jpg', pathname: 'photo.jpg', contentType: 'image/jpeg', alt: 'A new photo' }]
})
const uploadAsset = vi.fn<(file: File, meta: Record<string, any>, collection?: string) => Promise<{ id: string }>>()
let answers: LeaveAnswer[] = []
let opens = 0
let mounted: VueWrapper[] = []

beforeEach(async () => {
  vi.resetModules()
  refresh.mockClear()
  uploadAsset.mockReset()
  uploadAsset.mockResolvedValue({ id: 'a2' })
  library.value = [{ id: 'a1', filename: 'old.jpg', pathname: 'old.jpg', contentType: 'image/jpeg', alt: 'Old' }]
  answers = []
  opens = 0
  libraryMounts = 0

  const leaveMod = await import('../../../../crouton-core/app/composables/useLeaveGuard')

  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('resolveComponent', resolveComponent)
  vi.stubGlobal('useLeaveGuard', leaveMod.useLeaveGuard)
  vi.stubGlobal('useI18n', () => ({ t: translate, locales: ref([{ code: 'en' }]) }))
  vi.stubGlobal('useT', () => ({ t: translate }))
  vi.stubGlobal('useCrouton', () => ({ open: vi.fn() }))
  vi.stubGlobal('useCollections', () => ({ getConfig: () => undefined }))
  vi.stubGlobal('useRoute', () => ({ params: { team: 't1' } }))
  vi.stubGlobal('useNuxtApp', () => ({ hooks: { hook: vi.fn() } }))
  vi.stubGlobal('useFetch', async () => ({ data: library, pending: ref(false), refresh }))
  vi.stubGlobal('useAssetUpload', () => ({ uploadAsset, uploading: ref(false) }))
  vi.stubGlobal('useAltTextGenerator', () => ({ generating: ref(false), generate: vi.fn() }))
  vi.stubGlobal('useCroutonApps', () => ({ hasApp: () => false }))
  for (const [name, fn] of Object.entries(assetUtils)) vi.stubGlobal(name, fn)
  vi.stubGlobal('useOverlay', () => ({
    create: () => ({
      open: () => {
        opens++
        return Promise.resolve(answers.shift())
      }
    })
  }))
})

afterEach(() => {
  for (const w of mounted) w.unmount()
  mounted = []
  vi.unstubAllGlobals()
})

async function mountPicker(width: number, props: Record<string, unknown> = {}, register?: (g: unknown) => void) {
  ;(window as any).happyDOM.setViewport({ width, height: 800 })
  const events: { select: unknown[][], open: boolean[] } = { select: [], open: [] }
  const state = ref({ open: false, ...props })
  const show = ref(true)
  const Harness = defineComponent({
    setup() {
      if (register) provide(recordFormGuardKey, { label: () => 'Record', register })
      return () => show.value
        ? h(Suspense, null, {
            default: () => h(Picker, {
              ...state.value,
              'onSelect': (...args: unknown[]) => { events.select.push(args) },
              'onUpdate:open': (v: boolean) => {
                events.open.push(v)
                state.value = { ...state.value, open: v }
              }
            })
          })
        : null
    }
  })
  const wrapper = mount(Harness, {
    attachTo: document.body,
    global: { components, mocks: { $t: translate, ...assetUtils } }
  })
  mounted.push(wrapper)
  await flushPromises()
  await nextTick()

  const choose = async () => {
    await wrapper.find('button[data-choose]').trigger('click')
    await flushPromises()
  }
  const hasFile = () => wrapper.text().includes('photo.jpg')
  const onUploadStep = () => wrapper.find('button[data-choose]').exists() || hasFile()
  const overlay = () => wrapper.findComponent(UModal).exists() ? wrapper.findComponent(UModal) : wrapper.findComponent(UDrawer)
  const requestClose = async () => {
    overlay().vm.$emit('update:open', false)
    await flushPromises()
  }
  const back = async () => {
    await wrapper.find('[data-picker-back]').trigger('click')
    await flushPromises()
  }
  const unmountPicker = async () => {
    show.value = false
    await flushPromises()
  }
  return { wrapper, events, state, choose, hasFile, onUploadStep, overlay, requestClose, back, unmountPicker }
}

describe('picker upload step — leave guard (#5946)', () => {
  it('inside a record-form guard scope it never calls the scope\'s register', async () => {
    const register = vi.fn()
    const p = await mountPicker(1024, { open: true }, register)
    await p.wrapper.find('[data-picker-upload]').trigger('click')
    await flushPromises()
    await p.choose()
    expect(p.hasFile()).toBe(true)
    await p.unmountPicker()
    expect(register).not.toHaveBeenCalled()
  })

  describe('1024px, upload step, file chosen', () => {
    it('closing asks; "stay" keeps the upload step and the file', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['stay']
      await p.requestClose()
      expect(opens).toBe(1)
      expect(p.events.open).toEqual([])
      expect(p.hasFile()).toBe(true)
    })

    it('the back arrow asks; "stay" keeps the file', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['stay']
      await p.back()
      expect(opens).toBe(1)
      expect(p.hasFile()).toBe(true)
      expect(p.wrapper.find('[data-picker-grid]').exists()).toBe(false)
    })

    it('closing, "close without uploading": closes, no upload', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['discard']
      await p.requestClose()
      expect(opens).toBe(1)
      expect(p.events.open).toEqual([false])
      expect(uploadAsset).not.toHaveBeenCalled()
      expect(p.events.select).toEqual([])
    })

    it('back arrow, "close without uploading": back in the library, no upload', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['discard']
      await p.back()
      expect(p.wrapper.find('[data-picker-grid]').exists()).toBe(true)
      expect(p.events.open).toEqual([])
      expect(uploadAsset).not.toHaveBeenCalled()
    })

    it('closing, "upload and close": one upload, selected with { uploaded: true }, closed once, library not shown', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['save']
      await p.requestClose()
      await flushPromises()
      expect(uploadAsset).toHaveBeenCalledTimes(1)
      expect(p.events.select).toHaveLength(1)
      expect(p.events.select[0]![0]).toMatchObject({ id: 'a2' })
      expect(p.events.select[0]![1]).toEqual({ uploaded: true })
      expect(p.events.open).toEqual([false])
      expect(libraryMounts).toBe(0)
    })

    it('back arrow, "upload and close": one upload, selected, closed once, library not shown', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['save']
      await p.back()
      await flushPromises()
      expect(uploadAsset).toHaveBeenCalledTimes(1)
      expect(p.events.select).toHaveLength(1)
      expect(p.events.select[0]![1]).toEqual({ uploaded: true })
      expect(p.events.open).toEqual([false])
      expect(libraryMounts).toBe(0)
    })

    it('a second close while the question is open is ignored', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['discard']
      p.overlay().vm.$emit('update:open', false)
      p.overlay().vm.$emit('update:open', false)
      await flushPromises()
      expect(opens).toBe(1)
      expect(p.events.open).toEqual([false])
    })
  })

  describe('390px (phone drawer)', () => {
    it('with a file the drawer gets handleOnly and no handle; without a file it does not', async () => {
      const p = await mountPicker(390, { open: true, initialStep: 'upload' })
      const drawer = p.wrapper.findComponent(UDrawer)
      expect(drawer.exists()).toBe(true)
      expect(drawer.vm.$attrs.handleOnly).toBeUndefined()
      expect(drawer.vm.$attrs.handle).toBeUndefined()
      await p.choose()
      expect(drawer.vm.$attrs.handleOnly).toBe(true)
      expect(drawer.vm.$attrs.handle).toBe(false)
    })

    it('with a file, closing asks', async () => {
      const p = await mountPicker(390, { open: true, initialStep: 'upload' })
      await p.choose()
      answers = ['stay']
      await p.requestClose()
      expect(opens).toBe(1)
      expect(p.events.open).toEqual([])
      expect(p.hasFile()).toBe(true)
    })
  })

  describe('no file / library step: never asks', () => {
    it('upload step with no file: closes at once', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.requestClose()
      expect(opens).toBe(0)
      expect(p.events.open).toEqual([false])
    })

    it('upload step with no file: back goes to the library at once', async () => {
      const p = await mountPicker(1024, { open: true, initialStep: 'upload' })
      await p.back()
      expect(opens).toBe(0)
      expect(p.wrapper.find('[data-picker-grid]').exists()).toBe(true)
    })

    it('library step: closing and selecting never ask', async () => {
      const p = await mountPicker(1024, { open: true })
      await p.requestClose()
      expect(opens).toBe(0)
      expect(p.events.open).toEqual([false])

      const q = await mountPicker(1024, { open: true })
      await q.wrapper.find('[data-tile="a1"]').trigger('click')
      await q.wrapper.find('[data-picker-select]').trigger('click')
      await flushPromises()
      expect(opens).toBe(0)
      expect(q.events.select).toHaveLength(1)
      expect(q.events.open).toEqual([false])
    })
  })

  it('a width change while open with a file does not swap the overlay', async () => {
    // happy-dom fires no media-query `change` on a viewport change, so drive matchMedia by hand
    let phone = true
    const lists: Array<{ matches: boolean, listeners: Set<(e: unknown) => void> }> = []
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      const listeners = new Set<(e: unknown) => void>()
      const mql = {
        media: query,
        get matches() { return phone },
        listeners,
        addEventListener: (_: string, fn: (e: unknown) => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: (e: unknown) => void) => listeners.delete(fn),
        addListener: (fn: (e: unknown) => void) => listeners.add(fn),
        removeListener: (fn: (e: unknown) => void) => listeners.delete(fn),
        onchange: null,
        dispatchEvent: () => true
      }
      lists.push(mql)
      return mql as unknown as MediaQueryList
    })
    const setPhone = async (value: boolean) => {
      phone = value
      for (const l of lists) for (const fn of l.listeners) fn({ matches: value, media: '' })
      await flushPromises()
      await nextTick()
    }

    try {
      await widthChange(setPhone)
    }
    finally {
      matchMedia.mockRestore()
    }
  })

  async function widthChange(setPhone: (value: boolean) => Promise<void>) {
    // Control: without a file the overlay follows the width
    const c = await mountPicker(390, { open: true, initialStep: 'upload' })
    expect(c.wrapper.findComponent(UDrawer).exists()).toBe(true)
    await setPhone(false)
    expect(c.wrapper.findComponent(UModal).exists()).toBe(true)
    expect(c.wrapper.findComponent(UDrawer).exists()).toBe(false)
    c.wrapper.unmount()
    mounted = mounted.filter(w => w !== c.wrapper)

    // With a file: stays a drawer, the file is kept
    await setPhone(true)
    const p = await mountPicker(390, { open: true, initialStep: 'upload' })
    expect(p.wrapper.findComponent(UDrawer).exists()).toBe(true)
    await p.choose()
    await setPhone(false)
    expect(p.wrapper.findComponent(UDrawer).exists()).toBe(true)
    expect(p.wrapper.findComponent(UModal).exists()).toBe(false)
    expect(p.hasFile()).toBe(true)
  }
})
