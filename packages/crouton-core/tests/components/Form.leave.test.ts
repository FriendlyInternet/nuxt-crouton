/**
 * Form.vue — closing a record form with unsaved changes asks first (#5712 T3).
 *
 * Real Form.vue, Panel.vue, FormActionButton.vue and useLeaveGuard. Stand-ins:
 * - `useOverlay` answers the leave dialog from a script (`overlay.answers`) and counts opens;
 * - `USlideover` / `UModal` are one stand-in built on reka-ui's DialogRoot/DialogContent (what
 *   the real Nuxt UI wrappers hand dismissal to), so Esc and an outside pointerdown go through
 *   reka's real dismiss path and arrive as `update:open(false)`;
 * - the form inside (`CroutonFormDynamicLoader`) copies a generated form: an async
 *   `handleSubmit` that awaits `api.create/update`, then calls `close()`, errors swallowed;
 * - `TestUForm` copies `UForm`: provides the real `formStateInjectionKey` and
 *   `formLoadingInjectionKey` and runs `onSubmitWrapper` (loading true → await → false in
 *   finally). The real UForm can't be imported in this vitest setup (`#imports`).
 *
 * Run: pnpm --filter @fyit/crouton-core exec vitest run tests/components/Form.leave.test.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, provide, readonly, ref, watch, type PropType } from 'vue'
import { DialogContent, DialogDescription, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { formLoadingInjectionKey, formStateInjectionKey } from '#ui/composables/useFormField'
import type { CroutonState } from '../../app/composables/useCrouton'
import { showItemHistory } from '../../app/utils/item-history'
import Form from '../../app/components/Form.vue'
import Panel from '../../app/components/Panel.vue'
import FormActionButton from '../../app/components/FormActionButton.vue'

type LeaveAnswer = 'save' | 'discard' | 'stay'
type Container = 'slideover' | 'modal'

// ── useCrouton stand-in: close() copies useCrouton.ts, including the justSaved skip ──
const croutonStates = ref<CroutonState[]>([])
const removeState = (id: string): void => {
  croutonStates.value = croutonStates.value.filter(s => s.id !== id)
}
// fallow-ignore-next-line complexity -- a line-for-line copy of useCrouton.ts close(); kept identical on purpose
const close = (stateId?: string): void => {
  if (stateId) {
    const state = croutonStates.value.find(s => s.id === stateId)
    if (state) state.isOpen = false
    return
  }
  const top = croutonStates.value[croutonStates.value.length - 1]
  if (top?.justSaved) {
    top.justSaved = false
    return
  }
  if (top) top.isOpen = false
}

// ── useOverlay stand-in: one handle for the whole file (the guard keeps it in a module variable) ──
const overlay = { opens: 0, labels: [] as string[], answers: [] as Array<LeaveAnswer | Promise<LeaveAnswer>> }

// ── the "server" ──
let db: Record<string, { id: string, name: string, note?: string }> = {}
let mutationHandlers: Array<(e: any) => void> = []
const api = {
  create: vi.fn(async (_item: any) => {}),
  update: vi.fn(async (_item: any) => {})
}
let fillAfterMount = false

Object.assign(globalThis, {
  computed,
  ref,
  onBeforeUnmount,
  showItemHistory,
  useCroutonApps: () => ({ hasApp: () => false }),
  useCollections: () => ({ getConfig: () => undefined }),
  useCrouton: () => ({ croutonStates, close, closeAll: () => {}, removeState }),
  useCollectionFormLabel: () => ({
    formName: (c: string | null | undefined) => c ?? '',
    formTitle: (action: string, c: string | null | undefined) => `${action} ${c ?? ''}`
  }),
  useT: () => ({ t: (key: string) => key }),
  useMutationListener: (handler: (e: any) => void) => {
    mutationHandlers.push(handler)
    return () => {}
  },
  useOverlay: () => ({
    create: () => ({
      open: (props: { label: string }) => {
        overlay.opens++
        overlay.labels.push(props.label)
        return Promise.resolve(overlay.answers.shift())
      }
    })
  })
})

// ── UForm copy ──
const TestUForm = defineComponent({
  props: {
    state: { type: Object, required: true },
    onSubmit: { type: Function as PropType<() => Promise<unknown>>, default: undefined },
    item: { type: String, default: 'new' }
  },
  setup(props, { slots }) {
    const loading = ref(false)
    provide(formStateInjectionKey, computed(() => props.state))
    provide(formLoadingInjectionKey, readonly(loading))
    async function onSubmitWrapper(e: Event): Promise<void> {
      e.preventDefault()
      loading.value = true
      try {
        await props.onSubmit?.()
      } finally {
        loading.value = false
      }
    }
    return () => h('form', { 'data-item': props.item, 'onSubmit': onSubmitWrapper }, slots.default?.())
  }
})

// ── a generated form copy ──
const TestForm = defineComponent({
  props: ['collection', 'loading', 'action', 'items', 'activeItem'],
  setup(props) {
    const state = ref<Record<string, any>>({ name: '', note: '', ...props.activeItem })
    // Like forms that fill values after mount (e.g. a members list)
    onMounted(() => {
      if (fillAfterMount) state.value.tags = ['filled']
    })
    async function handleSubmit(): Promise<void> {
      try {
        if (props.action === 'create') {
          await api.create({ ...state.value })
        } else {
          await api.update({ ...state.value })
          db[state.value.id] = { ...db[state.value.id]!, ...state.value }
          // keep-open-after-save marks the panel, and the mutation event retakes the baseline
          const top = croutonStates.value[croutonStates.value.length - 1]
          if (top) top.justSaved = true
          mutationHandlers.forEach(fn => fn({ operation: 'update', collection: props.collection, itemId: state.value.id }))
        }
        close()
      } catch {
        // the generated handleSubmit logs and swallows
      }
    }
    const field = (name: string, required = false) => h('input', {
      name,
      required,
      value: state.value[name],
      onInput: (e: Event) => { state.value[name] = (e.target as HTMLInputElement).value }
    })
    return () => h(TestUForm, { state: state.value, onSubmit: handleSubmit, item: props.activeItem?.id ?? 'new' }, () => [
      field('name', true),
      field('note'),
      h(FormActionButton, { action: props.action, collection: props.collection, loading: 'notLoading' })
    ])
  }
})

// ── USlideover / UModal stand-in on reka-ui's real dialog ──
const DialogStandIn = defineComponent({
  props: {
    open: { type: Boolean, default: false },
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    close: { type: [Boolean, Object], default: true }
  },
  emits: ['update:open', 'after:leave'],
  setup(props, { slots, emit }) {
    watch(() => props.open, (v) => { if (!v) emit('after:leave') })
    return () => h(DialogRoot, { 'open': props.open, 'onUpdate:open': (v: boolean) => emit('update:open', v) }, {
      default: () => h(DialogPortal, null, {
        default: () => h(DialogContent, { 'data-stand-in': '' }, {
          default: () => [
            h(DialogTitle, null, { default: () => props.title }),
            h(DialogDescription, null, { default: () => props.description }),
            h('header', [
              slots.actions?.(),
              props.close !== false
                ? h('button', { 'type': 'button', 'data-modal-close': '', 'onClick': () => emit('update:open', false) })
                : null
            ]),
            slots.body?.()
          ]
        })
      })
    })
  }
})

const UButton = defineComponent({
  inheritAttrs: false,
  setup: (_p, { attrs, slots, emit }) => () => h('button', {
    ...attrs,
    type: (attrs.type as string) ?? 'button',
    onClick: (e: Event) => emit('click', e)
  }, slots.default?.())
})

const mounted: VueWrapper[] = []

function mountForm() {
  const w = mount(Form, {
    attachTo: document.body,
    global: {
      components: { CroutonPanel: Panel, CroutonFormDynamicLoader: TestForm, CroutonActivityItemHistory: { render: () => null } },
      stubs: {
        USlideover: DialogStandIn,
        UModal: DialogStandIn,
        UButton,
        UIcon: true,
        CroutonLoading: true,
        CollabEditingBadge: true
      }
    }
  })
  mounted.push(w)
  return w
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await flushPromises()
    await new Promise(r => setTimeout(r, 0))
  }
  await nextTick()
}

function entry(id: string, containerType: Container, action: 'create' | 'update' = 'update', itemId = 'loc-1'): CroutonState {
  return {
    id,
    action,
    collection: 'locations',
    activeItem: action === 'update' ? { ...db[itemId]! } : {},
    items: [],
    loading: 'notLoading',
    isOpen: true,
    containerType
  } as CroutonState
}

const isOpen = (id: string): boolean => !!croutonStates.value.find(s => s.id === id)?.isOpen
const contents = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-stand-in]')]
const input = (item: string, name = 'name'): HTMLInputElement =>
  document.querySelector<HTMLInputElement>(`form[data-item="${item}"] input[name="${name}"]`)!

/** A real person edits: first a pointerdown inside the form, then input */
async function type(el: HTMLInputElement, value: string): Promise<void> {
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

/** ✕ of the n-th open container (last by default): the panel's ✕ or the modal's own ✕ */
async function tapClose(container: Container, index?: number): Promise<void> {
  const all = contents()
  const content = all[index ?? all.length - 1]!
  const btn = container === 'slideover'
    ? content.querySelector<HTMLButtonElement>('button[title="form.close"]')!
    : content.querySelector<HTMLButtonElement>('button[data-modal-close]')!
  btn.click()
  await settle()
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => { resolve = r })
  return { promise, resolve }
}

beforeEach(() => {
  croutonStates.value = []
  db = { 'loc-1': { id: 'loc-1', name: 'Gent' }, 'loc-2': { id: 'loc-2', name: 'Brugge' } }
  mutationHandlers = []
  overlay.opens = 0
  overlay.labels = []
  overlay.answers = []
  api.create.mockReset()
  api.create.mockImplementation(async () => {})
  api.update.mockReset()
  api.update.mockImplementation(async () => {})
  fillAfterMount = false
})

afterEach(async () => {
  while (mounted.length) mounted.pop()!.unmount()
  document.body.innerHTML = ''
  await settle()
})

for (const container of ['slideover', 'modal'] as const) {
  describe(`Form.vue close asks on unsaved changes — ${container} (#5712)`, () => {
    it('(regression) update, nothing changed, ✕ → closes, no dialog', async () => {
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      input('loc-1').dispatchEvent(new Event('pointerdown', { bubbles: true }))
      await tapClose(container)
      expect(overlay.opens).toBe(0)
      expect(isOpen('s')).toBe(false)
    })

    it('update filled after mount, never touched, ✕ → closes, no dialog', async () => {
      fillAfterMount = true
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await tapClose(container)
      expect(overlay.opens).toBe(0)
      expect(isOpen('s')).toBe(false)
    })

    it('update changed, ✕ → dialog with the form title; stay → still open with the typed value', async () => {
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await type(input('loc-1'), 'Gentbrugge')
      overlay.answers.push('stay')
      await tapClose(container)
      expect(overlay.opens).toBe(1)
      expect(overlay.labels).toEqual(['update locations'])
      expect(isOpen('s')).toBe(true)
      expect(input('loc-1').value).toBe('Gentbrugge')
    })

    it('update changed, ✕ → discard → closed; reopening shows the saved value', async () => {
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await type(input('loc-1'), 'Gentbrugge')
      overlay.answers.push('discard')
      await tapClose(container)
      expect(overlay.opens).toBe(1)
      expect(isOpen('s')).toBe(false)
      expect(api.update).not.toHaveBeenCalled()

      croutonStates.value = [...croutonStates.value, entry('s2', container)]
      await settle()
      expect(input('loc-1').value).toBe('Gent')
    })

    it('update changed, ✕ → save with a slow update → sent once, open while pending, closed after', async () => {
      const d = deferred()
      api.update.mockImplementation(() => d.promise)
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await type(input('loc-1'), 'Gentbrugge')
      overlay.answers.push('save')
      await tapClose(container)
      expect(api.update).toHaveBeenCalledOnce()
      expect(api.update.mock.calls[0]![0]).toMatchObject({ id: 'loc-1', name: 'Gentbrugge' })
      expect(isOpen('s')).toBe(true)

      d.resolve()
      await settle()
      expect(isOpen('s')).toBe(false)
      expect(api.update).toHaveBeenCalledOnce()
      expect(overlay.opens).toBe(1)
    })

    it('create typed, ✕ → save → created once, closed, no second dialog', async () => {
      croutonStates.value = [entry('c', container, 'create')]
      mountForm()
      await settle()
      await type(input('new'), 'Oostende')
      overlay.answers.push('save')
      await tapClose(container)
      expect(api.create).toHaveBeenCalledOnce()
      expect(api.create.mock.calls[0]![0]).toMatchObject({ name: 'Oostende' })
      expect(isOpen('c')).toBe(false)
      expect(overlay.opens).toBe(1)
    })

    it('create with an empty required field, ✕ → save → stays open, not created', async () => {
      croutonStates.value = [entry('c', container, 'create')]
      mountForm()
      await settle()
      await type(input('new', 'note'), 'just a note')
      overlay.answers.push('save')
      await tapClose(container)
      expect(overlay.opens).toBe(1)
      expect(api.create).not.toHaveBeenCalled()
      expect(isOpen('c')).toBe(true)
      expect(input('new', 'note').value).toBe('just a note')
    })

    it('Esc on the content behaves like ✕ (changed → dialog, stay → still open)', async () => {
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await type(input('loc-1'), 'Gentbrugge')
      overlay.answers.push('stay')
      contents()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await settle()
      expect(overlay.opens).toBe(1)
      expect(isOpen('s')).toBe(true)
      expect(contents()).toHaveLength(1)
    })

    it('a pointerdown outside behaves like ✕ (changed → one dialog, stay → still open)', async () => {
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await type(input('loc-1'), 'Gentbrugge')
      overlay.answers.push('stay')
      const outside = document.createElement('div')
      document.body.appendChild(outside)
      outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      await settle()
      expect(overlay.opens).toBe(1)
      expect(isOpen('s')).toBe(true)
      expect(contents()).toHaveLength(1)
    })

    it('(regression) create untouched, ✕ → closes, no dialog; a typed create → dialog', async () => {
      croutonStates.value = [entry('c', container, 'create')]
      mountForm()
      await settle()
      await tapClose(container)
      expect(overlay.opens).toBe(0)
      expect(isOpen('c')).toBe(false)

      croutonStates.value = [...croutonStates.value, entry('c2', container, 'create')]
      await settle()
      await type(input('new'), 'Oostende')
      overlay.answers.push('stay')
      await tapClose(container)
      expect(overlay.opens).toBe(1)
      expect(isOpen('c2')).toBe(true)
    })

    it('(regression) close(stateId) from code on a changed form → closes, no dialog', async () => {
      croutonStates.value = [entry('s', container)]
      mountForm()
      await settle()
      await type(input('loc-1'), 'Gentbrugge')
      close('s')
      await settle()
      expect(overlay.opens).toBe(0)
      expect(isOpen('s')).toBe(false)
    })
  })
}

describe('Form.vue stacked side panels (#5712)', () => {
  it('top changed, ✕ on top → one dialog; discard → top closed, lower open and never asked', async () => {
    // The lower form is changed too, before the top one opens (a tap on it later would be
    // an outside tap for the top panel), so "never asked" means something
    croutonStates.value = [entry('low', 'slideover', 'update', 'loc-1')]
    mountForm()
    await settle()
    await type(input('loc-1'), 'Lower change')
    croutonStates.value = [...croutonStates.value, entry('top', 'slideover', 'update', 'loc-2')]
    await settle()
    expect(contents()).toHaveLength(2)
    await type(input('loc-2'), 'Top change')
    overlay.answers.push('discard')
    await tapClose('slideover', 1)
    expect(overlay.opens).toBe(1)
    expect(isOpen('top')).toBe(false)
    expect(isOpen('low')).toBe(true)
    expect(input('loc-1').value).toBe('Lower change')
    expect(overlay.labels).toEqual(['update locations'])
  })
})
