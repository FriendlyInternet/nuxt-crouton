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

beforeEach(() => {
  active.value = true
  items.value = pageBlocks
  insert.mockClear()
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
})

function mountPanel() {
  return mount(BlocksPanel, { global: { components: { UInput, CroutonEditorInserterList } } })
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
