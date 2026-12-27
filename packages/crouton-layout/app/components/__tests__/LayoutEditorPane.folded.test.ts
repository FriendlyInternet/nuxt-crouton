/**
 * T8 (#5628) — a block folded at the width the page editor shows stays drawn, with a
 * « Replié » badge (`pane-folded`); a block that is not folded there, or an editor that
 * provides no `folded` list, shows none.
 *
 * Mounts the real `LayoutEditorPane.vue` (a leaf) under an edit API provided at
 * `LAYOUT_EDIT_KEY`, as `Layout.vue` provides it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { LAYOUT_PADDED_KEY } from '../../utils/layout-gap'

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref({}),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
    getBlock: (id: string) => ({ name: id.toUpperCase() }),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})
afterEach(() => vi.unstubAllGlobals())

const Badge = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h('span', { 'data-testid': attrs['data-testid'] }, slots.default?.()),
})

function render(blockId: string, folded?: string[]) {
  const editor: LayoutEditApi = {
    dragging: ref(false),
    selectedPath: ref(null),
    drop: vi.fn(),
    remove: vi.fn(),
    resize: vi.fn(),
    select: vi.fn(),
    ...(folded ? { folded: ref(folded) } : {}),
  }
  return mount(LayoutEditorPane, {
    props: { node: { type: 'leaf', blockId }, path: [0] },
    global: {
      // The pane inside the layout's edge space (#5851) — as `Layout.vue` draws it.
      provide: { [LAYOUT_EDIT_KEY as symbol]: editor, [LAYOUT_PADDED_KEY as symbol]: true },
      stubs: { UBadge: Badge, CroutonLayoutEditorDropZones: true },
    },
  })
}

describe('LayoutEditorPane — « Replié » at the shown width (#5628)', () => {
  // covers: T8
  it('a block folded here keeps its pane and shows the badge', () => {
    const w = render('cal', ['cal'])
    expect(w.find('[data-testid="editor-pane"]').exists()).toBe(true)
    expect(w.find('[data-testid="pane-folded"]').text()).toBe('layout.block.folded')
  })
  // covers: T8
  it('a block folded at another width only: no badge', () => {
    expect(render('cal', ['map']).find('[data-testid="pane-folded"]').exists()).toBe(false)
  })
  // covers: T8
  it('an editor without a `folded` list: no badge', () => {
    expect(render('cal').find('[data-testid="pane-folded"]').exists()).toBe(false)
  })
})
