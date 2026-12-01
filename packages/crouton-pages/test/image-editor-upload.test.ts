// @vitest-environment happy-dom
/**
 * #4621 — every image uploaded through the image block's « Upload » button lands in the media
 * library with its alt text. Mounts the real ImageEditor.vue (vitest.config.ts compiles this
 * one .vue file; every other .vue stays stubbed). Its children are Nuxt auto-imports, so they
 * are stubbed here: the picker stub stands in for crouton-assets' CroutonAssetsPicker (tested
 * for real in crouton-assets' picker-sheet.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref, watch } from 'vue'
import ImageEditor from '../app/components/Blocks/Properties/ImageEditor.vue'

const UButton = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: undefined }, icon: { type: String, default: undefined } },
  emits: ['click'],
  setup(p, { emit, attrs }) {
    return () => h('button', { ...attrs, 'data-icon': p.icon, 'onClick': () => emit('click') }, p.label)
  }
})
const UModal = defineComponent({
  name: 'UModal',
  props: { open: { type: Boolean, default: false } },
  setup(p, { slots }) {
    return () => h('div', { 'data-crop-modal': p.open ? 'open' : 'closed' }, p.open ? slots.content?.({ close: () => {} }) : null)
  }
})
const CroutonAssetsPicker = defineComponent({
  name: 'CroutonAssetsPicker',
  props: {
    open: { type: Boolean, default: false },
    initialStep: { type: String, default: undefined },
    crop: { type: [Boolean, Object], default: undefined }
  },
  emits: ['select', 'update:open'],
  setup() {
    return () => h('div', { 'data-picker': '' })
  }
})
const CroutonImageUpload = defineComponent({
  name: 'CroutonImageUpload',
  emits: ['file-selected'],
  setup() {
    return () => h('div', { 'data-image-upload-direct': '' })
  }
})
const simple = (name: string) => defineComponent({ name, setup: () => () => h('div') })

const components = {
  UButton,
  UModal,
  UIcon: simple('UIcon'),
  UInput: simple('UInput'),
  CroutonAssetsPicker,
  CroutonImageUpload,
  CroutonImageCropper: simple('CroutonImageCropper')
}

const $fetchMock = vi.fn(async (_url: string, _opts?: unknown) => ({ pathname: 'direct.jpg' }))
const fetchMock = vi.fn()
let assetsInstalled = true

beforeEach(() => {
  $fetchMock.mockClear()
  fetchMock.mockClear()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useCroutonApps', () => ({ hasApp: (id: string) => id === 'assets' && assetsInstalled }))
  vi.stubGlobal('$fetch', $fetchMock)
  vi.stubGlobal('fetch', fetchMock)
})

function mountEditor(props: Record<string, unknown>) {
  return mount(ImageEditor, { props: { modelValue: '', ...props }, global: { components } })
}

function uploadImageCalls() {
  return $fetchMock.mock.calls.filter(([url]) => url === '/api/upload-image')
}

describe('image block « Upload » with crouton-assets installed (#4621)', () => {
  it('« Upload instead » opens the picker on its upload step with a numeric crop; an uploaded asset is emitted without the crop window', async () => {
    assetsInstalled = true
    const wrapper = mountEditor({ crop: { aspectRatio: '16:9' } })
    await flushPromises()

    await wrapper.find('[data-image-upload-instead]').trigger('click')
    await nextTick()

    const picker = wrapper.findComponent(CroutonAssetsPicker)
    expect(picker.exists()).toBe(true)
    expect(picker.props('open')).toBe(true)
    expect(picker.props('initialStep')).toBe('upload')
    expect(picker.props('crop')).toEqual({ aspectRatio: 16 / 9 })
    expect(wrapper.find('[data-image-upload-direct]').exists()).toBe(false)

    picker.vm.$emit('select', { pathname: 'p.jpg', alt: 'A' }, { uploaded: true })
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['/images/p.jpg'])
    expect(wrapper.emitted('update:alt')?.at(-1)).toEqual(['A'])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(uploadImageCalls()).toHaveLength(0)
    expect(wrapper.find('[data-crop-modal="open"]').exists()).toBe(false)
  })

  it('the empty-state « Upload » also goes through the picker, never /api/upload-image', async () => {
    assetsInstalled = true
    const wrapper = mountEditor({ modelValue: '/images/old.jpg' })
    // The image is removed from outside: the editor stays in preview mode, showing the empty state
    await wrapper.setProps({ modelValue: '' })

    await wrapper.find('[data-image-upload]').trigger('click')
    await nextTick()

    const picker = wrapper.findComponent(CroutonAssetsPicker)
    expect(picker.props('open')).toBe(true)
    expect(picker.props('initialStep')).toBe('upload')
    expect(picker.props('crop')).toBe(false)
    expect(wrapper.find('[data-image-upload-direct]').exists()).toBe(false)
    expect(uploadImageCalls()).toHaveLength(0)
  })

  it('closing the picker resets it to the library step for a later « Browse »', async () => {
    assetsInstalled = true
    const wrapper = mountEditor({})
    await wrapper.find('[data-image-upload-instead]').trigger('click')
    await nextTick()

    wrapper.findComponent(CroutonAssetsPicker).vm.$emit('update:open', false)
    await nextTick()

    const picker = wrapper.findComponent(CroutonAssetsPicker)
    expect(picker.props('open')).toBe(false)
    expect(picker.props('initialStep')).toBe('library')
  })

  it('an asset picked from the library (not uploaded) still opens the crop window when crop is set', async () => {
    assetsInstalled = true
    fetchMock.mockResolvedValue({ blob: async () => new Blob(['x'], { type: 'image/jpeg' }) })
    const wrapper = mountEditor({ crop: { aspectRatio: '1:1' } })

    wrapper.findComponent(CroutonAssetsPicker).vm.$emit('select', { pathname: 'lib.jpg', alt: 'L' }, { uploaded: false })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/images/lib.jpg')
    expect(wrapper.find('[data-crop-modal="open"]').exists()).toBe(true)
  })
})

describe('image block « Upload » without crouton-assets (#4621)', () => {
  it('keeps the direct upload to /api/upload-image', async () => {
    assetsInstalled = false
    const wrapper = mountEditor({})

    expect(wrapper.findComponent(CroutonAssetsPicker).exists()).toBe(false)
    await wrapper.find('[data-image-upload]').trigger('click')
    await nextTick()

    const upload = wrapper.findComponent(CroutonImageUpload)
    expect(upload.exists()).toBe(true)
    upload.vm.$emit('file-selected', new File(['x'], 'photo.jpg', { type: 'image/jpeg' }))
    await flushPromises()

    expect(uploadImageCalls()).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['/images/direct.jpg'])
  })
})
