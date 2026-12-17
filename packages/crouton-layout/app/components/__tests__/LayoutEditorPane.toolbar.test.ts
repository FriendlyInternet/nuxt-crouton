/**
 * T2 (#5431) — the pane click selects and never deletes; a selected pane's ⚙︎ / 🗑 still work.
 * happy-dom mount, because the browser test's SSR markup carries no click handlers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, pathKey } from '../../composables/useCroutonLayoutEdit'

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref({}),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
    getBlock: () => ({ name: 'Calendar' }),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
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
  const w = mount(LayoutEditorPane, {
    props: { node: { type: 'leaf', blockId: 'cal' }, path: [1] },
    global: { provide: { [LAYOUT_EDIT_KEY as symbol]: editor }, stubs: { UButton, USplitter: true } },
  })
  return { w, editor }
}

describe('LayoutEditorPane toolbar handlers (#5431)', () => {
  it('unselected: a click on the pane selects it and never removes', async () => {
    const { w, editor } = mountPane(false)
    expect(w.find('[data-testid="pane-toolbar"]').exists()).toBe(true)
    await w.find('[data-testid="editor-pane"]').trigger('click')
    expect(editor.select).toHaveBeenCalledWith([1])
    expect(editor.remove).not.toHaveBeenCalled()
  })

  it('selected: 🗑 removes the pane and ⚙︎ selects it', async () => {
    const { w, editor } = mountPane(true)
    await w.find('[aria-label^="layout.block.remove"]').trigger('click')
    expect(editor.remove).toHaveBeenCalledWith([1])
    await w.find('[aria-label^="layout.block.configure"]').trigger('click')
    expect(editor.select).toHaveBeenCalledWith([1])
  })
})
