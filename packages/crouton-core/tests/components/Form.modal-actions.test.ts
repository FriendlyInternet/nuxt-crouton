import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, ref, onBeforeUnmount } from 'vue'
import type { CroutonState } from '../../app/composables/useCrouton'
import { showItemHistory } from '../../app/utils/item-history'

// #5065: both record-form headers carry an empty `[data-crouton-form-actions]` target that
// CroutonFormActionButton moves Save into. Modal: in a `ms-auto me-8` group (clears the ✕).
const croutonStates = ref<CroutonState[]>([])

Object.assign(globalThis, {
  computed,
  ref,
  onBeforeUnmount,
  showItemHistory,
  useCroutonApps: () => ({ hasApp: () => false }),
  useCollections: () => ({ getConfig: () => undefined }),
  useCrouton: () => ({
    croutonStates,
    close: () => {},
    closeAll: () => {},
    removeState: vi.fn()
  }),
  useCollectionFormLabel: () => ({
    formName: (c: string | null | undefined) => c ?? '',
    formTitle: (action: string, c: string | null | undefined) => `${action} ${c ?? ''}`
  }),
  useT: () => ({ t: (key: string) => key })
})

const entry = (id: string, containerType: CroutonState['containerType']): CroutonState => ({
  id,
  action: 'update',
  collection: 'products',
  activeItem: { id: `item-${id}` },
  items: [],
  loading: 'notLoading',
  isOpen: true,
  containerType
})

const modalUi: any[] = []

const stubs = {
  CroutonPanel: {
    props: ['open', 'expanded', 'title', 'description', 'level'],
    template: '<section data-panel><div data-actions><slot name="actions" /></div><div data-primary><slot name="primary" /></div><slot name="body" /></section>'
  },
  UModal: {
    props: ['open', 'title', 'description', 'size', 'ui'],
    setup(props: any) {
      modalUi.push(props.ui)
      return {}
    },
    template: '<div data-modal><header><slot name="actions" /></header><slot name="body" /></div>'
  },
  UButton: true,
  CroutonLoading: true,
  CroutonFormDynamicLoader: true,
  CollabEditingBadge: true
}

async function mountForm() {
  const Form = (await import('../../app/components/Form.vue')).default
  return mount(Form, { global: { stubs } })
}

beforeEach(() => {
  croutonStates.value = []
  modalUi.length = 0
})

describe('Form.vue header targets for Save (#5065)', () => {
  it('T7: modal — the target sits inside a .ms-auto.me-8 group in the header', async () => {
    croutonStates.value = [entry('m', 'modal')]
    const w = await mountForm()
    const targets = w.find('[data-modal] header').findAll('[data-crouton-form-actions]')
    expect(targets).toHaveLength(1)
    expect(targets[0]!.element.closest('.ms-auto.me-8')).not.toBeNull()
    expect(targets[0]!.element.children).toHaveLength(0)
  })

  it('T7: modal body is p-3 sm:p-4 and sets --crouton-panel-pad', async () => {
    croutonStates.value = [entry('m', 'modal')]
    await mountForm()
    expect(modalUi.at(-1)?.body).toBe('p-3 sm:p-4 [--crouton-panel-pad:0.75rem] sm:[--crouton-panel-pad:1rem]')
  })

  it('T7: side panel — the #primary slot holds the target', async () => {
    croutonStates.value = [entry('s', 'slideover')]
    const w = await mountForm()
    expect(w.find('[data-panel] [data-primary] [data-crouton-form-actions]').exists()).toBe(true)
    expect(w.find('[data-panel] [data-actions] [data-crouton-form-actions]').exists()).toBe(false)
  })
})
