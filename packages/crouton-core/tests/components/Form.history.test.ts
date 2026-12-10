import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, ref, nextTick, onBeforeUnmount } from 'vue'
import type { CroutonState } from '../../app/composables/useCrouton'
import { showItemHistory } from '../../app/utils/item-history'

// #5037: the edit form's History button + the CroutonPanel it mounts on tap.
const croutonStates = ref<CroutonState[]>([])
const installedApps = ref<string[]>(['events'])
const collectionConfig = ref<Record<string, unknown> | undefined>(undefined)

Object.assign(globalThis, {
  computed,
  ref,
  onBeforeUnmount,
  showItemHistory,
  useCrouton: () => ({
    croutonStates,
    close: () => {},
    closeAll: () => {},
    removeState: () => {}
  }),
  useCroutonApps: () => ({ hasApp: (id: string) => installedApps.value.includes(id) }),
  useCollections: () => ({ getConfig: () => collectionConfig.value }),
  useCollectionFormLabel: () => ({
    formName: (c: string | null | undefined) => c ?? '',
    formTitle: (action: string, c: string | null | undefined) => `${action} ${c ?? ''}`
  }),
  useT: () => ({ t: (key: string) => key })
})

const entry = (
  id: string,
  containerType: CroutonState['containerType'],
  action: CroutonState['action'] = 'update'
): CroutonState => ({
  id,
  action,
  collection: 'bookingsLocations',
  activeItem: action === 'update' ? { id: `item-${id}` } : {},
  items: [],
  loading: 'notLoading',
  isOpen: true,
  containerType
})

const stubs = {
  USlideover: {
    inheritAttrs: false,
    template: '<section data-slideover><slot name="actions" /><slot name="body" /></section>'
  },
  UModal: {
    inheritAttrs: false,
    template: '<div data-modal><slot name="actions" /><slot name="body" /></div>'
  },
  UButton: {
    inheritAttrs: false,
    props: ['icon'],
    emits: ['click'],
    template: '<button :data-icon="icon" @click="$emit(\'click\', $event)" />'
  },
  CroutonPanel: {
    props: ['open', 'title', 'level'],
    // Slideover record forms render in CroutonPanel too (#5047), so the actions slot carries their History button
    template: '<aside data-panel :data-title="title" :data-level="level" :data-open="String(open)"><slot name="actions" /><slot name="body" /></aside>'
  },
  CroutonActivityItemHistory: {
    props: ['collectionName', 'itemId'],
    template: '<div data-item-history :data-collection="collectionName" :data-item="itemId" />'
  },
  CroutonLoading: true,
  CroutonFormDynamicLoader: true,
  CollabEditingBadge: true
}

async function mountForm() {
  const Form = (await import('../../app/components/Form.vue')).default
  return mount(Form, { global: { stubs } })
}

const historyButtons = (w: Awaited<ReturnType<typeof mountForm>>) =>
  w.findAll('button[data-icon="i-lucide-history"]')

beforeEach(() => {
  croutonStates.value = []
  installedApps.value = ['events']
  collectionConfig.value = undefined
})

describe('Form.vue History button (#5037)', () => {
  it('(a) shows one History button on an update slideover when events is installed', async () => {
    croutonStates.value = [entry('s', 'slideover')]
    const w = await mountForm()
    expect(historyButtons(w)).toHaveLength(1)
  })

  it('(b) shows no button on create', async () => {
    croutonStates.value = [entry('s', 'slideover', 'create')]
    const w = await mountForm()
    expect(historyButtons(w)).toHaveLength(0)
  })

  it('(c) shows no button when events is not installed', async () => {
    installedApps.value = []
    croutonStates.value = [entry('s', 'slideover')]
    const w = await mountForm()
    expect(historyButtons(w)).toHaveLength(0)
  })

  it('(d) shows no button when the collection config sets history: false', async () => {
    collectionConfig.value = { history: false }
    croutonStates.value = [entry('s', 'slideover')]
    const w = await mountForm()
    expect(historyButtons(w)).toHaveLength(0)
  })

  it('(e) mounts the panel only on tap, one level above the form, filtered to the item', async () => {
    croutonStates.value = [entry('s1', 'slideover'), entry('s2', 'slideover')]
    const w = await mountForm()
    // The two record forms are panels too (#5047); the history panel is the one titled form.history
    const historyPanels = () => w.findAll('[data-panel][data-title="form.history"]')
    expect(historyPanels()).toHaveLength(0)

    const buttons = historyButtons(w)
    expect(buttons).toHaveLength(2)
    await buttons[1]!.trigger('click')
    await nextTick()

    const panels = historyPanels()
    expect(panels).toHaveLength(1)
    expect(panels[0]!.attributes('data-level')).toBe('2')
    expect(panels[0]!.attributes('data-title')).toBe('form.history')
    expect(panels[0]!.attributes('data-open')).toBe('true')
    const history = w.find('[data-item-history]')
    expect(history.attributes('data-collection')).toBe('bookingsLocations')
    expect(history.attributes('data-item')).toBe('item-s2')
  })

  it('(f) shows the button in a modal edit form', async () => {
    croutonStates.value = [entry('m', 'modal')]
    const w = await mountForm()
    const modal = w.find('[data-modal]')
    expect(modal.findAll('button[data-icon="i-lucide-history"]')).toHaveLength(1)
  })
})
