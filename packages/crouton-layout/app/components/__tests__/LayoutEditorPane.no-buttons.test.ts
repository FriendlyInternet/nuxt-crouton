/**
 * #5454 (T1–T3) — a leaf pane in the editor carries no buttons: no ⚙︎, no 🗑, selected
 * or not. It shows its group dot and block name top left, and a tap anywhere on it
 * selects it (which opens its settings, where « Retirer » lives) — never removes.
 *
 * happy-dom mount of the real `LayoutEditorPane.vue` with a recording edit API.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, pathKey } from '../../composables/useCroutonLayoutEdit'
import { LAYOUT_GROUPS_KEY } from '../../utils/layout-groups'
import { LAYOUT_PADDED_KEY } from '../../utils/layout-gap'

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref({}),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
    getBlock: () => ({ name: 'Calendar', source: 'bookings' }),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${Object.values(p).join(',')}` : k) }))
})
afterEach(() => vi.unstubAllGlobals())

const UButton = defineComponent({
  inheritAttrs: false,
  emits: ['click'],
  setup: (_p, { attrs, emit }) => () => h('button', {
    'aria-label': attrs['aria-label'],
    'onClick': (e: MouseEvent) => emit('click', e),
  }),
})

function mountPane(selected: boolean) {
  const editor = {
    selectedPath: ref(selected ? pathKey([1]) : null),
    select: vi.fn(),
    remove: vi.fn(),
    dragging: ref(false),
    drop: vi.fn(),
    resize: vi.fn(),
  }
  const groups = computed(() => new Map([['bookings', 0]]))
  const w = mount(LayoutEditorPane, {
    props: { node: { type: 'leaf', blockId: 'cal' }, path: [1] },
    global: {
      // The pane inside the layout's edge space (#5851) — as `Layout.vue` draws it.
      provide: { [LAYOUT_EDIT_KEY as symbol]: editor, [LAYOUT_GROUPS_KEY as symbol]: groups, [LAYOUT_PADDED_KEY as symbol]: true },
      stubs: { UButton, USplitter: true, CroutonLayoutEditorDropZones: true },
    },
  })
  return { w, editor }
}

describe('LayoutEditorPane — no buttons on the pane (#5454)', () => {
  // covers: T1
  it('an unselected pane renders no button and shows the group dot and the name top left', () => {
    const { w } = mountPane(false)
    expect(w.findAll('button')).toHaveLength(0)
    expect(w.find('[aria-label^="layout.block.configure"]').exists()).toBe(false)
    expect(w.find('[aria-label^="layout.block.remove"]').exists()).toBe(false)
    expect(w.find('[data-testid="pane-toolbar"]').exists()).toBe(false)
    const dot = w.find('[data-testid="group-dot"]')
    expect(dot.exists()).toBe(true)
    expect(w.find('[data-testid="pane-label"]').text()).toBe('Calendar')
    // Dot and name share one top-left label that never takes a tap.
    const label = dot.element.parentElement!
    expect(label.contains(w.find('[data-testid="pane-label"]').element)).toBe(true)
    expect(label.className).toContain('pointer-events-none')
    expect(label.className).toContain('left-2')
  })

  // covers: T2
  it('a selected pane also renders no button', () => {
    const { w } = mountPane(true)
    expect(w.find('[data-testid="editor-pane"]').classes()).toContain('ring-primary')
    expect(w.findAll('button')).toHaveLength(0)
    expect(w.find('[data-testid="pane-label"]').text()).toBe('Calendar')
  })

  // covers: T3
  it('a click on the pane selects it and never removes it', async () => {
    for (const selected of [false, true]) {
      const { w, editor } = mountPane(selected)
      await w.find('[data-testid="editor-pane"]').trigger('click')
      expect(editor.select).toHaveBeenCalledWith([1])
      expect(editor.remove).not.toHaveBeenCalled()
    }
  })
})
