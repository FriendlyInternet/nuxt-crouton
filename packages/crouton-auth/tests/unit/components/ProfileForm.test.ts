/**
 * Account/ProfileForm.vue — avatar upload saves the stored address (#5695).
 *
 * Rules: the upload stores `/images/<pathname>` (never the browser's temporary
 * `blob:` address); a failed upload keeps the previous photo and tells the
 * user; validation accepts http(s) and `/images/…` only; removing the photo
 * sends `image: null` so it is cleared; Save is disabled while an upload runs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, reactive, watch, h, defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

const { updateUser } = vi.hoisted(() => ({
  updateUser: vi.fn(async (_body: Record<string, unknown>) => ({ error: null as null | { message?: string } }))
}))

vi.mock('../../../app/utils/authClient', () => ({
  requireAuthClient: () => ({ updateUser, changeEmail: vi.fn(async () => ({ error: null })) })
}))

const user = ref<any>({ name: 'Ann', email: 'a@b.co', image: null })
const refreshSession = vi.fn(async () => {})
const notify = { success: vi.fn(), error: vi.fn() }
const fetchMock = vi.fn()

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('reactive', reactive)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('useAuth', () => ({ user, refreshSession }))
vi.stubGlobal('useNotify', () => notify)
vi.stubGlobal('$fetch', fetchMock)

const ProfileForm = (await import('../../../app/components/Account/ProfileForm.vue')).default

const UForm = defineComponent({
  props: ['validate', 'state'],
  emits: ['submit'],
  setup(_props, { slots }) {
    return () => h('form', slots.default?.())
  }
})

// Does what the real CroutonImageUpload does after Crop & Apply: writes a
// temporary blob: address into its model, then emits file-selected
const CroutonImageUpload = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue', 'file-selected'],
  setup: () => () => h('div')
})

const UInput = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: '<input :value="modelValue">'
}

const UButton = {
  props: ['disabled', 'loading', 'type'],
  template: '<button :type="type" :disabled="disabled"><slot /></button>'
}

const stubs = {
  UForm,
  UInput,
  UButton,
  CroutonImageUpload,
  UFormField: { template: '<div><slot /><slot name="hint" /></div>' },
  USeparator: true,
  UAlert: true
}

function mountForm() {
  return mount(ProfileForm as any, { global: { stubs, mocks: { $t: (k: string) => k } } })
}

function formOf(w: ReturnType<typeof mountForm>) {
  return w.findComponent(UForm)
}

async function upload(w: ReturnType<typeof mountForm>, file: File | null = new File(['x'], 'b.png')) {
  const up = w.findComponent(CroutonImageUpload)
  if (file) up.vm.$emit('update:modelValue', 'blob:http://localhost:3000/1')
  up.vm.$emit('file-selected', file)
  await flushPromises()
}

async function submit(w: ReturnType<typeof mountForm>) {
  const f = formOf(w)
  const errs = f.props('validate')(f.props('state'))
  if (!errs.length) f.vm.$emit('submit', { data: f.props('state') })
  await flushPromises()
  return errs
}

beforeEach(() => {
  user.value = { name: 'Ann', email: 'a@b.co', image: null }
  updateUser.mockClear()
  refreshSession.mockClear()
  notify.success.mockClear()
  notify.error.mockClear()
  fetchMock.mockReset()
})

describe('Account/ProfileForm.vue avatar (#5695)', () => {
  // covers: T1
  it('an upload stores /images/<pathname> and Save sends it', async () => {
    fetchMock.mockResolvedValue({ pathname: 'a/b.png', contentType: 'image/png', size: 1, filename: 'b.png' })
    const w = mountForm()
    await upload(w)

    expect(formOf(w).props('state').image).toBe('/images/a/b.png')
    const errs = await submit(w)
    expect(errs).toEqual([])
    expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({ image: '/images/a/b.png' }))
    expect(notify.success).toHaveBeenCalled()
  })

  // covers: T2
  it('a failed upload keeps the previous photo and shows an error', async () => {
    user.value = { name: 'Ann', email: 'a@b.co', image: '/images/old.png' }
    fetchMock.mockRejectedValue(new Error('boom'))
    const w = mountForm()
    await upload(w)

    expect(formOf(w).props('state').image).toBe('/images/old.png')
    expect(notify.error).toHaveBeenCalledTimes(1)
  })

  // covers: T2
  it('an upload answer without pathname keeps the previous photo and shows an error', async () => {
    user.value = { name: 'Ann', email: 'a@b.co', image: '/images/old.png' }
    fetchMock.mockResolvedValue({})
    const w = mountForm()
    await upload(w)

    const image = formOf(w).props('state').image as string
    expect(image).toBe('/images/old.png')
    expect(image.startsWith('blob:')).toBe(false)
    expect(notify.error).toHaveBeenCalledTimes(1)
  })

  // covers: T3
  it('validate accepts http(s) and /images/ and refuses blob:, javascript: and //host', () => {
    const w = mountForm()
    const validate = formOf(w).props('validate') as (s: any) => Array<{ name: string, message: string }>
    const imageErrors = (image: string) => validate({ name: 'Ann', email: 'a@b.co', image }).filter(e => e.name === 'image')

    expect(imageErrors('https://x/y.png')).toEqual([])
    expect(imageErrors('http://x/y.png')).toEqual([])
    expect(imageErrors('/images/a/b.png')).toEqual([])
    for (const bad of ['blob:http://h/1', 'javascript:alert(1)', '//host/x.png']) {
      expect(imageErrors(bad)).toEqual([{ name: 'image', message: 'account.avatarInvalidUrl' }])
    }
  })

  // covers: T4
  it('removing the photo sends image: null', async () => {
    user.value = { name: 'Ann', email: 'a@b.co', image: '/images/old.png' }
    const w = mountForm()
    await upload(w, null)

    expect(formOf(w).props('state').image).toBe('')
    await submit(w)
    expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({ image: null }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // covers: T5
  it('a name-only change on an account without a photo saves once with no image error', async () => {
    const w = mountForm()
    w.findAllComponents(UInput)[0]!.vm.$emit('update:modelValue', 'Annie')
    await flushPromises()

    const errs = await submit(w)
    expect(errs.filter((e: any) => e.name === 'image')).toEqual([])
    expect(updateUser).toHaveBeenCalledTimes(1)
    expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({ name: 'Annie' }))
  })

  // covers: T6
  it('Save is disabled while the upload is pending and enabled after it resolves', async () => {
    let resolve!: (v: unknown) => void
    fetchMock.mockReturnValue(new Promise((r) => { resolve = r }))
    const w = mountForm()
    const up = w.findComponent(CroutonImageUpload)
    up.vm.$emit('update:modelValue', 'blob:http://localhost:3000/1')
    up.vm.$emit('file-selected', new File(['x'], 'b.png'))
    await flushPromises()

    const saveButton = () => w.find('button[type="submit"]').element as HTMLButtonElement
    expect(saveButton().disabled).toBe(true)

    resolve({ pathname: 'a/b.png' })
    await flushPromises()
    expect(saveButton().disabled).toBe(false)
  })
})
