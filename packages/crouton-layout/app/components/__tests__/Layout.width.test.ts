/**
 * #5628 — the page editor's layout box shows ONE width, and a change never touches
 * anything wider than the width it was made for.
 *
 * Mounts the real `Layout.vue` with the real `useLayoutWidthEdit`, `layout-sizes` and
 * `startWidth`. Stubbed: the editor pane (it records the `node` it is handed and the edit
 * API), the width slider (its `v-model:width` is driven from the test), the read-only
 * renderers (they record their props), Nuxt UI chrome, and `useElementSize` — happy-dom
 * has no layout, so the measured canvas width is `measured`.
 *
 * `import.meta.client` is undefined under vitest, so the 600 ms start window is already
 * over; the 400 ms windows (shown-width change, add, remove) are crossed with a
 * `Date.now` spy (`clock`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref, type Ref } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { editAtWidth, pointsOf } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'

const g = globalThis as unknown as { __measured: Ref<number> }
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  const { ref: vref } = await import('vue')
  return {
    ...actual,
    useElementSize: () => ({ width: g.__measured, height: vref(0) }),
    useMediaQuery: () => vref(true),
  }
})

const { default: Layout } = await import('../Layout.vue')
const { default: LayoutWidthSlider } = await import('../LayoutWidthSlider.vue')

const blocks: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock', configSchema: [{ name: 'title', type: 'text' }] },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestBlock' },
}

let clock = 1_000_000
beforeEach(() => {
  g.__measured = ref(0)
  clock = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k) }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const leaf = (id: string, defaultSize?: number): LayoutLeaf => ({ type: 'leaf', blockId: id, ...(defaultSize != null ? { defaultSize } : {}) })
const pair = (sizes: [number, number], direction: 'horizontal' | 'vertical' = 'horizontal'): LayoutNode => ({
  type: 'split',
  direction,
  children: [leaf('a', sizes[0]), leaf('b', sizes[1])],
})
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
/** `t` with a point at `w` whose root sizes are `sizes`. */
const withPoint = (t: LayoutTree, w: number, sizes: number[]): LayoutTree =>
  editAtWidth(t, w, v => ({ ...v, root: applySizes(v.root, [], sizes) }))
/** The root sizes `t` draws at width `w`. */
const sizesAt = (t: LayoutTree, w: number): (number | undefined)[] => {
  const root = resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w).root
  return root.type === 'split' ? root.children.map(c => c.defaultSize) : []
}
/** Every leaf with its path. */
const leavesOf = (n: LayoutNode, at: number[] = []): { blockId: string, path: number[] }[] =>
  n.type === 'split'
    ? n.children.flatMap((c, i) => leavesOf(c, [...at, i]))
    : [{ blockId: n.type === 'leaf' ? n.blockId : '', path: at }]
/** The path of the first leaf showing `blockId`. */
const pathOf = (n: LayoutNode, blockId: string) => leavesOf(n).find(l => l.blockId === blockId)?.path ?? null
const sizesOf = (n: LayoutNode | null | undefined) => (n?.type === 'split' ? n.children.map(c => c.defaultSize) : [])

/** Base 60/40 · 850: 45/55 · 479: 20/80. */
const threeVersions = (): LayoutTree => withPoint(withPoint(tree(pair([60, 40])), 850, [45, 55]), 479, [20, 80])

const slotStub = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h(tag, { ...attrs }, slots.default?.()),
})
const Responsive = defineComponent({
  name: 'CroutonLayoutResponsiveRenderer',
  props: { tree: { type: Object, default: null }, width: { type: Number, default: 0 }, interactive: Boolean, bounded: Boolean },
  setup: () => () => h('div', { 'data-testid': 'responsive' }),
})
const ReadOnly = defineComponent({
  name: 'CroutonLayoutRenderer',
  props: { node: { type: Object, default: null } },
  setup: () => () => h('div', { 'data-testid': 'readonly' }),
})
const Slider = defineComponent({
  name: 'LayoutWidthSlider',
  props: { width: { type: Number, default: 0 }, points: { type: Array, default: () => [] }, pointHere: { type: Number, default: null }, range: { type: Object, default: null } },
  emits: ['update:width'],
  setup: () => () => h('div', { 'data-testid': 'slider' }),
})
const Sheet = defineComponent({
  props: { open: Boolean },
  setup: (p, { slots }) => () => (p.open ? h('div', slots.default?.()) : null),
})
const InputStub = defineComponent({
  name: 'UInput',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup: () => () => h('input'),
})

function start(model: LayoutTree, measured: number) {
  g.__measured.value = measured
  let api: LayoutEditApi | undefined
  const drawnNodes: LayoutNode[] = []
  const EditorPane = defineComponent({
    props: { node: { type: Object, required: true } },
    setup(p) {
      api = inject(LAYOUT_EDIT_KEY)
      return () => {
        drawnNodes.push(p.node as LayoutNode)
        return h('div', { 'data-testid': 'pane' })
      }
    },
  })
  const w = mount(Layout, {
    props: { modelValue: model },
    global: {
      components: { CroutonLayoutResponsiveRenderer: Responsive, CroutonLayoutRenderer: ReadOnly, CroutonLayoutSettingsSheet: Sheet },
      stubs: {
        CroutonLayoutEditorPane: EditorPane,
        LayoutWidthSlider: Slider,
        LayoutPointControls: true,
        UBadge: true,
        UButton: slotStub('button'),
        UIcon: true,
        UFormField: slotStub('div'),
        USwitch: true,
        UInputNumber: true,
        USelect: true,
        UInput: InputStub,
        USeparator: true,
      },
    },
  })
  return { w, api: () => api!, drawn: () => drawnNodes.at(-1) }
}

const emits = (w: VueWrapper) => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
const last = (w: VueWrapper) => emits(w).at(-1)!
async function openSizes(w: VueWrapper) {
  await w.find('[data-testid="layout-sizes-toggle"]').trigger('click')
}
async function slideTo(w: VueWrapper, width: number) {
  w.findComponent(LayoutWidthSlider).vm.$emit('update:width', width)
  await nextTick()
  // Past the 400 ms window a shown-width change opens.
  clock += 1000
}

describe('the page editor shows one width (#5628)', () => {
  // covers: T2
  it('T2 — own 800, points 479 and 850: draws the base; a drag changes the base only', async () => {
    const model = threeVersions()
    const { w, api, drawn } = start(model, 800)
    await nextTick()
    expect(sizesOf(drawn())).toEqual([60, 40])
    api().resize([], [30, 70])
    const out = last(w)
    expect(sizesAt(out, 1280)).toEqual([30, 70])
    expect(sizesAt(out, 850)).toEqual([45, 55])
    expect(sizesAt(out, 479)).toEqual([20, 80])
    expect(pointsOf(out)).toEqual([479, 850])
  })

  // covers: T3
  it('T3 — own 356, no points, blocks under each other: a drag makes a point at 479; wider stays', async () => {
    const model = tree(pair([60, 40], 'vertical'))
    const { w, api, drawn } = start(model, 356)
    await nextTick()
    expect(sizesOf(drawn())).toEqual([60, 40])
    api().resize([], [30, 70])
    const out = last(w)
    expect(pointsOf(out)).toEqual([479])
    expect(sizesAt(out, 479)).toEqual([30, 70])
    expect(sizesAt(out, 480)).toEqual(sizesAt(model, 480))
    expect(sizesAt(out, 1280)).toEqual(sizesAt(model, 1280))
  })

  // covers: T4
  it('T4 — mounting, « Tailles », sliding and closing emit nothing; a drag at 850 makes a point there', async () => {
    const { w, api } = start(tree(pair([60, 40])), 800)
    await nextTick()
    await openSizes(w)
    expect(w.find('[data-testid="layout-sizes-toggle"]').attributes('aria-expanded')).toBe('true')
    // Opens at the width a change goes to: the base on a laptop.
    expect(w.findComponent(LayoutWidthSlider).props('width')).toBe(960)
    await slideTo(w, 850)
    await openSizes(w)
    expect(w.findComponent(LayoutWidthSlider).exists()).toBe(false)
    expect(emits(w)).toEqual([])

    await openSizes(w)
    await slideTo(w, 850)
    api().resize([], [50, 50])
    const out = last(w)
    expect(pointsOf(out)).toEqual([850])
    expect(sizesAt(out, 850)).toEqual([50, 50])
    expect(sizesAt(out, 1280)).toEqual([60, 40])
  })

  // covers: T5
  it('T5 — at 850 with points 479/850: add, remove and a setting keep every point; a drag 100 ms after adding emits nothing', async () => {
    const model = threeVersions()
    const { w, api } = start(model, 800)
    await nextTick()
    await openSizes(w)
    await slideTo(w, 850)

    api().drop([1], 'c', 'right')
    const added = last(w)
    expect(pointsOf(added)).toEqual([479, 850])
    // The splitter's reflow right after the add is not a drag.
    const count = emits(w).length
    clock += 100
    api().resize([], [30, 70])
    expect(emits(w)).toHaveLength(count)

    clock += 1000
    api().select([0])
    await nextTick()
    w.findComponent(InputStub).vm.$emit('update:modelValue', 'Hello')
    await nextTick()
    const configured = last(w)
    expect((configured.root as { children: LayoutLeaf[] }).children[0]!.config).toEqual({ title: 'Hello' })
    expect(pointsOf(configured)).toEqual([479, 850])

    // Remove the block just added: the two blocks left keep their own sizes per width.
    api().remove(pathOf(last(w).root, 'c')!)
    expect(pointsOf(last(w))).toEqual([479, 850])
    expect(sizesAt(last(w), 479)).toEqual([20, 80])
  })

  // covers: T6
  it('T6 — a drag at 700 through the 479 sizes leaves 479 alone and ends as one point at 700 (#5575)', async () => {
    const model = withPoint(tree(pair([60, 40])), 479, [40, 60])
    const { w, api } = start(model, 800)
    await nextTick()
    await openSizes(w)
    await slideTo(w, 700)
    await w.find('[data-testid="layout-frame"]').trigger('pointerdown')
    for (const sizes of [[50, 50], [40, 60], [35, 65]]) {
      api().resize([], sizes)
      await w.setProps({ modelValue: last(w) })
    }
    const out = last(w)
    expect(pointsOf(out)).toEqual([479, 700])
    expect(sizesAt(out, 700)).toEqual([35, 65])
    expect(sizesAt(out, 479)).toEqual([40, 60])
    expect(sizesAt(out, 1280)).toEqual([60, 40])
  })

  // covers: T11
  it('T11 — « Aperçu » draws the responsive renderer at the shown width with the editor tree', async () => {
    const model = threeVersions()
    const { w } = start(model, 800)
    await nextTick()
    const previewBtn = () => w.findAll('button').find(b => b.text() === 'layout.block.preview' || b.text() === 'layout.block.edit')!
    await previewBtn().trigger('click')
    const r = w.findComponent(Responsive)
    expect(r.exists()).toBe(true)
    expect(r.props('width')).toBe(960)
    expect(r.props('tree')).toEqual(model)
    expect(sizesAt(r.props('tree') as LayoutTree, r.props('width') as number)).toEqual([60, 40])
    expect(w.findComponent(ReadOnly).exists()).toBe(false)
    // The width line is hidden while previewing.
    expect(w.find('[data-testid="layout-width-line"]').exists()).toBe(false)

    await previewBtn().trigger('click')
    await openSizes(w)
    await slideTo(w, 850)
    await previewBtn().trigger('click')
    expect(w.findComponent(Responsive).props('width')).toBe(850)
    expect(w.findComponent(ReadOnly).exists()).toBe(false)
  })
})
