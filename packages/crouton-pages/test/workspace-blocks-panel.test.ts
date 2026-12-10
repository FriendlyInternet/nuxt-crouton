// @vitest-environment happy-dom
/**
 * P1 (#5060) — the pages workspace Blocks panel lists the active editor's blocks in the same
 * groups as the « / » menu, filters on search, and a click inserts through the active editor.
 * Mounts the real BlocksPanel.vue (vitest.config.ts MOUNTED_VUE). The active-inserter module is
 * mocked: its real behaviour is covered in crouton-editor's useActiveBlockInserter.test.ts (E2),
 * and the real insert on a TipTap editor in block-inserter.test.ts (E1).
 * `buildInserterGroups` is the real one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { buildInserterGroups } from '@fyit/crouton-editor/app/utils/block-inserter'
import type { BlockInserterGroup, BlockSuggestionItem } from '@fyit/crouton-editor/app/utils/block-inserter'

const active = ref(true)
const items = ref<BlockSuggestionItem[]>([])
const insert = vi.fn((_item: BlockSuggestionItem) => true)

vi.mock('@fyit/crouton-editor/app/composables/useActiveBlockInserter', () => ({
  useActiveBlockInserter: () => ({ active, items, insert })
}))

// #5091 — the layout inserter. Its real behaviour is covered in crouton-layout's
// useActiveLayoutInserter.test.ts (L1/L2) and Layout.palette.test.ts (L3/L4).
const layoutActive = ref(false)
const layoutItems = ref<{ id: string, name: string, icon: string, description: string }[]>([])
const layoutAdd = vi.fn((_id: string) => true)
const layoutSetDragging = vi.fn((_on: boolean) => {})
const setLayoutPanelPresent = vi.fn((_on: boolean) => {})
vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({
    active: layoutActive,
    items: layoutItems,
    add: layoutAdd,
    setDragging: layoutSetDragging,
    panelPresent: ref(false)
  }),
  setLayoutPanelPresent
}))

const BlocksPanel = (await import('../app/components/Workspace/BlocksPanel.vue')).default

const UInput = defineComponent({
  name: 'UInput',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(p, { emit, attrs }) {
    return () => h('input', {
      ...attrs,
      value: p.modelValue,
      onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value)
    })
  }
})
// Stand-in for Nuxt UI's UButton: like the real one, non-prop attrs (draggable, data-*,
// @click/@dragstart/@dragend) fall through to the root <button>, which shows the label
const UButton = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup(p, { attrs }) {
    return () => h('button', { type: 'button', ...attrs, 'data-icon': p.icon }, p.label)
  }
})
// Stand-in for CroutonEditorInserterList: renders what it is given, emits choose on click
const CroutonEditorInserterList = defineComponent({
  name: 'CroutonEditorInserterList',
  props: {
    groups: { type: Array as () => BlockInserterGroup[], required: true },
    emptyLabel: { type: String, required: true }
  },
  emits: ['choose'],
  setup(p, { emit }) {
    return () => p.groups.length
      ? p.groups.map(g => h('div', { 'data-group': g.category }, g.items.map(i =>
          h('button', { 'data-item': i.label, 'onClick': () => emit('choose', i) }, i.label))))
      : h('p', { 'data-empty': '' }, p.emptyLabel)
  }
})

const pageBlocks: BlockSuggestionItem[] = [
  { type: 'heroBlock', label: 'Hero', category: 'Hero', command: 'insertHeroBlock' },
  { type: 'richTextBlock', label: 'Text', category: 'Content', command: 'insertRichTextBlock' },
  { type: 'cardGridBlock', label: 'Card Grid', category: 'Content', command: 'insertCardGridBlock' },
  { type: 'imageBlock', label: 'Image', category: 'Media', command: 'insertImageBlock' },
  { type: 'ctaBlock', label: 'Call to Action', category: 'Call to Action', command: 'insertCtaBlock' },
  { type: 'sectionBlock', label: 'Section', category: 'Layout', command: 'insertSectionBlock' }
]

const layoutBlocks = [
  { id: 'calendar', name: 'Calendar', icon: 'i-lucide-calendar', description: '' },
  { id: 'bookings-list', name: 'Bookings list', icon: 'i-lucide-list', description: '' },
  { id: 'filters', name: 'Filters', icon: 'i-lucide-filter', description: '' }
]

beforeEach(() => {
  active.value = true
  items.value = pageBlocks
  insert.mockClear()
  layoutActive.value = false
  layoutItems.value = layoutBlocks
  layoutAdd.mockClear()
  layoutSetDragging.mockClear()
  setLayoutPanelPresent.mockClear()
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
})

function mountPanel() {
  return mount(BlocksPanel, { global: { components: { UInput, UButton, CroutonEditorInserterList } } })
}

describe('P1 CroutonPagesWorkspaceBlocksPanel', () => {
  it('renders the groups of buildInserterGroups(items, "") — same as the « / » menu', () => {
    const wrapper = mountPanel()
    const list = wrapper.findComponent(CroutonEditorInserterList)
    expect(list.props('groups')).toEqual(buildInserterGroups(pageBlocks, ''))
    expect(list.props('emptyLabel')).toBe('pages.editor.noBlocksFound')
    expect(wrapper.findAll('[data-group]').map(g => g.attributes('data-group')))
      .toEqual(['Hero', 'Content', 'Media', 'Call to Action', 'Layout'])
  })

  it('typing « card » leaves only Card Grid', async () => {
    const wrapper = mountPanel()
    await wrapper.find('[data-blocks-panel-search]').setValue('card')
    await nextTick()
    expect(wrapper.findAll('[data-item]').map(b => b.attributes('data-item'))).toEqual(['Card Grid'])
  })

  it('choosing Card Grid calls insert with that item', async () => {
    const wrapper = mountPanel()
    await wrapper.find('[data-item="Card Grid"]').trigger('click')
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert).toHaveBeenCalledWith(pageBlocks[2])
  })

  it('the list wrapper prevents mousedown so the editor keeps its selection', () => {
    const wrapper = mountPanel()
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    wrapper.find('[data-item="Card Grid"]').element.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('with no active editor it shows noEditor instead of the list', () => {
    active.value = false
    const wrapper = mountPanel()
    expect(wrapper.findComponent(CroutonEditorInserterList).exists()).toBe(false)
    expect(wrapper.find('[data-blocks-panel-no-editor]').text()).toBe('pages.workspace.blocksPanel.noEditor')
  })

  it('no element in the panel has both flex-1 and overflow-auto (the pill-space e2e selector)', () => {
    const wrapper = mountPanel()
    expect(wrapper.element.querySelectorAll('.flex-1.overflow-auto')).toHaveLength(0)
  })
})

describe('P1 (#5091) the panel follows a selected layout block', () => {
  it('with the layout inserter active it lists the layout blocks as draggable rows, not the page groups', () => {
    layoutActive.value = true
    const wrapper = mountPanel()
    expect(wrapper.findComponent(CroutonEditorInserterList).exists()).toBe(false)
    const rows = wrapper.findAll('[data-layout-block-row]')
    expect(rows.map(r => r.attributes('data-block-id'))).toEqual(['calendar', 'bookings-list', 'filters'])
    expect(rows.every(r => r.attributes('draggable') === 'true')).toBe(true)
    expect(wrapper.findAllComponents(UButton).map(b => b.props('icon')))
      .toEqual(['i-lucide-calendar', 'i-lucide-list', 'i-lucide-filter'])
    expect(wrapper.text()).toContain('pages.workspace.blocksPanel.layoutBlocks')
    expect(wrapper.text()).toContain('pages.workspace.blocksPanel.addingToLayout')
  })

  it('the layout rows do not prevent mousedown (native drag must start)', () => {
    layoutActive.value = true
    const wrapper = mountPanel()
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    wrapper.find('[data-block-id="calendar"]').element.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  it('clicking Calendar calls add("calendar")', async () => {
    layoutActive.value = true
    const wrapper = mountPanel()
    await wrapper.find('[data-block-id="calendar"]').trigger('click')
    expect(layoutAdd).toHaveBeenCalledWith('calendar')
    expect(insert).not.toHaveBeenCalled()
  })

  it('dragstart sets the block MIME and setDragging(true); dragend calls setDragging(false)', async () => {
    layoutActive.value = true
    const wrapper = mountPanel()
    const setData = vi.fn()
    const dataTransfer = { setData, effectAllowed: 'none' }
    const row = wrapper.find('[data-block-id="filters"]')
    await row.trigger('dragstart', { dataTransfer })
    expect(setData).toHaveBeenCalledWith('application/x-crouton-block', 'filters')
    expect(dataTransfer.effectAllowed).toBe('copy')
    expect(layoutSetDragging).toHaveBeenLastCalledWith(true)
    await row.trigger('dragend')
    expect(layoutSetDragging).toHaveBeenLastCalledWith(false)
  })

  it('typing « cal » leaves only Calendar; « zzz » shows noBlocksFound', async () => {
    layoutActive.value = true
    const wrapper = mountPanel()
    await wrapper.find('[data-blocks-panel-search]').setValue('cal')
    await nextTick()
    expect(wrapper.findAll('[data-layout-block-row]').map(r => r.text())).toEqual(['Calendar'])
    await wrapper.find('[data-blocks-panel-search]').setValue('zzz')
    await nextTick()
    expect(wrapper.findAll('[data-layout-block-row]')).toHaveLength(0)
    expect(wrapper.find('[data-empty]').text()).toBe('pages.editor.noBlocksFound')
  })

  it('inactive → the page groups as before', () => {
    const wrapper = mountPanel()
    expect(wrapper.findAll('[data-layout-block-row]')).toHaveLength(0)
    expect(wrapper.findComponent(CroutonEditorInserterList).exists()).toBe(true)
  })

  it('mount sets panelPresent true and unmount sets it false', () => {
    const wrapper = mountPanel()
    expect(setLayoutPanelPresent).toHaveBeenLastCalledWith(true)
    wrapper.unmount()
    expect(setLayoutPanelPresent).toHaveBeenLastCalledWith(false)
  })
})
