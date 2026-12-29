/**
 * #5795 T4 — `LayoutEditorPane`: which children of a row fold into their button by dragging
 * (`collapsible` on their `SplitterItem`), what a drag reports per child, and where the split
 * is still drawn without a splitter.
 *
 * Mounts the real `LayoutEditorPane.vue` under an edit API at `LAYOUT_EDIT_KEY`, as `Layout.vue`
 * provides it. `USplitter` is a stub that records the `items` it gets and can send a `layout`
 * as the real one does on a drag. The real splitter is covered in Chrome by
 * `Layout.drag-fold.browser.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref, type PropType } from 'vue'
import type { SplitterItem } from '@nuxt/ui'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'
import { resizeRow } from '../../utils/layout-sizes'

const blocks = {
  a: { id: 'a', name: 'A', icon: 'i-lucide-box', component: 'X' },
  b: { id: 'b', name: 'B', icon: 'i-lucide-box', component: 'X' },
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

/** Records the items of every render; the last one is what the splitter draws. */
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
const col = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })

function render(node: LayoutNode, lists: { folded?: string[], buttons?: string[] } = {}) {
  const editor: LayoutEditApi = {
    dragging: ref(false),
    selectedPath: ref(null),
    drop: vi.fn(),
    remove: vi.fn(),
    resize: vi.fn(),
    select: vi.fn(),
    folded: ref(lists.folded ?? []),
    buttons: ref(lists.buttons ?? []),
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

/** The items of the outer splitter. */
const itemsOf = (w: VueWrapper): SplitterItem[] => JSON.parse(w.find('[data-testid="splitter"]').attributes('data-items')!)
const collapsible = (w: VueWrapper) => itemsOf(w).map(i => !!i.collapsible)
const hasSplitter = (w: VueWrapper) => w.find('[data-testid="splitter"]').exists()
const hasButtonSplit = (w: VueWrapper) => w.find('[data-testid="editor-button-split"]').exists()

describe('which children fold by dragging (#5795 T4)', () => {
  it('a block with a minWidth wider than its button folds; a block without a minWidth does not', () => {
    expect(collapsible(render(row([leaf('a'), leaf('chart')])).wrapper)).toEqual([false, true])
  })

  it('a block folded with « Replier » does not fold by dragging', () => {
    expect(collapsible(render(row([leaf('a'), leaf('chart')]), { folded: ['chart'] }).wrapper)).toEqual([false, false])
  })

  it('a sub-split and a nested box do not fold', () => {
    const nested: LayoutNode = { type: 'nested', layout: { renderer: 'panes', root: leaf('chart') } } as LayoutNode
    expect(collapsible(render(row([leaf('chart'), row([leaf('chart'), leaf('a')]), nested])).wrapper)).toEqual([true, false, false])
  })

  it('a button whose block has no minWidth is collapsible; a drag open reports « block » and its share stays above 0', async () => {
    const node = row([leaf('chart', undefined, 50), leaf('a', 'pa', 50)])
    const { wrapper, editor } = render(node, { buttons: ['pa'] })
    expect(hasSplitter(wrapper)).toBe(true)
    expect(collapsible(wrapper)).toEqual([true, true])
    wrapper.findComponent(Splitter).vm.$emit('layout', [40, 60])
    expect(editor.resize).toHaveBeenCalledTimes(1)
    const [path, sizes, as] = (editor.resize as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(path).toEqual([])
    expect(as).toEqual(['block', 'block'])
    // Saved through the real `resizeRow`: a block again, with a share above 0.
    const tree: LayoutTree = { renderer: 'panes', root: node, breakpoints: [{ minWidth: 0, buttons: ['pa'] }] }
    const out = resizeRow(tree, 1000, path, sizes, as)
    const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(out)), 1000)
    expect(r.buttons).toEqual([])
    const shares = (r.root as { children: { defaultSize?: number }[] }).children.map(c => c.defaultSize ?? 0)
    expect(shares[1]).toBeGreaterThan(0)
  })

  it('a drag of a row with no foldable child still reports a state per leaf', () => {
    const { wrapper, editor } = render(row([leaf('a', undefined, 50), leaf('b', undefined, 50)]))
    wrapper.findComponent(Splitter).vm.$emit('layout', [30, 70])
    expect(editor.resize).toHaveBeenCalledWith([], [30, 70], ['block', 'block'])
  })

  it('a vertical split saves its sizes as before, with no states', () => {
    const { wrapper, editor } = render(col([leaf('a', undefined, 50), leaf('b', undefined, 50)]))
    wrapper.findComponent(Splitter).vm.$emit('layout', [30, 70])
    expect(editor.resize).toHaveBeenCalledWith([], [30, 70])
  })
})

describe('where the split is drawn without a splitter (#5795 T4)', () => {
  it('a row with a button leaf → the splitter', () => {
    const { wrapper } = render(row([leaf('a'), leaf('chart', 'p1')]), { buttons: ['p1'] })
    expect(hasSplitter(wrapper)).toBe(true)
    expect(hasButtonSplit(wrapper)).toBe(false)
  })

  it('a row with a block plus a buttons-only sub-split → the splitter; that child is held (minSize === maxSize) and does not fold', () => {
    const { wrapper } = render(row([leaf('chart'), col([leaf('a', 'p1'), leaf('b', 'p2')])]), { buttons: ['p1', 'p2'] })
    expect(hasSplitter(wrapper)).toBe(true)
    const item = itemsOf(wrapper)[1]!
    expect(item.minSize).toBe(item.maxSize)
    expect(item.collapsible).toBeFalsy()
    expect(wrapper.find('[data-testid="editor-button-measure"][data-index="1"]').exists()).toBe(true)
  })

  it('a row of only buttons → the button split', () => {
    const { wrapper } = render(row([leaf('a', 'p1'), leaf('chart', 'p2')]), { buttons: ['p1', 'p2'] })
    expect(hasSplitter(wrapper)).toBe(false)
    expect(hasButtonSplit(wrapper)).toBe(true)
  })

  it('a vertical split with a direct buttons-only child → the button split', () => {
    const { wrapper } = render(col([leaf('a'), leaf('chart', 'p1')]), { buttons: ['p1'] })
    expect(hasSplitter(wrapper)).toBe(false)
    expect(hasButtonSplit(wrapper)).toBe(true)
  })

  // #5912 T2/T3 — a buttons-only child is never drawn as its own split: its leaves are items of the parent.
  it('a vertical split over a row of two buttons → one button split, the buttons are its direct items (#5912)', () => {
    const { wrapper } = render(col([row([leaf('a', 'p1'), leaf('b', 'p2')]), leaf('chart')]), { buttons: ['p1', 'p2'] })
    const splits = wrapper.findAll('[data-testid="editor-button-split"]')
    expect(splits).toHaveLength(1)
    for (const p of ['0.0', '0.1']) {
      const pane = splits[0]!.find(`[data-path="${p}"]`)
      expect(pane.exists()).toBe(true)
      // pane → its item wrapper → the one button split
      expect(pane.element.parentElement!.parentElement).toBe(splits[0]!.element)
    }
  })

  it('a row with a block plus a column of two buttons → the held panel draws both buttons with no split of their own (#5912)', () => {
    const { wrapper } = render(row([leaf('chart'), col([leaf('a', 'p1'), leaf('b', 'p2')])]), { buttons: ['p1', 'p2'] })
    expect(hasSplitter(wrapper)).toBe(true)
    const item = itemsOf(wrapper)[1]!
    expect(item.minSize).toBe(item.maxSize)
    const measure = wrapper.find('[data-testid="editor-button-measure"][data-index="1"]')
    expect(measure.exists()).toBe(true)
    expect(measure.find('[data-path="1.0"]').exists()).toBe(true)
    expect(measure.find('[data-path="1.1"]').exists()).toBe(true)
    expect(measure.find('[data-testid="editor-button-split"]').exists()).toBe(false)
    expect(measure.find('[data-testid="editor-stack"]').exists()).toBe(false)
  })

  it('a vertical split with a button only deeper → the splitter', () => {
    const { wrapper } = render(col([leaf('a'), row([leaf('b'), leaf('chart', 'p1')])]), { buttons: ['p1'] })
    expect(hasButtonSplit(wrapper)).toBe(false)
    // The outer vertical split and the inner row are both splitters.
    expect(wrapper.findAll('[data-testid="splitter"]').length).toBeGreaterThanOrEqual(1)
  })
})
