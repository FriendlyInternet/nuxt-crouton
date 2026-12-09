import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, ref, onBeforeUnmount } from 'vue'
import type { CroutonState } from '../../app/composables/useCrouton'
import { showItemHistory } from '../../app/utils/item-history'

// C2 (#4988): Form.vue never draws 'block' entries, but counts them for slideover levels.
// F3 (#5047): slideover forms render in CroutonPanel; the level is its `level` prop.
const croutonStates = ref<CroutonState[]>([])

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
    removeState: () => {}
  }),
  useFormatCollections: () => ({ collectionWithCapitalSingular: (c: string) => c }),
  // Form.vue's title helper (#4768) — stubbed with the shape Form.vue reads.
  useCollectionFormLabel: () => ({
    formName: (c: string | null | undefined) => c ?? '',
    formTitle: (action: string, c: string | null | undefined) => `${action} ${c ?? ''}`
  }),
  useT: () => ({ t: (key: string) => key })
})

const entry = (id: string, containerType: CroutonState['containerType']): CroutonState => ({
  id,
  action: containerType === 'block' ? undefined : 'create',
  collection: containerType === 'block' ? null : 'products',
  activeItem: {},
  items: [],
  loading: 'notLoading',
  isOpen: true,
  containerType
})

const stubs = {
  CroutonPanel: {
    props: ['open', 'expanded', 'title', 'description', 'level'],
    emits: ['update:open', 'update:expanded', 'after:leave'],
    template: '<section data-panel :data-level="level" :data-title="title"><slot name="actions" /><slot name="body" /></section>'
  },
  USlideover: { template: '<div data-own-slideover />' },
  UModal: { template: '<div data-modal />' },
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
})

describe('Form.vue slideover levels with block entries', () => {
  // covers: T3
  it('does not draw a block entry, and a slideover after it gets level-1', async () => {
    croutonStates.value = [entry('b', 'block'), entry('s', 'slideover')]
    const w = await mountForm()
    const panels = w.findAll('[data-panel]')
    expect(panels).toHaveLength(1)
    expect(panels[0]!.attributes('data-level')).toBe('1')
  })

  // covers: T3
  it('with no block entries, two slideovers get level-0 and level-1 as today', async () => {
    croutonStates.value = [entry('s1', 'slideover'), entry('s2', 'slideover')]
    const w = await mountForm()
    const panels = w.findAll('[data-panel]')
    expect(panels).toHaveLength(2)
    expect(panels[0]!.attributes('data-level')).toBe('0')
    expect(panels[1]!.attributes('data-level')).toBe('1')
  })

  // covers: T3
  it('a modal between slideovers does not raise the level', async () => {
    croutonStates.value = [entry('s1', 'slideover'), entry('m', 'modal'), entry('s2', 'slideover')]
    const w = await mountForm()
    const panels = w.findAll('[data-panel]')
    expect(panels).toHaveLength(2)
    expect(panels[1]!.attributes('data-level')).toBe('1')
  })
})
