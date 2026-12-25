/**
 * #5735 T5 — a leaf's settings start with « À cette taille »: « Bloc » / « Bouton » at the
 * width the box edits, with the widths the choice counts for. The value follows the slider;
 * a choice emits once (like a drag, at the edit width); the selection stays; a nested box
 * has no section; a folded leaf has neither chosen.
 *
 * Mounts the real `Layout.vue` with the real `useLayoutWidthEdit`, `layout-sizes` and
 * `startWidth` (as Layout.width.test.ts does). Stubbed: the editor pane (records the edit
 * API), the width slider, the settings sheet (renders its body), Nuxt UI chrome, and
 * `useElementSize` — happy-dom has no layout. `UTabs` is a stub that renders its items as
 * buttons and shows its `modelValue`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref, type PropType, type Ref } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { editAtWidth, pointsOf, setShownAs } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'
import { isLeafButton, prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'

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
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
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
const pair = (): LayoutNode => ({ type: 'split', direction: 'vertical', children: [leaf('a', 60), leaf('b', 40)] })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
const withPoint = (t: LayoutTree, w: number, sizes: number[]): LayoutTree =>
  editAtWidth(t, w, v => ({ ...v, root: applySizes(v.root, [], sizes) }))
/** Is the first leaf drawn as a button at `w`? */
const firstIsButton = (t: LayoutTree, w: number) => {
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w)
  const first = (r.root as { children: LayoutLeaf[] }).children[0]!
  return isLeafButton(first, new Set(r.buttons), new Set(r.collapsed))
}

const slotStub = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h(tag, { ...attrs }, slots.default?.()),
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
/** UTabs stand-in: one button per item; the chosen value on the root. */
const Tabs = defineComponent({
  name: 'UTabs',
  inheritAttrs: false,
  props: { items: { type: Array as PropType<{ label: string, value: string }[]>, default: () => [] }, modelValue: { type: String, default: undefined } },
  emits: ['update:modelValue'],
  setup: (p, { emit, attrs }) => () => h('div', { 'data-testid': attrs['data-testid'], 'data-value': p.modelValue ?? '' }, p.items.map(it =>
    h('button', { 'data-tab': it.value, 'onClick': () => emit('update:modelValue', it.value) }, it.label))),
})

function start(model: LayoutTree, measured: number) {
  g.__measured.value = measured
  let api: LayoutEditApi | undefined
  const EditorPane = defineComponent({
    props: { node: { type: Object, required: true } },
    setup() {
      api = inject(LAYOUT_EDIT_KEY)
      return () => h('div', { 'data-testid': 'pane' })
    },
  })
  const w = mount(Layout, {
    props: { modelValue: model },
    global: {
      components: { CroutonLayoutSettingsSheet: Sheet },
      stubs: {
        CroutonLayoutResponsiveRenderer: true,
        CroutonLayoutRenderer: true,
        CroutonLayoutEditorPane: EditorPane,
        LayoutWidthSlider: Slider,
        LayoutPointControls: true,
        UTabs: Tabs,
        UBadge: true,
        UButton: slotStub('button'),
        UIcon: true,
        UFormField: slotStub('div'),
        USwitch: true,
        UInputNumber: true,
        USelect: true,
        UInput: true,
        USeparator: true,
      },
    },
  })
  return { w, api: () => api! }
}

const emits = (w: VueWrapper) => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
const section = (w: VueWrapper) => w.find('[data-testid="shown-as-section"]')
const value = (w: VueWrapper) => w.find('[data-testid="shown-as-tabs"]').attributes('data-value')
const range = (w: VueWrapper) => w.find('[data-testid="shown-as-range"]').text()
const line = (w: VueWrapper) => w.find('[data-testid="shown-as-line"]').text()
async function select(api: () => LayoutEditApi, path: number[]) {
  api().select(path)
  await nextTick()
}
async function slideTo(w: VueWrapper, width: number) {
  if (!w.findComponent(LayoutWidthSlider).exists()) await w.find('[data-testid="layout-sizes-toggle"]').trigger('click')
  w.findComponent(LayoutWidthSlider).vm.$emit('update:width', width)
  await nextTick()
  clock += 1000
}

describe('« À cette taille » in the settings (#5735 T5)', () => {
  it('a 356 px box with no point: « Bloc », « jusqu\'à 479 px », the block line', async () => {
    const { w, api } = start(tree(pair()), 356)
    await nextTick()
    await select(api, [0])
    expect(section(w).exists()).toBe(true)
    // It is the first section of the settings.
    expect(w.find('[data-testid="config-panel"]').element.firstElementChild?.getAttribute('data-testid')).toBe('shown-as-section')
    expect(w.text()).toContain('layout.block.shownAt')
    expect(value(w)).toBe('block')
    expect(range(w)).toBe('layout.block.shownRangeTo:{"to":479}')
    expect(line(w)).toBe('layout.block.shownBlockLine')
    expect(w.text()).not.toContain('layout.block.noOptions')
  })

  it('between two points the range starts after the point below; on the base it says so', async () => {
    const model = withPoint(withPoint(tree(pair()), 719, [50, 50]), 479, [30, 70])
    expect(pointsOf(model)).toEqual([479, 719])
    const { w, api } = start(model, 800)
    await nextTick()
    await select(api, [0])
    await slideTo(w, 719)
    expect(range(w)).toBe('layout.block.shownRangeFromTo:{"from":480,"to":719}')
    await slideTo(w, 600)
    expect(range(w)).toBe('layout.block.shownRangeFromTo:{"from":480,"to":600}')
    await slideTo(w, 1000)
    expect(range(w)).toBe('layout.block.shownRangeBase')
  })

  it('the value follows the slider', async () => {
    const model = setShownAs(tree(pair()), [0], 479, 'button')
    const { w, api } = start(model, 356)
    await nextTick()
    await select(api, [0])
    expect(value(w)).toBe('button')
    expect(line(w)).toBe('layout.block.shownButtonLine')
    await slideTo(w, 1000)
    expect(value(w)).toBe('block')
    await slideTo(w, 400)
    expect(value(w)).toBe('button')
  })

  it('« Bouton » emits exactly once, with the button in the 479 band; the selection stays', async () => {
    const { w, api } = start(tree(pair()), 356)
    await nextTick()
    await select(api, [0])
    await w.find('[data-tab="button"]').trigger('click')
    await nextTick()
    const out = emits(w)
    expect(out).toHaveLength(1)
    expect(firstIsButton(out[0]!, 356)).toBe(true)
    expect(firstIsButton(out[0]!, 479)).toBe(true)
    expect(firstIsButton(out[0]!, 480)).toBe(false)
    expect(pointsOf(out[0]!)).toEqual([479])
    expect(api().selectedPath.value).toBe('0')
    // The box and the sheet now show the button.
    expect(value(w)).toBe('button')
    expect(api().buttons?.value.length).toBe(1)
    // The same choice again emits nothing.
    await w.find('[data-tab="button"]').trigger('click')
    expect(emits(w)).toHaveLength(1)
  })

  it('the choice already shown emits nothing', async () => {
    const { w, api } = start(tree(pair()), 356)
    await nextTick()
    await select(api, [0])
    await w.find('[data-tab="block"]').trigger('click')
    expect(emits(w)).toEqual([])
  })

  it('a nested box (a saved block) has no section', async () => {
    const model = tree({ type: 'split', direction: 'vertical', children: [leaf('a'), { type: 'nested', label: 'Saved', layout: tree(leaf('b')) }] })
    const { w, api } = start(model, 356)
    await nextTick()
    await select(api, [1])
    expect(w.find('[data-testid="config-panel"]').exists()).toBe(true)
    expect(section(w).exists()).toBe(false)
  })

  it('a leaf folded at this width has neither chosen, with the folded line', async () => {
    const model = editAtWidth(tree(pair()), 479, v => ({ ...v, collapsed: ['a'] }))
    const { w, api } = start(model, 356)
    await nextTick()
    await select(api, [0])
    expect(value(w)).toBe('')
    expect(line(w)).toBe('layout.block.shownFoldedLine')
  })
})
