import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, ref, onBeforeUnmount } from 'vue'
import type { CroutonState } from '../../app/composables/useCrouton'
import { showItemHistory } from '../../app/utils/item-history'

// C2 (#4988): Form.vue never draws 'block' entries, but counts them for slideover levels.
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
  USlideover: {
    inheritAttrs: false,
    props: ['class', 'open', 'title', 'description', 'ui', 'side', 'close'],
    setup(props: any) {
      const cls = computed(() => [props.class].flat(Infinity).filter(Boolean).join(' '))
      return { cls }
    },
    template: '<section data-slideover :data-class="cls" :data-title="title" />'
  },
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
  it('does not draw a block entry, and a slideover after it gets level-1', async () => {
    croutonStates.value = [entry('b', 'block'), entry('s', 'slideover')]
    const w = await mountForm()
    const slideovers = w.findAll('[data-slideover]')
    expect(slideovers).toHaveLength(1)
    expect(slideovers[0]!.attributes('data-class')).toContain('crouton-slideover-level-1')
    expect(slideovers[0]!.attributes('data-class')).not.toContain('crouton-slideover-level-0')
  })

  it('with no block entries, two slideovers get level-0 and level-1 as today', async () => {
    croutonStates.value = [entry('s1', 'slideover'), entry('s2', 'slideover')]
    const w = await mountForm()
    const slideovers = w.findAll('[data-slideover]')
    expect(slideovers).toHaveLength(2)
    expect(slideovers[0]!.attributes('data-class')).toContain('crouton-slideover-level-0')
    expect(slideovers[1]!.attributes('data-class')).toContain('crouton-slideover-level-1')
  })

  it('a modal between slideovers does not raise the level', async () => {
    croutonStates.value = [entry('s1', 'slideover'), entry('m', 'modal'), entry('s2', 'slideover')]
    const w = await mountForm()
    const slideovers = w.findAll('[data-slideover]')
    expect(slideovers[1]!.attributes('data-class')).toContain('crouton-slideover-level-1')
  })
})
