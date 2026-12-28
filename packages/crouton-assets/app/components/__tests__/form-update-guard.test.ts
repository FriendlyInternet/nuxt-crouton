// @vitest-environment happy-dom
/**
 * #5911 — the asset edit window asks before ✕/Esc/outside tap drops a typed alt text.
 *
 * Mounts the real FormUpdate.vue inside a real `recordFormGuardKey` scope (the shape Form.vue's
 * FormGuardScope provides) whose `register` captures the guard, so the real
 * `useRecordFormGuard` → `useLeaveGuard` path runs. Nuxt UI parts and the Nuxt composables are
 * stubbed (no Nuxt app in a unit test), as in picker-sheet.test.ts; `snapshot`, `formChanged`
 * and `useRecordFormGuard` are the real crouton-core functions. `useOverlay` answers from a
 * script. One locale, so the single-language UInput is used (CroutonI18nInput is left to the
 * manual check).
 *
 * Run: pnpm --filter @fyit/crouton-assets exec vitest run app/components/__tests__/form-update-guard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, provide, ref } from 'vue'
import type { RecordFormGuard } from '../../../../crouton-core/app/utils/record-form-guard'

type LeaveAnswer = 'save' | 'discard' | 'stay'

const UButton = defineComponent({
  name: 'UButton',
  props: { icon: { type: String, default: undefined }, loading: Boolean },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { 'data-icon': p.icon, 'onClick': (e: Event) => emit('click', e) }, slots.default?.())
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
const ImageCropper = defineComponent({
  name: 'CroutonImageCropper',
  props: { file: { type: Object, required: true } },
  emits: ['confirm', 'cancel'],
  setup(_p, { emit }) {
    return () => h('button', { 'data-crop-confirm': '', 'onClick': () => emit('confirm', new File(['x'], 'cropped.jpg', { type: 'image/jpeg' })) })
  }
})

const components = {
  UButton,
  UInput,
  UFormField: slotted('UFormField'),
  UTooltip: slotted('UTooltip'),
  UIcon: slotted('UIcon'),
  CroutonImageCropper: ImageCropper
}

const update = vi.fn<(id: string, data: Record<string, any>) => Promise<void>>()
let answers: LeaveAnswer[] = []
let opens = 0
let mounted: VueWrapper[] = []

beforeEach(async () => {
  vi.resetModules()
  update.mockReset()
  update.mockResolvedValue(undefined)
  answers = []
  opens = 0

  const formChangedMod = await import('../../../../crouton-core/app/utils/form-changed')
  const guardMod = await import('../../../../crouton-core/app/composables/useRecordFormGuard')

  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('snapshot', formChangedMod.snapshot)
  vi.stubGlobal('formChanged', formChangedMod.formChanged)
  vi.stubGlobal('useRecordFormGuard', guardMod.useRecordFormGuard)
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCollectionMutation', () => ({ update }))
  vi.stubGlobal('useAssetUpload', () => ({ uploading: ref(false) }))
  vi.stubGlobal('useAltTextGenerator', () => ({ generating: ref(false), generate: vi.fn() }))
  vi.stubGlobal('useCroutonApps', () => ({ hasApp: () => false }))
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locales: ref([{ code: 'en' }]) }))
  vi.stubGlobal('formatFileSize', (n: number) => `${n} B`)
  vi.stubGlobal('urlToBase64', vi.fn())
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['img'], { type: 'image/jpeg' }) })))
  vi.stubGlobal('$fetch', vi.fn(async () => ({ pathname: 'cropped.jpg', size: 10 })))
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

async function mountForm() {
  const { recordFormGuardKey } = await import('../../../../crouton-core/app/utils/record-form-guard')
  const FormUpdate = (await import('../FormUpdate.vue')).default
  const captured: { guard: RecordFormGuard | null } = { guard: null }
  const saved = vi.fn()

  const Scope = defineComponent({
    setup() {
      provide(recordFormGuardKey, {
        label: () => 'Edit asset',
        register: (g: RecordFormGuard | null) => { captured.guard = g }
      })
      return () => h(FormUpdate, {
        item: { id: 'a1', filename: 'photo.jpg', pathname: 'photo.jpg', contentType: 'image/jpeg', alt: '' },
        collection: 'assets',
        onSaved: saved
      })
    }
  })

  const wrapper = mount(Scope, {
    attachTo: document.body,
    global: { components, mocks: { $t: (k: string) => k } }
  })
  mounted.push(wrapper)
  await flushPromises()

  const confirmLeave = (): Promise<boolean> => {
    if (!captured.guard) throw new Error('no guard registered')
    return captured.guard.confirmLeave()
  }
  const typeAlt = async (value: string) => {
    await wrapper.find('input[data-alt]').setValue(value)
    await flushPromises()
  }
  const crop = async () => {
    await wrapper.find('button[data-icon="i-lucide-crop"]').trigger('click')
    await flushPromises()
    await wrapper.find('button[data-crop-confirm]').trigger('click')
    await flushPromises()
  }
  const revert = async () => {
    await wrapper.find('button[data-icon="i-lucide-undo-2"]').trigger('click')
    await flushPromises()
  }
  return { wrapper, captured, saved, confirmLeave, typeAlt, crop, revert }
}

describe('asset edit window — leave guard (#5911)', () => {
  it('untouched: confirmLeave resolves true without asking', async () => {
    const f = await mountForm()
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(opens).toBe(0)
  })

  it('alt typed: asks', async () => {
    const f = await mountForm()
    await f.typeAlt('A typed alt')
    answers = ['stay']
    await expect(f.confirmLeave()).resolves.toBe(false)
    expect(opens).toBe(1)
  })

  it('"save and close": one update with the typed alt, saved once, not changed afterwards', async () => {
    const f = await mountForm()
    await f.typeAlt('A typed alt')
    answers = ['save']
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith('a1', { alt: 'A typed alt' })
    expect(f.saved).toHaveBeenCalledTimes(1)
    // Not changed any more: a second close does not ask
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(opens).toBe(1)
  })

  it('"close without saving": no update', async () => {
    const f = await mountForm()
    await f.typeAlt('A typed alt')
    answers = ['discard']
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(update).not.toHaveBeenCalled()
    expect(f.saved).not.toHaveBeenCalled()
  })

  it('update rejects: no unhandled rejection, still changed, saved not emitted', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const f = await mountForm()
      await f.typeAlt('A typed alt')
      update.mockRejectedValueOnce(new Error('boom'))
      answers = ['save']
      await expect(f.confirmLeave()).resolves.toBe(false)
      await flushPromises()
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).not.toHaveBeenCalled()
      expect(f.saved).not.toHaveBeenCalled()
      // Still changed: the next close asks again
      answers = ['stay']
      await expect(f.confirmLeave()).resolves.toBe(false)
      expect(opens).toBe(2)
    }
    finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('a confirmed crop alone: not changed', async () => {
    const f = await mountForm()
    await f.crop()
    expect(update).toHaveBeenCalledWith('a1', { pathname: 'cropped.jpg', size: 10 })
    await expect(f.confirmLeave()).resolves.toBe(true)
    expect(opens).toBe(0)
  })

  it('alt typed, then revert: saved not emitted, the typed alt is kept', async () => {
    const f = await mountForm()
    await f.crop()
    await f.typeAlt('A typed alt')
    await f.revert()
    expect(update).toHaveBeenLastCalledWith('a1', { pathname: 'photo.jpg' })
    expect(f.saved).not.toHaveBeenCalled()
    expect((f.wrapper.find('input[data-alt]').element as HTMLInputElement).value).toBe('A typed alt')
  })

  it('revert with nothing typed: saved emitted', async () => {
    const f = await mountForm()
    await f.crop()
    await f.revert()
    expect(f.saved).toHaveBeenCalledTimes(1)
  })
})
