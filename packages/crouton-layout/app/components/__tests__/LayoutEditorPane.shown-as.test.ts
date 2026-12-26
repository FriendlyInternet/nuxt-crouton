/**
 * #5735 T9 (the pane half of T4) — in the page editor a copy folded by its PANE id keeps
 * the « Replié » badge; a leaf in `editor.buttons` draws one inert published button
 * (`[data-crouton-button]`) in its pane, with no name label and no group dot, and a tap on
 * the pane still selects it. A row with a button and a pane draws a splitter (#5795); a row of
 * only buttons draws none.
 *
 * Mounts the real `LayoutEditorPane.vue` and the real `LayoutBlockButton.vue` under an edit
 * API provided at `LAYOUT_EDIT_KEY`, as `Layout.vue` provides it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { LAYOUT_GROUPS_KEY } from '../../utils/layout-groups'

const blocks = { cal: { id: 'cal', name: 'Calendar', icon: 'i-lucide-calendar', component: 'X', source: 'bookings' } }

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    resolveComponentName: (id: string) => (id in blocks ? 'X' : null),
    sanitizeConfig: () => ({}),
    getBlock: (id: string) => blocks[id as keyof typeof blocks],
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => vi.unstubAllGlobals())

const Badge = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h('span', { 'data-testid': attrs['data-testid'] }, slots.default?.()),
})
const Button = defineComponent({
  inheritAttrs: false,
  props: { label: { type: String, default: '' } },
  setup: p => () => h('button', { type: 'button' }, p.label),
})

function render(node: LayoutNode, lists: { folded?: string[], buttons?: string[] }) {
  const editor: LayoutEditApi = {
    dragging: ref(false),
    selectedPath: ref(null),
    drop: vi.fn(),
    remove: vi.fn(),
    resize: vi.fn(),
    select: vi.fn(),
    ...(lists.folded ? { folded: ref(lists.folded) } : {}),
    ...(lists.buttons ? { buttons: ref(lists.buttons) } : {}),
  }
  const wrapper = mount(LayoutEditorPane, {
    props: { node, path: [0] },
    global: {
      provide: { [LAYOUT_EDIT_KEY as symbol]: editor, [LAYOUT_GROUPS_KEY as symbol]: ref(new Map([['bookings', 0]])) },
      stubs: { UBadge: Badge, UButton: Button, UIcon: true, USplitter: { template: '<div data-testid="splitter" />' }, CroutonLayoutEditorDropZones: true, X: true },
      components: { CroutonLayoutEditorPane: LayoutEditorPane },
    },
  })
  return { wrapper, editor }
}

describe('LayoutEditorPane — block or button at the shown width (#5735)', () => {
  it('a copy folded by its pane id keeps the « Replié » badge; its twin is not folded', () => {
    expect(render({ type: 'leaf', blockId: 'cal', id: 'p1' }, { folded: ['p1'] }).wrapper.find('[data-testid="pane-folded"]').exists()).toBe(true)
    expect(render({ type: 'leaf', blockId: 'cal', id: 'p2' }, { folded: ['p1'] }).wrapper.find('[data-testid="pane-folded"]').exists()).toBe(false)
  })

  it('a block id in the folded list still shows the badge', () => {
    expect(render({ type: 'leaf', blockId: 'cal', id: 'p1' }, { folded: ['cal'] }).wrapper.find('[data-testid="pane-folded"]').exists()).toBe(true)
  })

  it('a leaf in editor.buttons draws one inert button and no label or dot; a tap selects', async () => {
    const { wrapper, editor } = render({ type: 'leaf', blockId: 'cal', id: 'p1' }, { buttons: ['p1'] })
    const pane = wrapper.find('[data-testid="editor-pane"]')
    expect(pane.attributes('data-shown-as')).toBe('button')
    const items = wrapper.findAll('[data-crouton-button]')
    expect(items).toHaveLength(1)
    expect(items[0]!.attributes('inert')).toBeDefined()
    expect(items[0]!.text()).toBe('Calendar')
    expect(wrapper.find('[data-testid="pane-label"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="group-dot"]').exists()).toBe(false)
    await pane.trigger('click')
    expect(editor.select).toHaveBeenCalledWith([0])
  })

  it('folded wins over a button: the pane is drawn with its badge, not as a button', () => {
    const { wrapper } = render({ type: 'leaf', blockId: 'cal', id: 'p1' }, { buttons: ['p1'], folded: ['p1'] })
    expect(wrapper.find('[data-crouton-button]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pane-folded"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="pane-label"]').exists()).toBe(true)
  })

  it('a leaf not in the list draws its label and group dot as before', () => {
    const { wrapper } = render({ type: 'leaf', blockId: 'cal', id: 'p2' }, { buttons: ['p1'] })
    expect(wrapper.find('[data-crouton-button]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pane-label"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="group-dot"]').exists()).toBe(true)
  })

  it('a split with a button draws a splitter (#5795); a row of only buttons draws none, each child keeps its own path', () => {
    const split: LayoutNode = {
      type: 'split',
      direction: 'horizontal',
      children: [{ type: 'leaf', blockId: 'cal', id: 'p1' }, { type: 'leaf', blockId: 'cal', id: 'p2' }],
    }
    const { wrapper } = render(split, { buttons: ['p1'] })
    expect(wrapper.find('[data-testid="splitter"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="editor-button-split"]').exists()).toBe(false)
    // Without a button it is the splitter of today.
    expect(render(split, { buttons: [] }).wrapper.find('[data-testid="splitter"]').exists()).toBe(true)
    // Only buttons: no splitter, no handle.
    const only = render(split, { buttons: ['p1', 'p2'] }).wrapper
    expect(only.find('[data-testid="splitter"]').exists()).toBe(false)
    expect(only.find('[data-testid="editor-button-split"]').exists()).toBe(true)
    expect(only.findAll('[data-testid="editor-pane"]').map(p => p.attributes('data-path'))).toEqual(['0.0', '0.1'])
    expect(only.findAll('[data-crouton-button]')).toHaveLength(2)
  })
})
