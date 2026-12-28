// @vitest-environment happy-dom
/**
 * #5923 — the translation edit window never closes with a changed value or key without
 * asking; a window with nothing changed never asks; a save that did not succeed never closes it.
 *
 * Mounts the real UiList.vue inside Suspense (it has top-level awaits). Nuxt UI parts and the
 * Nuxt composables are stubbed (no Nuxt app in a unit test), as in crouton-assets'
 * form-update-guard.test.ts; `useLeaveGuard`, `snapshot`, `formChanged` and the key helpers
 * are the real functions. `useOverlay` answers the dialog from a script.
 *
 * Run: pnpm --filter @fyit/crouton-i18n exec vitest run app/components/__tests__/uiListLeaveGuard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { Suspense, computed, defineComponent, h, ref, shallowRef, toRaw, watch } from 'vue'

type LeaveAnswer = 'save' | 'discard' | 'stay'

interface Deferred<T> { promise: Promise<T>, resolve: (v: T) => void, reject: (e: unknown) => void }
function deferred<T = unknown>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

// --- UI stubs -------------------------------------------------------------------------

let closes = 0
const UModal = defineComponent({
  name: 'UModal',
  props: { open: Boolean },
  emits: ['update:open'],
  setup(p, { slots }) {
    watch(() => p.open, (now, before) => { if (before && !now) closes++ })
    return () => h('div', { 'data-modal': '' }, p.open ? slots.content?.() : [])
  }
})
const UButton = defineComponent({
  name: 'UButton',
  props: { loading: Boolean },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { 'data-loading': String(p.loading), 'onClick': (e: Event) => emit('click', e) }, slots.default?.())
  }
})
const UInput = defineComponent({
  name: 'UInput',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('input', {
      'data-value': '',
      'value': p.modelValue ?? '',
      'onInput': (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
    })
  }
})
const UInputMenu = defineComponent({
  name: 'UInputMenu',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('input', {
      'data-key': '',
      'value': p.modelValue ?? '',
      'onInput': (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
    })
  }
})
const slotted = (name: string) => defineComponent({
  name,
  setup(_p, { slots }) {
    return () => h('div', slots.default?.())
  }
})
const empty = (name: string) => defineComponent({ name, setup: () => () => null })
const CroutonCollection = defineComponent({
  name: 'CroutonCollection',
  props: { rows: { type: Array, default: () => [] } },
  setup(p, { slots }) {
    return () => h('div', [
      slots.header?.(),
      ...(p.rows as Array<{ keyPath: string }>).map(row =>
        h('div', { 'data-row': row.keyPath }, slots['actions-cell']?.({ row: { original: row } }))
      )
    ])
  }
})
const CroutonItemButtonsMini = defineComponent({
  name: 'CroutonItemButtonsMini',
  emits: ['update', 'delete'],
  setup(_p, { emit }) {
    return () => h('button', { 'data-edit': '', 'onClick': () => emit('update') })
  }
})
const CroutonTableHeader = defineComponent({
  name: 'CroutonTableHeader',
  setup(_p, { slots }) {
    return () => h('div', slots.extraButtons?.())
  }
})

const components = {
  UModal,
  UButton,
  UInput,
  UInputMenu,
  UFormField: slotted('UFormField'),
  USeparator: empty('USeparator'),
  UAlert: empty('UAlert'),
  UBadge: slotted('UBadge'),
  UIcon: empty('UIcon'),
  UDropdownMenu: slotted('UDropdownMenu'),
  ClientOnly: empty('ClientOnly'),
  CroutonCollection,
  CroutonItemButtonsMini,
  CroutonTableHeader,
  TranslationsUiCard: empty('TranslationsUiCard')
}

// --- Data + scripted collaborators -----------------------------------------------------

const messages: Record<string, Record<string, any>> = {
  en: { greet: { hello: 'Hello' }, bye: 'Bye', thanks: 'Thanks' },
  fr: { greet: { hello: 'Bonjour' }, bye: 'Au revoir', thanks: 'Merci' }
}
const dbItems = [{
  keyPath: 'greet.hello', category: 'greet', namespace: 'ui',
  systemValues: { en: 'Hello', fr: 'Bonjour' }, systemId: null, isOverrideable: true,
  teamValues: { en: 'Hi' }, hasOverride: true, overrideId: 'o1',
  overrideDescription: null, overrideUpdatedAt: null
}]

const notify = { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
const fetchMock = vi.fn<(url: string, opts?: any) => Promise<unknown>>()
const refresh = vi.fn<() => Promise<void>>()
/** Each dialog opening takes the next entry: an answer, or a deferred the test resolves. */
let answers: Array<LeaveAnswer | Deferred<LeaveAnswer>> = []
let opens = 0
let mounted: VueWrapper[] = []

beforeEach(async () => {
  vi.resetModules()
  for (const fn of Object.values(notify)) fn.mockReset()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({})
  refresh.mockReset()
  refresh.mockResolvedValue(undefined)
  answers = []
  opens = 0
  closes = 0

  const formChangedMod = await import('../../../../crouton-core/app/utils/form-changed')
  const guardMod = await import('../../../../crouton-core/app/composables/useLeaveGuard')
  const keysMod = await import('../../composables/uiTranslationKeys')

  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('shallowRef', shallowRef)
  vi.stubGlobal('toRaw', toRaw)
  vi.stubGlobal('snapshot', formChangedMod.snapshot)
  vi.stubGlobal('formChanged', formChangedMod.formChanged)
  vi.stubGlobal('useLeaveGuard', guardMod.useLeaveGuard)
  vi.stubGlobal('loadAllLocales', keysMod.loadAllLocales)
  vi.stubGlobal('valueAt', keysMod.valueAt)
  vi.stubGlobal('collectKeys', keysMod.collectKeys)
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('t1') }))
  vi.stubGlobal('useNotify', () => notify)
  vi.stubGlobal('useI18n', () => ({
    locale: ref('en'),
    locales: ref([{ code: 'en' }, { code: 'fr' }]),
    getLocaleMessage: (l: string) => messages[l] ?? {},
    loadLocaleMessages: vi.fn(async () => {})
  }))
  vi.stubGlobal('useFetch', async () => ({ data: ref(dbItems), error: ref(null), refresh }))
  vi.stubGlobal('$fetch', fetchMock)
  vi.stubGlobal('useOverlay', () => ({
    create: () => ({
      open: () => {
        opens++
        const next = answers.shift()
        return typeof next === 'object' ? next.promise : Promise.resolve(next)
      }
    })
  }))
})

afterEach(() => {
  for (const w of mounted) w.unmount()
  mounted = []
  vi.unstubAllGlobals()
})

async function mountList() {
  const UiList = (await import('../../collection-components/UiList.vue')).default
  const wrapper = mount(defineComponent({
    setup: () => () => h(Suspense, null, { default: () => h(UiList) })
  }), {
    attachTo: document.body,
    global: { components, mocks: { $t: (k: string) => k } }
  })
  mounted.push(wrapper)
  await flushPromises()

  const modal = () => wrapper.findComponent({ name: 'UModal' })
  const isOpen = () => modal().props('open') as boolean
  const values = () => wrapper.findAll('input[data-value]')
  const button = (text: string) => wrapper.findAll('button').find(b => b.text() === text)
  const saveButton = () => wrapper.findAll('[data-modal] button').at(-1)!

  return {
    wrapper,
    isOpen,
    /** Open the edit window for a row with the list's own edit button */
    edit: async (keyPath: string) => {
      await wrapper.find(`[data-row="${keyPath}"] button[data-edit]`).trigger('click')
      await flushPromises()
    },
    /** The + button */
    openNew: async () => {
      await button('admin.translations.addTranslation')!.trigger('click')
      await flushPromises()
    },
    type: async (index: number, value: string) => {
      await values()[index]!.setValue(value)
      await flushPromises()
    },
    value: (index: number) => (values()[index]!.element as HTMLInputElement).value,
    chooseKey: async (key: string) => {
      await wrapper.find('input[data-key]').setValue(key)
      await flushPromises()
    },
    /** Esc / outside tap: UModal asks to close (not awaited — a question may stay open) */
    dismiss: () => { modal().vm.$emit('update:open', false) },
    cancel: async () => { await button('common.cancel')!.trigger('click') },
    save: async () => { await saveButton().trigger('click') },
    saveLoading: () => saveButton().attributes('data-loading') === 'true',
    settle: () => flushPromises()
  }
}

describe('translation edit window — leave guard (#5923)', () => {
  // covers: T1
  it('untouched: closes at once, no question; same after an empty field is focused', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    expect(l.isOpen()).toBe(true)
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(opens).toBe(0)

    await l.edit('greet.hello')
    await l.type(1, '') // fr: empty before, empty now
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(opens).toBe(0)
  })

  // covers: T1
  it('typed value: update:open(false) asks, « Annuler » asks', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    answers = ['stay', 'stay']
    l.dismiss(); await l.settle()
    expect(opens).toBe(1)
    await l.cancel(); await l.settle()
    expect(opens).toBe(2)
    expect(l.isOpen()).toBe(true)
  })

  // covers: T1
  it('"stay" keeps the window and the value; "close without saving" closes with no request', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    answers = ['stay']
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(true)
    expect(l.value(0)).toBe('Hey')

    answers = ['discard']
    await l.cancel(); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // covers: T1
  it('"save and close", valid: one PATCH for an existing override, closed once', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    answers = ['save']
    l.dismiss(); await l.settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/teams/t1/translations-ui/o1', { method: 'PATCH', body: { values: { en: 'Hey' } } })
    expect(l.isOpen()).toBe(false)
    expect(closes).toBe(1)
  })

  // covers: T1
  it('"save and close", valid: one POST for a row with no override yet, closed once', async () => {
    const l = await mountList()
    await l.edit('bye')
    await l.type(1, 'Salut')
    answers = ['save']
    await l.cancel(); await l.settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/teams/t1/translations-ui')
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: { keyPath: 'bye', values: { fr: 'Salut' } } })
    expect(l.isOpen()).toBe(false)
    expect(closes).toBe(1)
  })

  // covers: T1
  it('"save and close" with every value emptied: no request, warning toast, still open, state kept', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, '')
    answers = ['save']
    l.dismiss(); await l.settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(notify.warning).toHaveBeenCalledWith('admin.translations.valueRequired')
    expect(l.isOpen()).toBe(true)
    expect(l.value(0)).toBe('')
    // Still changed: the next close asks again
    answers = ['stay']
    l.dismiss(); await l.settle()
    expect(opens).toBe(2)
  })

  // covers: T1
  it('"save and close", request fails: error toast, still open, typed value kept', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    fetchMock.mockRejectedValueOnce(new Error('boom'))
    answers = ['save']
    l.dismiss(); await l.settle()
    expect(notify.error).toHaveBeenCalledWith('boom')
    expect(l.isOpen()).toBe(true)
    expect(l.value(0)).toBe('Hey')
  })

  // covers: T1
  it('new mode: a chosen key alone asks; nothing chosen and nothing typed closes at once', async () => {
    const l = await mountList()
    await l.openNew()
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(opens).toBe(0)

    await l.openNew()
    await l.chooseKey('thanks')
    answers = ['stay']
    l.dismiss(); await l.settle()
    expect(opens).toBe(1)
    expect(l.isOpen()).toBe(true)
  })

  // covers: T1
  it('while Save runs: closing does nothing; on success closed once, one request', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    const req = deferred()
    fetchMock.mockReturnValueOnce(req.promise)
    await l.save(); await l.settle()
    expect(l.saveLoading()).toBe(true)

    l.dismiss(); await l.settle()
    await l.cancel(); await l.settle()
    await l.save(); await l.settle() // a second tap returns the running save
    expect(opens).toBe(0)
    expect(l.isOpen()).toBe(true)

    req.resolve({}); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(closes).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  // covers: T1
  it("Save's close is for its own opening: a late success leaves a newer window open with its typing", async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    const req = deferred()
    fetchMock.mockReturnValueOnce(req.promise)
    await l.save(); await l.settle()

    await l.edit('bye')
    await l.type(0, 'See ya')
    req.resolve({}); await l.settle()
    expect(l.isOpen()).toBe(true)
    expect(l.value(0)).toBe('See ya')
    expect(opens).toBe(0)
  })

  // covers: T1
  it('the busy mark ends when the window closes, not after the list refresh', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    const reload = deferred<void>()
    refresh.mockReturnValueOnce(reload.promise)
    await l.save(); await l.settle()
    expect(l.isOpen()).toBe(false) // closed, refresh still pending

    await l.edit('bye')
    await l.type(0, 'See ya')
    expect(l.saveLoading()).toBe(false)

    answers = ['stay', 'stay']
    l.dismiss(); await l.settle()
    await l.cancel(); await l.settle()
    expect(opens).toBe(2)

    await l.save(); await l.settle()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: { keyPath: 'bye', values: { en: 'See ya' } } })
    reload.resolve()
    await l.settle()
  })

  // covers: T1
  it('a second close request while the question is open: no second question, no second save', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    const answer = deferred<LeaveAnswer>()
    answers = [answer]
    l.dismiss(); await l.settle()
    l.dismiss(); await l.settle()
    await l.cancel(); await l.settle()
    expect(opens).toBe(1)

    answer.resolve('save'); await l.settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(l.isOpen()).toBe(false)
    expect(closes).toBe(1)
  })

  // covers: T1
  it('close confirmed late: a guard save that ends after another row was opened leaves that window open', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    const req = deferred()
    fetchMock.mockReturnValueOnce(req.promise)
    answers = ['save']
    l.dismiss(); await l.settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await l.edit('bye')
    await l.type(0, 'See ya')
    req.resolve({}); await l.settle()
    expect(l.isOpen()).toBe(true)
    expect(l.value(0)).toBe('See ya')
  })

  // covers: T1
  it('reopening for another row after "close without saving" is not changed (fresh baseline)', async () => {
    const l = await mountList()
    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    answers = ['discard']
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(false)

    await l.edit('bye')
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(opens).toBe(1)
  })

  // covers: T1
  it('beforeunload warns only while the open window holds a change', async () => {
    const l = await mountList()
    const fire = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(fire()).toBe(false)

    await l.edit('greet.hello')
    await l.type(0, 'Hey')
    expect(fire()).toBe(true)

    answers = ['discard']
    l.dismiss(); await l.settle()
    expect(l.isOpen()).toBe(false)
    expect(fire()).toBe(false)
  })
})
