// @vitest-environment happy-dom
/**
 * #5946 — the Médiathèque « Créer » window asks before ✕/Esc/outside tap drops a chosen,
 * not yet uploaded file.
 * #5958 — with no `crop` prop (how crouton-core mounts it) the create window shows the crop
 * step; an explicit `crop: false` still skips it. The tests below pass no `crop`, so they rely
 * on the default.
 *
 * Mounts the real assets Form.vue with the real Uploader.vue (and the real FormUpdate.vue for
 * the update action) inside a real `recordFormGuardKey` scope (the shape crouton-core Form.vue's
 * FormGuardScope provides) whose `register` records every call, so the real
 * `useRecordFormGuard` → `useLeaveGuard` path runs. Only CroutonImageUpload and
 * CroutonImageCropper are stubbed among the crouton parts; Nuxt UI parts and the Nuxt composables
 * are stubbed (no Nuxt app in a unit test), as in form-update-guard.test.ts. `useOverlay`
 * answers from a script. `useAssetUpload` is stubbed here: its error toast is tested in
 * useAssetUpload.test.ts.
 *
 * Run: pnpm --filter @fyit/crouton-assets exec vitest run app/components/__tests__/upload-window-guard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, provide, ref } from 'vue'
import type { RecordFormGuard } from '../../../../crouton-core/app/utils/record-form-guard'
import * as assetUtils from '../../utils/asset'

type LeaveAnswer = 'save' | 'discard' | 'stay'

const UButton = defineComponent({
  name: 'UButton',
  props: { icon: { type: String, default: undefined }, label: { type: String, default: undefined }, loading: Boolean, disabled: Boolean },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { 'data-icon': p.icon, 'onClick': (e: Event) => emit('click', e) }, slots.default?.() ?? p.label)
  }
})
const UInput = defineComponent({
  name: 'UInput',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('input', {
      'data-alt': '',
      'value': p.modelValue,
      'onInput': (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
    })
  }
})
const slotted = (name: string) => defineComponent({
  name,
  setup(_p, { slots }) {
    return () => h('div', { [`data-${name.toLowerCase()}`]: '' }, slots.default?.())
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
const ImageCropper = defineComponent({
  name: 'CroutonImageCropper',
  props: { file: { type: Object, required: true }, aspectRatio: { type: String, default: undefined } },
  emits: ['confirm', 'cancel'],
  setup(_p, { emit }) {
    return () => h('button', { 'data-crop-confirm': '', 'onClick': () => emit('confirm', new File(['x'], 'cropped.jpg', { type: 'image/jpeg' })) })
  }
})

const baseComponents = {
  UButton,
  UInput,
  UFormField: slotted('UFormField'),
  UTooltip: slotted('UTooltip'),
  UIcon: slotted('UIcon'),
  CroutonImageUpload: ImageUpload,
  CroutonImageCropper: ImageCropper
}

const uploadAsset = vi.fn<(file: File, meta: Record<string, any>, collection?: string) => Promise<{ id: string }>>()
const update = vi.fn<(id: string, data: Record<string, any>) => Promise<void>>()
const close = vi.fn()
let answers: LeaveAnswer[] = []
let opens = 0
let mounted: VueWrapper[] = []

beforeEach(async () => {
  vi.resetModules()
  uploadAsset.mockReset()
  uploadAsset.mockResolvedValue({ id: 'new-asset' })
  update.mockReset()
  update.mockResolvedValue(undefined)
  close.mockReset()
  answers = []
  opens = 0

  const formChangedMod = await import('../../../../crouton-core/app/utils/form-changed')
  const guardMod = await import('../../../../crouton-core/app/composables/useRecordFormGuard')

  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('snapshot', formChangedMod.snapshot)
  vi.stubGlobal('formChanged', formChangedMod.formChanged)
  vi.stubGlobal('useRecordFormGuard', guardMod.useRecordFormGuard)
  vi.stubGlobal('useCrouton', () => ({ close }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCollectionMutation', () => ({ update }))
  vi.stubGlobal('useAssetUpload', () => ({ uploadAsset, uploading: ref(false) }))
  vi.stubGlobal('useAltTextGenerator', () => ({ generating: ref(false), generate: vi.fn() }))
  vi.stubGlobal('useCroutonApps', () => ({ hasApp: () => false }))
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locales: ref([{ code: 'en' }]) }))
  vi.stubGlobal('formatFileSize', (n: number) => `${n} B`)
  vi.stubGlobal('urlToBase64', vi.fn())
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

async function mountForm(action: 'create' | 'update' = 'create', extra: Record<string, any> = {}) {
  const { recordFormGuardKey } = await import('../../../../crouton-core/app/utils/record-form-guard')
  const Form = (await import('../Form.vue')).default
  const Uploader = (await import('../Uploader.vue')).default
  const FormUpdate = (await import('../FormUpdate.vue')).default
  const registers: Array<RecordFormGuard | null> = []
  const captured: { guard: RecordFormGuard | null } = { guard: null }

  const Scope = defineComponent({
    setup() {
      provide(recordFormGuardKey, {
        label: () => 'Create asset',
        register: (g: RecordFormGuard | null) => {
          registers.push(g)
          captured.guard = g
        }
      })
      return () => h(Form, {
        action,
        collection: 'croutonAssets',
        activeItem: action === 'update'
          ? { id: 'a1', filename: 'photo.jpg', pathname: 'photo.jpg', contentType: 'image/jpeg', alt: '' }
          : undefined,
        ...extra
      })
    }
  })

  const wrapper = mount(Scope, {
    attachTo: document.body,
    global: {
      components: { ...baseComponents, CroutonAssetsUploader: Uploader, CroutonAssetsFormUpdate: FormUpdate },
      // Template auto-imports
      mocks: { $t: (k: string) => k, formatFileSize: (n: number) => `${n} B` }
    }
  })
  mounted.push(wrapper)
  await flushPromises()

  const confirmLeave = (): Promise<boolean> => {
    if (!captured.guard) throw new Error('no guard registered')
    return captured.guard.confirmLeave()
  }
  // Choose photo.jpg: the window then shows the crop step
  const choose = async () => {
    await wrapper.find('button[data-choose]').trigger('click')
    await flushPromises()
  }
  // Choose, confirm the crop and type an alt: the file is selected, ready to upload
  const chooseAndCrop = async (alt = 'A typed alt') => {
    await choose()
    await wrapper.find('button[data-crop-confirm]').trigger('click')
    await flushPromises()
    await wrapper.find('input[data-alt]').setValue(alt)
    await flushPromises()
  }
  const uploadButton = () => wrapper.findAll('button').find(b => b.text() === 'assets.uploader.upload' || b.text() === 'assets.uploader.uploading')
  const uploaded = () => wrapper.findComponent(Uploader).emitted('uploaded') ?? []
  return { wrapper, registers, confirmLeave, choose, chooseAndCrop, uploadButton, uploaded }
}

describe('asset upload window — leave guard (#5946)', () => {
  it('no file: confirmLeave resolves true without asking', async () => {
    const f = await mountForm()
    expect(f.registers.filter(Boolean)).toHaveLength(1)
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(opens).toBe(0)
  })

  // covers: T1
  it('crop step: asks; "upload and close" uploads nothing and stays changed', async () => {
    const f = await mountForm()
    await f.choose()
    expect(f.wrapper.find('button[data-crop-confirm]').exists()).toBe(true)
    answers = ['save']
    await expect(f.confirmLeave()).resolves.toBe(false)
    expect(opens).toBe(1)
    expect(uploadAsset).not.toHaveBeenCalled()
    // Still on the crop step, still changed
    expect(f.wrapper.find('button[data-crop-confirm]').exists()).toBe(true)
    answers = ['stay']
    await expect(f.confirmLeave()).resolves.toBe(false)
    expect(opens).toBe(2)
  })

  it('file selected: asks; "stay" keeps it', async () => {
    const f = await mountForm()
    await f.chooseAndCrop()
    answers = ['stay']
    await expect(f.confirmLeave()).resolves.toBe(false)
    expect(opens).toBe(1)
    expect(f.uploadButton()).toBeTruthy()
  })

  it('"upload and close": one upload with the typed alt, uploaded once, closes', async () => {
    const f = await mountForm()
    await f.chooseAndCrop('A typed alt')
    answers = ['save']
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(uploadAsset).toHaveBeenCalledTimes(1)
    expect(uploadAsset.mock.calls[0]![0].name).toBe('cropped.jpg')
    expect(uploadAsset.mock.calls[0]![1]).toEqual({ alt: 'A typed alt' })
    expect(uploadAsset.mock.calls[0]![2]).toBe('croutonAssets')
    expect(f.uploaded()).toEqual([['new-asset']])
    expect(close).toHaveBeenCalledTimes(1)
    // Not changed any more: a second close does not ask
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(opens).toBe(1)
  })

  it('upload fails: still changed, no unhandled rejection, not uploaded', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const f = await mountForm()
      await f.chooseAndCrop()
      uploadAsset.mockRejectedValueOnce(new Error('too big'))
      answers = ['save']
      await expect(f.confirmLeave()).resolves.toBe(false)
      await flushPromises()
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).not.toHaveBeenCalled()
      expect(f.uploaded()).toEqual([])
      expect(close).not.toHaveBeenCalled()
      // Still changed: the next close asks again
      answers = ['stay']
      await expect(f.confirmLeave()).resolves.toBe(false)
      expect(opens).toBe(2)
    }
    finally {
      errorLog.mockRestore()
      process.off('unhandledRejection', unhandled)
    }
  })

  it('"close without uploading": no upload', async () => {
    const f = await mountForm()
    await f.chooseAndCrop()
    answers = ['discard']
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(uploadAsset).not.toHaveBeenCalled()
    expect(f.uploaded()).toEqual([])
  })

  it('Upload pressed, then "upload and close" while it runs: one upload in total', async () => {
    const f = await mountForm()
    await f.chooseAndCrop()
    let finish!: (v: { id: string }) => void
    uploadAsset.mockImplementationOnce(() => new Promise(r => { finish = r }))
    await f.uploadButton()!.trigger('click')
    answers = ['save']
    const leave = f.confirmLeave()
    await flushPromises()
    finish({ id: 'new-asset' })
    await expect(leave).resolves.toBe(true)
    expect(uploadAsset).toHaveBeenCalledTimes(1)
    expect(f.uploaded()).toEqual([['new-asset']])
  })

  it('update action: the registered guard is FormUpdate\'s, this window registers none', async () => {
    const f = await mountForm('update')
    // Exactly one registration: FormUpdate's own
    expect(f.registers.filter(Boolean)).toHaveLength(1)
    await expect(f.confirmLeave()).resolves.toBe(true)
    // It follows FormUpdate's alt text
    await f.wrapper.find('input[data-alt]').setValue('Edited alt')
    await flushPromises()
    answers = ['stay']
    await expect(f.confirmLeave()).resolves.toBe(false)
    expect(opens).toBe(1)
  })
})

describe('create window — crop default (#5958)', () => {
  // covers: T1
  it('no crop prop: choosing a picture shows the crop step, not the alt form', async () => {
    const f = await mountForm()
    await f.choose()
    expect(f.wrapper.find('button[data-crop-confirm]').exists()).toBe(true)
    expect(f.wrapper.find('input[data-alt]').exists()).toBe(false)
  })

  // covers: T2
  it('crop: false: choosing a picture skips the crop step and shows the alt form', async () => {
    const f = await mountForm('create', { crop: false })
    await f.choose()
    expect(f.wrapper.find('button[data-crop-confirm]').exists()).toBe(false)
    expect(f.wrapper.find('input[data-alt]').exists()).toBe(true)
  })
})
