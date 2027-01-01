/**
 * #6122 T5 — `LayoutEditorPane` under an edit API with `canFold: false` (a saved block's own
 * editor): no child of a row is collapsible, so a drag never folds a block into its button.
 * Without the flag the same row folds as today (`LayoutEditorPane.drag-fold.test.ts`).
 *
 * Mounts the real `LayoutEditorPane.vue`; `USplitter` is a stub that records its `items`.
 *
 * Run: pnpm --filter @fyit/crouton-layout exec vitest run app/components/__tests__/LayoutEditorPane.no-fold.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref, type PropType } from 'vue'
import type { SplitterItem } from '@nuxt/ui'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'

const blocks = {
  a: { id: 'a', name: 'A', icon: 'i-lucide-box', component: 'X' },
  chart: { id: 'chart', name: 'Bookings chart', icon: 'i-lucide-chart', component: 'X', minWidth: 280 },
}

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

const Splitter = defineComponent({
  name: 'USplitter',
  props: { items: { type: Array as PropType<SplitterItem[]>, default: () => [] } },
  emits: ['layout'],
  setup: (p, { slots }) => () => h(
    'div',
    { 'data-testid': 'splitter', 'data-items': JSON.stringify(p.items) },
    p.items.map((_item, index) => h('div', { key: index }, slots.pane?.({ index }))),
  ),
})
const Button = defineComponent({
  inheritAttrs: false,
  props: { label: { type: String, default: '' } },
  setup: p => () => h('button', { type: 'button' }, p.label),
})

const leaf = (blockId: string, id?: string, defaultSize?: number): LayoutNode =>
  ({ type: 'leaf', blockId, ...(id ? { id } : {}), ...(defaultSize != null ? { defaultSize } : {}) })
const row = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })

function render(node: LayoutNode, opts: { canFold?: boolean, buttons?: string[] } = {}) {
  const editor: LayoutEditApi = {
    dragging: ref(false),
    selectedPath: ref(null),
    drop: vi.fn(),
    remove: vi.fn(),
    resize: vi.fn(),
    select: vi.fn(),
    folded: ref([]),
    buttons: ref(opts.buttons ?? []),
    ...(opts.canFold !== undefined ? { canFold: opts.canFold } : {}),
  }
  const wrapper = mount(LayoutEditorPane, {
    props: { node, path: [] },
    global: {
      provide: { [LAYOUT_EDIT_KEY as symbol]: editor },
      stubs: { UBadge: true, UButton: Button, UIcon: true, USplitter: Splitter, CroutonLayoutEditorDropZones: true, CroutonLayoutEditorNestedPane: true, X: true },
      components: { CroutonLayoutEditorPane: LayoutEditorPane },
    },
  })
  return { wrapper, editor }
}

const collapsible = (w: VueWrapper) =>
  (JSON.parse(w.find('[data-testid="splitter"]').attributes('data-items')!) as SplitterItem[]).map(i => !!i.collapsible)

describe('canFold: false — nothing folds by dragging (#6122 T5)', () => {
  // covers: T5
  it('no child of a row is collapsible; a drag reports every child as a block', () => {
    const { wrapper, editor } = render(row([leaf('a', undefined, 50), leaf('chart', undefined, 50)]), { canFold: false })
    expect(collapsible(wrapper)).toEqual([false, false])
    wrapper.findComponent(Splitter).vm.$emit('layout', [40, 60])
    expect(editor.resize).toHaveBeenCalledTimes(1)
    const as = (editor.resize as ReturnType<typeof vi.fn>).mock.calls[0]![2]
    expect(as).toEqual(['block', 'block'])
  })

  // covers: T5
  it('without the flag the same row folds as today', () => {
    expect(collapsible(render(row([leaf('a'), leaf('chart')])).wrapper)).toEqual([false, true])
    expect(collapsible(render(row([leaf('a'), leaf('chart')]), { canFold: true }).wrapper)).toEqual([false, true])
  })
})
