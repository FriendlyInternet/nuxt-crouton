/**
 * #5763 T4 — « Largeur » in a block's settings: the leaf's share of its row, typed as a percent.
 * A committed value is saved at the edit width like a drag (one emit, the selection stays);
 * the value already shown and an emptied field emit nothing; a value kept back to the one
 * already shown remounts the field so it shows that value again; the number follows a drag
 * and the slider; « Il lui faut au moins {width} px. » replaces the block line.
 *
 * Mounts the real `Layout.vue` with the real `useLayoutWidthEdit`, `layout-sizes`,
 * `layout-share` and `startWidth` (as Layout.shown-as.test.ts does). Stubbed: the editor pane
 * (records the edit API), the width slider, the settings sheet (renders its body), Nuxt UI
 * chrome and `useElementSize` — happy-dom has no layout.
 *
 * The `UInputNumber` stub copies the real reka-ui field WITHOUT Nuxt UI's equality guard: it
 * emits the parsed text on Enter AND ON EVERY BLUR, even unchanged (empty text emits
 * `undefined`), and never clamps — so what this test sees is `Layout.vue`'s own guard and
 * clamp. The real field is driven in Layout.width-field.browser.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref, watch, type Ref } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { editAtWidth, pointsOf, setShownAs } from '../../utils/layout-sizes'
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

const block = (id: string, minWidth?: number) => ({
  id, name: id, description: '', icon: '', component: 'TestBlock', ...(minWidth != null ? { minWidth } : {}),
})
const blocks = {
  'a': block('a'),
  'b': block('b'),
  'loc': block('loc', 220),
  'chart': block('chart', 280),
  'bookings-filters': block('bookings-filters', 40),
} as unknown as CroutonLayoutBlockRegistry

let clock = 1_000_000
let mounts = 0
beforeEach(() => {
  g.__measured = ref(0)
  clock = 1_000_000
  mounts = 0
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
const row = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
/** The root split's drawn sizes at `w`. */
const sizesAt = (t: LayoutTree, w: number): number[] => {
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w).root
  return r.type === 'split' ? r.children.map(c => c.defaultSize ?? 100 / r.children.length) : []
}
const expectSizes = (got: number[], want: number[]) => {
  expect(got).toHaveLength(want.length)
  want.forEach((s, i) => expect(got[i]!).toBeCloseTo(s, 1))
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
/** The reka-ui number field without Nuxt UI's guard: emits on Enter and every blur, never clamps. */
const InputNumber = defineComponent({
  name: 'UInputNumber',
  inheritAttrs: false,
  props: { modelValue: { type: Number, default: undefined }, min: { type: Number, default: undefined }, max: { type: Number, default: undefined }, step: { type: Number, default: 1 } },
  emits: ['update:modelValue'],
  setup(p, { emit, attrs }) {
    mounts++
    const text = ref(p.modelValue == null ? '' : String(p.modelValue))
    watch(() => p.modelValue, (v) => {
      text.value = v == null ? '' : String(v)
    })
    const commit = () => emit('update:modelValue', text.value.trim() === '' ? undefined : Number(text.value))
    return () => h('input', {
      'data-testid': attrs['data-testid'],
      'data-value': String(p.modelValue),
      'data-min': String(p.min),
      'data-max': String(p.max),
      'value': text.value,
      'onInput': (e: Event) => {
        text.value = (e.target as HTMLInputElement).value
      },
      'onKeydown': (e: KeyboardEvent) => {
        if (e.key === 'Enter') commit()
      },
      'onBlur': commit,
    })
  },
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
        UTabs: true,
        UBadge: true,
        UButton: slotStub('button'),
        UIcon: true,
        UFormField: slotStub('div'),
        USwitch: true,
        UInputNumber: InputNumber,
        USelect: true,
        UInput: true,
        USeparator: true,
      },
    },
  })
  return { w, api: () => api! }
}

const emits = (w: VueWrapper) => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
const field = (w: VueWrapper) => w.find('[data-testid="width-share"]')
const shown = (w: VueWrapper) => field(w).attributes('data-value')
const text = (w: VueWrapper) => (field(w).element as HTMLInputElement).value
const line = (w: VueWrapper) => w.find('[data-testid="shown-as-line"]').text()
async function select(api: () => LayoutEditApi, path: number[]) {
  api().select(path)
  await nextTick()
}
/** Type `value` and press Enter. */
async function typeEnter(w: VueWrapper, value: string) {
  await field(w).setValue(value)
  await field(w).trigger('keydown', { key: 'Enter' })
  await nextTick()
  clock += 1000
}
/** Click into the field and leave it without typing: the field re-sends its text. */
async function focusAndLeave(w: VueWrapper) {
  await field(w).trigger('focus')
  await field(w).trigger('blur')
  await nextTick()
}
async function slideTo(w: VueWrapper, width: number) {
  if (!w.findComponent(LayoutWidthSlider).exists()) await w.find('[data-testid="layout-sizes-toggle"]').trigger('click')
  w.findComponent(LayoutWidthSlider).vm.$emit('update:width', width)
  await nextTick()
  clock += 1000
}

describe('« Largeur » in the settings (#5763 T4)', () => {
  it('a committed value emits once, saved like a drag; the selection stays; the blur after adds nothing', async () => {
    const { w, api } = start(tree(row([leaf('chart', 50), leaf('loc', 50)])), 1000)
    await nextTick()
    await select(api, [0])
    expect(shown(w)).toBe('50')
    await typeEnter(w, '60')
    const out = emits(w)
    expect(out).toHaveLength(1)
    expectSizes(sizesAt(out[0]!, 1000), [60, 40])
    // At 1000 the edit width is the base: no breakpoint.
    expect(pointsOf(out[0]!)).toEqual([])
    expect(api().selectedPath.value).toBe('0')
    expect(shown(w)).toBe('60')
    // Leaving the field re-sends 60: nothing more.
    await field(w).trigger('blur')
    expect(emits(w)).toHaveLength(1)
  })

  it('the value already shown, a plain focus-and-leave and an emptied field emit nothing', async () => {
    const { w, api } = start(tree(row([leaf('chart', 50), leaf('loc', 50)])), 1000)
    await nextTick()
    await select(api, [0])
    const before = mounts
    await focusAndLeave(w)
    expect(emits(w)).toEqual([])
    expect(mounts).toBe(before)
    await typeEnter(w, '50')
    expect(emits(w)).toEqual([])
    expect(mounts).toBe(before)
    // Emptied: nothing saved, the field remounts and shows 50 again.
    await field(w).setValue('')
    await field(w).trigger('blur')
    await nextTick()
    expect(emits(w)).toEqual([])
    expect(mounts).toBe(before + 1)
    expect(text(w)).toBe('50')
  })

  // #5851: the row is 1000 − 2·12 = 976 wide. Step 11b (title numbers are from before it): the
  // line is one 12 px gap, so the panels share 964 and the floor is the page's 280 − 12:
  // 268 / 964 → 28 % (was 29), and « Locations » 208 / 964 → 22 % leaves 78 (was 77).
  it('5 twice where the least is 29: emits once, then nothing and the field shows 29 again', async () => {
    const { w, api } = start(tree(row([leaf('chart', 50), leaf('loc', 50)])), 1000)
    await nextTick()
    await select(api, [0])
    expect(field(w).attributes('data-min')).toBe('28')
    expect(field(w).attributes('data-max')).toBe('78')
    await typeEnter(w, '5')
    expect(emits(w)).toHaveLength(1)
    expectSizes(sizesAt(emits(w)[0]!, 1000), [28, 72])
    expect(shown(w)).toBe('28')
    const before = mounts
    await typeEnter(w, '5')
    expect(emits(w)).toHaveLength(1)
    expect(mounts).toBe(before + 1)
    expect(text(w)).toBe('28')
  })

  // #5795: a row with a button is drawn with the splitter, so it shows its least (23), not 14.
  // #5851: the row is 1000 − 2·12 = 976 px. Step 11b (title numbers are from before it): its two
  // lines are one 12 px gap each, so the panels share 952 and the floor is 220 − 12: 208 / 952 → 22 %.
  it('a row with a button shows 23, its least: focus-and-leave emits nothing; 5 saves nothing', async () => {
    const model = setShownAs(tree(row([leaf('loc', 10), leaf('bookings-filters', 30), leaf('chart', 60)])), [1], 960, 'button')
    const { w, api } = start(model, 1000)
    await nextTick()
    await select(api, [0])
    expect(shown(w)).toBe('22')
    expect(field(w).attributes('data-min')).toBe('22')
    const before = mounts
    await focusAndLeave(w)
    expect(emits(w)).toEqual([])
    expect(mounts).toBe(before)
    await typeEnter(w, '5')
    expect(emits(w)).toEqual([])
    expect(shown(w)).toBe('22')
  })

  it('below 960 an edit makes a breakpoint', async () => {
    const { w, api } = start(tree(row([leaf('a', 50), leaf('b', 50)])), 356)
    await nextTick()
    await select(api, [0])
    await typeEnter(w, '30')
    const out = emits(w)
    expect(out).toHaveLength(1)
    expect(pointsOf(out[0]!)).toEqual([479])
    expectSizes(sizesAt(out[0]!, 400), [30, 70])
    expectSizes(sizesAt(out[0]!, 1000), [50, 50])
  })

  it('the number follows a drag and the slider', async () => {
    const model = editAtWidth(tree(row([leaf('a', 50), leaf('b', 50)])), 719, v => ({ ...v, root: applySizes(v.root, [], [30, 70]) }))
    const { w, api } = start(model, 1000)
    await nextTick()
    await select(api, [0])
    expect(shown(w)).toBe('50')
    api().resize([], [65, 35])
    await nextTick()
    expect(shown(w)).toBe('65')
    await slideTo(w, 700)
    expect(shown(w)).toBe('30')
  })

  // #5851: the row is 1400 − 2·12 = 1376 wide. Step 11b (title numbers are from before it): the
  // panels share 1376 − 12 = 1364 and the floor is 280 − 12: 268 / 1364 → 20 % (was 21).
  it('shown 1400 / edit 960: the least is from 1400 (21), and typing 10 saves 21 % at the 960 base', async () => {
    const { w, api } = start(tree(row([leaf('chart', 50), leaf('loc', 50)])), 1400)
    await nextTick()
    await select(api, [0])
    expect(field(w).attributes('data-min')).toBe('20')
    await typeEnter(w, '10')
    const out = emits(w)
    expect(out).toHaveLength(1)
    expectSizes(sizesAt(out[0]!, 960), [20, 80])
    expect(pointsOf(out[0]!)).toEqual([])
  })

  it('« Il lui faut au moins 280 px. » replaces the block line; a block with no minWidth keeps it', async () => {
    const { w, api } = start(tree(row([leaf('chart', 50), leaf('a', 50)])), 1000)
    await nextTick()
    await select(api, [0])
    expect(line(w)).toBe('layout.block.widthLeast:{"width":280}')
    expect(w.text()).toContain('layout.block.width')
    await select(api, [1])
    expect(field(w).exists()).toBe(true)
    expect(line(w)).toBe('layout.block.shownBlockLine')
  })

  it('no field for a pane in a column', async () => {
    const { w, api } = start(tree({ type: 'split', direction: 'vertical', children: [leaf('a'), leaf('b')] }), 1000)
    await nextTick()
    await select(api, [0])
    expect(w.find('[data-testid="shown-as-section"]').exists()).toBe(true)
    expect(field(w).exists()).toBe(false)
  })
})
