import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, ref, nextTick, onBeforeUnmount } from 'vue'
import type { CroutonState } from '../../app/composables/useCrouton'
import { showItemHistory } from '../../app/utils/item-history'

// #5047: Form.vue's side-panel record forms render in the shared CroutonPanel.
const croutonStates = ref<CroutonState[]>([])
const removeState = vi.fn((id: string) => {
  croutonStates.value = croutonStates.value.filter(s => s.id !== id)
})

Object.assign(globalThis, {
  computed,
  ref,
  onBeforeUnmount,
  showItemHistory,
  // History button (#5037) — off here; Form.history.test.ts covers it
  useCroutonApps: () => ({ hasApp: () => false }),
  useCollections: () => ({ getConfig: () => undefined }),
  useCrouton: () => ({
    croutonStates,
    close: () => {},
    closeAll: () => {},
    removeState
  }),
  useCollectionFormLabel: () => ({
    formName: (c: string | null | undefined) => c ?? '',
    formTitle: (action: string, c: string | null | undefined) => `${action} ${c ?? ''}`
  }),
  useT: () => ({ t: (key: string) => key })
})

const entry = (
  id: string,
  action: CroutonState['action'] = 'update'
): CroutonState => ({
  id,
  action,
  collection: 'products',
  activeItem: action === 'update' ? { id: `item-${id}` } : {},
  items: [],
  loading: 'notLoading',
  isOpen: true,
  containerType: 'slideover'
})

const CroutonPanel = {
  name: 'CroutonPanel',
  props: ['open', 'expanded', 'title', 'description', 'level'],
  emits: ['update:open', 'update:expanded', 'after:leave'],
  template: '<section data-panel :data-level="level" :data-title="title"><slot name="actions" /><slot name="body" /></section>'
}

const stubs = {
  CroutonPanel,
  USlideover: { template: '<div data-own-slideover />' },
  UModal: { template: '<div data-modal />' },
  UButton: true,
  CroutonLoading: true,
  CroutonFormDynamicLoader: true,
  CollabEditingBadge: { template: '<span data-collab-badge />' }
}

async function mountForm() {
  const Form = (await import('../../app/components/Form.vue')).default
  return mount(Form, { global: { stubs } })
}

beforeEach(() => {
  croutonStates.value = []
  removeState.mockClear()
})

describe('Form.vue record forms in CroutonPanel (#5047)', () => {
  // covers: T1
  it('F1: one slideover state renders one CroutonPanel with title, level and the collab badge', async () => {
    croutonStates.value = [entry('s')]
    const w = await mountForm()
    const panels = w.findAll('[data-panel]')
    expect(panels).toHaveLength(1)
    expect(panels[0]!.attributes('data-title')).toBe('update products')
    expect(panels[0]!.attributes('data-level')).toBe('0')
    expect(panels[0]!.find('[data-collab-badge]').exists()).toBe(true)
    expect(w.findAll('[data-own-slideover]')).toHaveLength(0)
  })

  // covers: T1
  it('F1: a create form shows no collab badge', async () => {
    croutonStates.value = [entry('s', 'create')]
    const w = await mountForm()
    const panels = w.findAll('[data-panel]')
    expect(panels).toHaveLength(1)
    expect(panels[0]!.find('[data-collab-badge]').exists()).toBe(false)
    expect(w.findAll('[data-own-slideover]')).toHaveLength(0)
  })

  // covers: T2
  it('F2: update:open false closes, after:leave removes, update:expanded expands', async () => {
    croutonStates.value = [entry('s')]
    const w = await mountForm()
    const panel = w.findComponent(CroutonPanel)

    panel.vm.$emit('update:expanded', true)
    await nextTick()
    expect(croutonStates.value[0]!.isExpanded).toBe(true)

    panel.vm.$emit('update:open', false)
    await nextTick()
    expect(croutonStates.value[0]!.isOpen).toBe(false)

    panel.vm.$emit('after:leave')
    await nextTick()
    expect(removeState).toHaveBeenCalledWith('s')
    expect(croutonStates.value).toHaveLength(0)
    expect(w.findAll('[data-panel]')).toHaveLength(0)
  })
})
