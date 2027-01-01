// @vitest-environment happy-dom
/**
 * P1 (#5092) — the page editor feeds the phone « + » sheet. Mounts the real
 * BlockEditorWithPreview.vue: while a layout block is active (`useActiveLayoutInserter`)
 * it passes CroutonEditorBlocks an `inserterOverride` of that layout's blocks whose
 * `choose` calls `add`; otherwise `null`. It also provides the `'croutonPagesSheetAddsLayoutBlocks'`
 * flag (true below `lg`) that PaneBlockView reads. `useBreakpoints` is stubbed (the viewport);
 * the real layout inserter is covered by crouton-layout's useActiveLayoutInserter.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, inject, nextTick, ref } from 'vue'
import type { Ref } from 'vue'

const smallerThanLg = ref(false)
vi.mock('@vueuse/core', () => ({
  breakpointsTailwind: { lg: 1024 },
  useBreakpoints: () => ({ smaller: (_bp: string) => computed(() => smallerThanLg.value) })
}))

const layoutActive = ref(false)
const layoutItems = ref([
  { id: 'calendar', name: 'Calendar', icon: 'i-lucide-calendar', description: 'A calendar' },
  { id: 'locations', name: 'Locations', icon: 'i-lucide-map-pin', description: 'Places' }
])
const add = vi.fn(() => true)
vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({
    active: computed(() => layoutActive.value),
    items: computed(() => layoutItems.value),
    add,
    panelPresent: ref(false)
  })
}))

const touchStart = vi.fn()
vi.mock('@fyit/crouton-layout/app/composables/useLayoutTouchDrag', () => ({
  useLayoutTouchDrag: () => ({ start: touchStart, dragging: ref(null) })
}))

vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
// The pane view loads the team's saved blocks (#6081): none here.
vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: () => {} }))
vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: {} }))
vi.stubGlobal('useBlockI18n', () => ({ blockName: (d: any) => d.name, blockDescription: (d: any) => d.description }))
vi.stubGlobal('useCroutonBlocks', () => ({ blocksList: ref([]) }))

const BlockEditorWithPreview = (await import('../app/components/Editor/BlockEditorWithPreview.vue')).default

/** Records the override it gets and shows the injected flag. */
const seen: { override: any } = { override: undefined }
const CroutonEditorBlocks = defineComponent({
  name: 'CroutonEditorBlocks',
  props: { inserterOverride: { type: null, default: undefined } },
  setup(props) {
    const flag = inject<Ref<boolean> | undefined>('croutonPagesSheetAddsLayoutBlocks', undefined)
    return () => {
      seen.override = props.inserterOverride
      return h('div', { 'data-editor': '', 'data-flag': String(flag?.value) })
    }
  }
})
const plain = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })

function mountEditor() {
  return mount(BlockEditorWithPreview as any, {
    global: {
      components: {
        CroutonEditorBlocks,
        UAlert: plain('UAlert'),
        UButton: plain('UButton'),
        UTabs: plain('UTabs'),
        UIcon: plain('UIcon'),
        UModal: plain('UModal'),
        USlideover: plain('USlideover'),
        CroutonPagesEditorBlockPropertyPanel: plain('CroutonPagesEditorBlockPropertyPanel'),
        CroutonPagesEditorPreviewFrame: plain('CroutonPagesEditorPreviewFrame')
      }
    }
  })
}

beforeEach(() => {
  smallerThanLg.value = false
  layoutActive.value = false
  add.mockClear()
  touchStart.mockClear()
  seen.override = undefined
})

describe('P1 BlockEditorWithPreview feeds the phone « + » sheet (#5092)', () => {
  // covers: T4
  it('a layout block active → the override lists that layout\'s blocks and choose calls add', async () => {
    layoutActive.value = true
    const w = mountEditor()
    await nextTick()
    const o = seen.override
    expect(o).toBeTruthy()
    expect(o.items).toEqual([
      { type: 'calendar', command: 'calendar', label: 'Calendar', icon: 'i-lucide-calendar', description: 'A calendar', category: 'pages.workspace.blocksPanel.layoutBlocks' },
      { type: 'locations', command: 'locations', label: 'Locations', icon: 'i-lucide-map-pin', description: 'Places', category: 'pages.workspace.blocksPanel.layoutBlocks' }
    ])
    expect(o.subtitle).toBe('pages.workspace.blocksPanel.addingToLayout')
    o.choose({ command: 'calendar' })
    expect(add).toHaveBeenCalledWith('calendar')
    w.unmount()
  })

  // covers: T5 (#5188)
  it('a layout block active → startDrag hands the item to useLayoutTouchDrag().start', async () => {
    layoutActive.value = true
    const w = mountEditor()
    await nextTick()
    const evt = new PointerEvent('pointerdown', { pointerId: 1 })
    seen.override.startDrag({ command: 'calendar', label: 'Calendar', icon: 'i-lucide-calendar' }, evt)
    expect(touchStart).toHaveBeenCalledTimes(1)
    expect(touchStart).toHaveBeenCalledWith('calendar', 'Calendar', 'i-lucide-calendar', evt)
    expect(add).not.toHaveBeenCalled()
    w.unmount()
  })

  // covers: T4
  it('no active layout block → the override is null, and it follows the layout inserter', async () => {
    const w = mountEditor()
    await nextTick()
    expect(seen.override).toBeNull()
    layoutActive.value = true
    await nextTick()
    expect(seen.override?.items).toHaveLength(2)
    layoutActive.value = false
    await nextTick()
    expect(seen.override).toBeNull()
    w.unmount()
  })

  // covers: T4
  it('the provided strip flag follows smaller(\'lg\')', async () => {
    const w = mountEditor()
    await nextTick()
    expect(w.find('[data-editor]').attributes('data-flag')).toBe('false')
    smallerThanLg.value = true
    await nextTick()
    expect(w.find('[data-editor]').attributes('data-flag')).toBe('true')
    w.unmount()
  })
})
