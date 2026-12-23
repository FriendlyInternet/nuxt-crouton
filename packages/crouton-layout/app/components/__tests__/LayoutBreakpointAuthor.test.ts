/**
 * The layout editor works at exact widths (#5602, on #5577's points layer). The editor
 * (L3 breakpoint author) edits with `editAtWidth` at the slider's width, draws its frame
 * from `prepareTiers(toEditorBands(tree))` with `collapseStyle` stripped (folds as side
 * tabs, as published), shows a dot per point (`pointsOf`), moves a point with a number
 * field (`movePoint`) and removes it (`removePoint`), hides the variant and
 * collapse-motion pickers, and gives the frame no per-size variants.
 *
 * Most tests use a props-capturing frame stub; the "real frame" block mounts the real
 * `LayoutResponsiveRenderer` (with `CroutonLayoutRenderer` stubbed to a variants probe).
 * `import.meta.client` is undefined here, so the author's mount guard is already in the
 * past — tests with the real frame assert on the LAST emit after their own click, never
 * on "nothing emitted".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref, type Component } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutBreakpointAuthor from '../LayoutBreakpointAuthor.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'
import { editAtWidth, pointsOf } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'
import { LAYOUT_VARIANTS_KEY } from '../../composables/useCroutonLayoutResponsive'
import en from '../../../i18n/locales/en.json'
import nl from '../../../i18n/locales/nl.json'
import fr from '../../../i18n/locales/fr.json'

type Messages = Record<string, unknown>
const lookup = (messages: Messages, key: string): string | undefined => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Messages)[k] : undefined), messages)
  return typeof v === 'string' ? v : undefined
}
/** Stub the auto-imported `useT` with a real locale file, filling in `{params}`. */
function stubT(messages: Messages) {
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(messages, key)?.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? '')) ?? `[${key}]`,
  }))
}
/** Every leaf key path under an object, e.g. `sizes.narrow`. */
const leafKeys = (o: Messages, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leafKeys(v as Messages, `${prefix}${k}.`) : [`${prefix}${k}`]))

const blocks: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
}

beforeEach(() => {
  const registry = createLayoutStoreRegistry()
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: registry.get, list: registry.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
  // The real frame reads the panel stack (#5015); the editor frame never opens a panel.
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: vi.fn(() => null), close: () => {}, removeState: () => {} }))
  stubT(en)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const UButton = defineComponent({
  props: { label: { type: String, default: '' }, block: { type: Boolean, default: false } },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { class: 'u-button', onClick: () => emit('click') }, [p.label, slots.default?.()])
  },
})
/** `UTabs` with `:content="false"`: one button per item; a click emits its value. */
const UTabs = defineComponent({
  name: 'UTabs',
  props: { items: { type: Array, default: () => [] }, modelValue: { type: [String, Number], default: undefined } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('div', { class: 'u-tabs' }, (p.items as { label: string, value: string }[]).map(i =>
      h('button', { 'class': 'u-tab', 'data-value': i.value, 'aria-selected': String(i.value === p.modelValue), 'onClick': () => emit('update:modelValue', i.value) }, i.label)))
  },
})
/** `USlider`: the test emits `update:modelValue` itself (a drag step, an arrow key). */
const USlider = defineComponent({
  name: 'USlider',
  props: { modelValue: { type: Number, default: 0 }, min: Number, max: Number, step: Number, ui: { type: Object, default: undefined } },
  emits: ['update:modelValue'],
  setup: () => () => h('div', { class: 'u-slider' }),
})
/**
 * `UInputNumber` as Nuxt UI / reka behave: typing changes nothing until Enter or blur,
 * then it emits the typed value; − and + emit right away.
 */
const UInputNumber = defineComponent({
  name: 'UInputNumber',
  inheritAttrs: false,
  props: { modelValue: { type: Number, default: undefined }, min: Number, max: Number, step: Number },
  emits: ['update:modelValue'],
  setup(p, { emit, attrs }) {
    const commit = (e: Event) => emit('update:modelValue', Number((e.target as HTMLInputElement).value))
    return () => h('div', { class: 'u-input-number' }, [
      h('button', { class: 'dec', onClick: () => emit('update:modelValue', (p.modelValue ?? 0) - 1) }, '−'),
      h('input', { 'value': p.modelValue, 'aria-label': attrs['aria-label'], 'onKeydown': (e: KeyboardEvent) => e.key === 'Enter' && commit(e), 'onBlur': commit }),
      h('button', { class: 'inc', onClick: () => emit('update:modelValue', (p.modelValue ?? 0) + 1) }, '+'),
    ])
  },
})
const VariantsProbe = defineComponent({
  setup() {
    const variants = inject(LAYOUT_VARIANTS_KEY, ref({}))
    return () => h('div', { class: 'variants-probe' }, JSON.stringify(variants.value))
  },
})
/** Captures the tree the author hands its frame. */
const FrameStub = defineComponent({
  name: 'FrameStub',
  props: { tree: { type: Object, required: true }, width: { type: Number, default: undefined } },
  setup: () => () => h('div', { class: 'frame-stub' }),
})

function globalWith(frame: Component) {
  return {
    components: {
      UButton,
      UIcon: defineComponent({ render: () => null }),
      USlider,
      UInputNumber,
      USelect: defineComponent({ render: () => h('div', { class: 'u-select' }) }),
      UTabs,
      CroutonLayoutRenderer: VariantsProbe,
      CroutonLayoutResponsiveRenderer: frame,
    },
  }
}

const leaf = (id: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId: id, ...extra })
const pair = (sizes: [number, number], cfg = 'main'): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: [leaf('a', { defaultSize: sizes[0], config: { label: `${cfg}-a` } }), leaf('b', { defaultSize: sizes[1], config: { label: `${cfg}-b` } })],
})
const dragTo = (tree: LayoutTree, w: number, sizes: number[]) =>
  editAtWidth(tree, w, v => ({ ...v, root: applySizes(v.root, [], sizes) }))
/** #5577 T1: 60/40 everywhere, 50/50 up to 850, 40/60 up to 560. */
const s1: LayoutTree = { renderer: 'panes', root: pair([60, 40]) }
const s2 = dragTo(s1, 850, [50, 50])
const s3 = dragTo(s2, 560, [40, 60])

type W = ReturnType<typeof mount>
const lastEmit = (w: W) => {
  const all = w.emitted('update:modelValue') as [LayoutTree][] | undefined
  return all?.[all.length - 1]?.[0]
}
const emitCount = (w: W) => (w.emitted('update:modelValue') ?? []).length
const buttonByText = (w: W, text: string) => w.findAll('button').filter(b => b.text().trim() === text)
/** The per-pane collapse toggle, in block order (a, b). */
const collapseToggles = (w: W) => w.findAll('button').filter(b => ['Collapse', 'Collapsed'].includes(b.text().trim()))
const tabs = (w: W) => w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('Open '))
const simW = (w: W) => Number(w.find('[data-testid="bp-width"]').text().replace('px', ''))
const dots = (w: W) => w.findAll('[data-testid="bp-point"]')
const dotWidths = (w: W) => dots(w).map(d => Number(d.attributes('data-point')))
const dotAt = (w: W, p: number) => w.find(`[data-testid="bp-point"][data-point="${p}"]`)
const shortcuts = (w: W) => w.findAll('[data-testid="bp-shortcut"]')
const panelText = (w: W) => w.find('[data-testid="bp-panel-text"]').text()
const numberField = (w: W) => w.find('.u-input-number')
const slideTo = async (w: W, v: number) => {
  w.findComponent(USlider).vm.$emit('update:modelValue', v)
  await nextTick()
}
const sliderPointerDown = (w: W) => w.find('.u-slider').trigger('pointerdown')
const windowEvent = async (type: string) => {
  window.dispatchEvent(new Event(type))
  await nextTick()
}
/** Feed our last emit back through the v-model, like a parent would. */
async function feedBack(w: W) {
  const out = lastEmit(w)
  if (out && out !== (w.props() as { modelValue?: LayoutTree }).modelValue) await w.setProps({ modelValue: out })
}
const widthsAt = (tree: LayoutTree, t: number) =>
  ((resolveLayoutAtWidth(prepareTiers(tree), t).root as { children: LayoutLeaf[] }).children).map(c => c.defaultSize)
const foldsAt = (tree: LayoutTree, t: number) => resolveLayoutAtWidth(prepareTiers(tree), t).collapsed

describe('LayoutBreakpointAuthor (#5602) — frame tree and controls', () => {
  it('(#4853 T11) the frame gets prepareTiers(toEditorBands(tree)): an old 812 → 720, leaf keeps the main config; nothing emitted on mount', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([50, 50]),
      breakpoints: [{ minWidth: 812, root: pair([30, 70], 'copy'), collapsed: ['a'] }],
    }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: globalWith(FrameStub) })
    await nextTick()
    const frameTree = w.findComponent(FrameStub).props('tree') as LayoutTree
    expect(frameTree).toEqual(prepareTiers(toEditorBands(tree)))
    expect(frameTree.breakpoints).toHaveLength(1)
    expect(frameTree.breakpoints![0]!.minWidth).toBe(720)
    const bpRoot = frameTree.breakpoints![0]!.root as { children: LayoutLeaf[] }
    expect(bpRoot.children[0]!.config).toEqual({ label: 'main-a' })
    expect(bpRoot.children[0]!.defaultSize).toBe(30)
    expect(dotWidths(w)).toEqual([719])
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('(#4853 T12) no pickers, no « Reset this size », no locks-upward bar', () => {
    const at0: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['a'] }, { minWidth: 480, collapsed: [] }] }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: at0, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(w.find('.u-select').exists()).toBe(false)
    expect(w.text()).not.toContain('Collapse motion')
    expect(w.text()).not.toContain('Reset this size')
    expect(w.find('[class*="bg-primary/30"]').exists()).toBe(false)
    expect(w.findAll('button').filter(b => /^(?:Jump to|Click again to delete) /.test(b.attributes('title') ?? ''))).toHaveLength(0)
  })

  it('(#5584 → #5602) a marked tree is drawn at its exact widths with the mark; an edit at 1200 keeps both points', async () => {
    const marked: LayoutTree = {
      renderer: 'panes',
      root: pair([40, 60]),
      breakpoints: [{ minWidth: 561, root: pair([50, 50]) }, { minWidth: 851, root: pair([60, 40]) }],
      exactBreakpoints: true,
    }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: marked, initialWidth: 1200 }, global: globalWith(FrameStub) })
    await nextTick()
    const frameTree = w.findComponent(FrameStub).props('tree') as LayoutTree
    expect(frameTree.exactBreakpoints).toBe(true)
    expect(frameTree.breakpoints!.map(b => b.minWidth)).toEqual([561, 851])
    expect(dotWidths(w)).toEqual([560, 850])
    expect(w.emitted('update:modelValue')).toBeUndefined()

    w.findComponent(FrameStub).vm.$emit('layoutChange', [], [70, 30])
    const out = lastEmit(w)!
    expect(out.exactBreakpoints).toBe(true)
    expect(pointsOf(out)).toEqual([560, 850])
    expect(widthsAt(out, 851)).toEqual([70, 30])
    expect(widthsAt(out, 850)).toEqual([50, 50])
  })
})

describe('LayoutBreakpointAuthor (#5602 T8) — points on the slider', () => {
  const frame = (w: W) => w.findComponent(FrameStub)

  it('a drag at 850 emits #5577 T1\'s tree and shows a dot « 850 »', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s1, initialWidth: 850 }, global: globalWith(FrameStub) })
    expect(dots(w)).toHaveLength(0)
    frame(w).vm.$emit('layoutChange', [], [50, 50])
    const out = lastEmit(w)!
    expect(out).toEqual(s2)
    expect(widthsAt(out, 850)).toEqual([50, 50])
    expect(widthsAt(out, 851)).toEqual([60, 40])
    await feedBack(w)
    expect(dotWidths(w)).toEqual([850])
    expect(dotAt(w, 850).find('[data-testid="bp-point-label"]').text()).toBe('850')
    // A real button, with a text for screen readers.
    expect(dotAt(w, 850).element.tagName).toBe('BUTTON')
    expect(dotAt(w, 850).text()).toContain('Breakpoint at 850 px')
  })

  it('tapping a dot sets the slider and emits nothing; the panel says where a change counts', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 1200 }, global: globalWith(FrameStub) })
    expect(panelText(w)).toBe('The base: counts everywhere above 850 px')
    await dotAt(w, 560).trigger('click')
    expect(simW(w)).toBe(560)
    expect(panelText(w)).toBe('Changes count up to 560 px')
    await dotAt(w, 850).trigger('click')
    expect(simW(w)).toBe(850)
    expect(panelText(w)).toBe('Changes count from 561 to 850 px')
    expect(dotAt(w, 850).attributes('aria-current')).toBe('true')
    await slideTo(w, 700)
    expect(panelText(w)).toBe('Move the line or fold a block to make a breakpoint at 700 px')
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('the shortcuts put the slider at 479, 719, 959 and 960 and show their width, without dots or hints', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 1200 }, global: globalWith(FrameStub) })
    const got: number[] = []
    for (const s of shortcuts(w)) {
      await s.trigger('click')
      got.push(simW(w))
    }
    expect(got).toEqual([479, 719, 959, 960])
    expect(shortcuts(w).map(s => s.text())).toEqual(['Narrow479', 'Medium719', 'Wide959', 'Extra wide960'])
    expect(w.text()).not.toContain('<480')
    expect(w.text()).not.toContain('≥480')
    for (const s of shortcuts(w)) expect(s.find('[data-testid="bp-point"]').exists()).toBe(false)
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('in a window under 560 px the editor opens at 479', () => {
    const before = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 })
    try {
      const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s1 }, global: globalWith(FrameStub) })
      expect(simW(w)).toBe(479)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: before })
    }
  })

  it('dragged to 855 the slider sticks to 850, while an arrow key at 850 gives 851', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 1200 }, global: globalWith(FrameStub) })
    await sliderPointerDown(w)
    await slideTo(w, 855)
    expect(simW(w)).toBe(850)
    await slideTo(w, 870)
    expect(simW(w)).toBe(870)
    await windowEvent('pointerup')
    // No pointer: an arrow key from 850 goes to 851.
    await slideTo(w, 850)
    await slideTo(w, 851)
    expect(simW(w)).toBe(851)
    await slideTo(w, 855)
    expect(simW(w)).toBe(855)
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('at 960 and wider nothing sticks', async () => {
    const at959: LayoutTree = { renderer: 'panes', root: pair([40, 60]), breakpoints: [{ minWidth: 960, root: pair([60, 40]) }] }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: at959, initialWidth: 1200 }, global: globalWith(FrameStub) })
    await sliderPointerDown(w)
    await slideTo(w, 962)
    expect(simW(w)).toBe(962)
    await slideTo(w, 955)
    expect(simW(w)).toBe(959)
    await windowEvent('pointerup')
  })

  it('with a point at 959, « Extra wide » gives 960 and an edit there changes the base', async () => {
    const at959: LayoutTree = { renderer: 'panes', root: pair([40, 60]), breakpoints: [{ minWidth: 960, root: pair([60, 40]) }] }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: at959, initialWidth: 500 }, global: globalWith(FrameStub) })
    expect(dotWidths(w)).toEqual([959])
    await shortcuts(w)[3]!.trigger('click')
    expect(simW(w)).toBe(960)
    expect(numberField(w).exists()).toBe(false)
    // The splitter's reflow after the jump is ignored; wait out the window like a real drag would.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    frame(w).vm.$emit('layoutChange', [], [70, 30])
    const out = lastEmit(w)!
    expect(widthsAt(out, 960)).toEqual([70, 30])
    expect(widthsAt(out, 1600)).toEqual([70, 30])
    expect(widthsAt(out, 959)).toEqual([40, 60])
    expect(pointsOf(out)).toEqual([959])
  })

  it('at 960 and wider there is no number field; at a point there is', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 1200 }, global: globalWith(FrameStub) })
    expect(numberField(w).exists()).toBe(false)
    expect(buttonByText(w, 'Remove this breakpoint')).toHaveLength(0)
    await dotAt(w, 850).trigger('click')
    expect(numberField(w).exists()).toBe(true)
    expect(buttonByText(w, 'Remove this breakpoint')).toHaveLength(1)
  })

  it('the green part runs from the next smaller point up to the slider', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 850 }, global: globalWith(FrameStub) })
    const range = () => (w.find('[data-testid="bp-range"]').element as HTMLElement).style
    const pct = (x: number) => ((x - 320) / (1600 - 320)) * 100
    expect(Number.parseFloat(range().left)).toBeCloseTo(pct(561), 3)
    expect(Number.parseFloat(range().width)).toBeCloseTo(pct(850) - pct(561), 3)
  })

  it('at 960 the green part runs from 851 to 1600', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 960 }, global: globalWith(FrameStub) })
    const range = () => (w.find('[data-testid="bp-range"]').element as HTMLElement).style
    const pct = (x: number) => ((x - 320) / (1600 - 320)) * 100
    expect(Number.parseFloat(range().left)).toBeCloseTo(pct(851), 3)
    expect(Number.parseFloat(range().width)).toBeCloseTo(pct(1600) - pct(851), 3)
  })

  it('the slider draws no fill of its own; the green part sits on its track, behind the handle', () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 850 }, global: globalWith(FrameStub) })
    const ui = w.findComponent(USlider).props('ui') as { range?: string, track?: string }
    expect(ui.range).toBe('bg-transparent')
    expect(ui.track).toBe('bg-transparent')
    const bar = w.find('[data-testid="bp-range"]')
    expect(bar.classes()).toContain('bg-primary')
    expect(bar.classes()).not.toContain('bg-success')
    // On the track: inside the track div (same height and centre as USlider's own track), which lets the pointer through.
    const track = bar.element.parentElement!
    expect(track.className).toContain('h-[8px]')
    expect(track.className).toContain('top-1/2')
    expect(track.className).toContain('pointer-events-none')
    // Behind the handle: the track comes before the slider in the same box.
    expect(track.nextElementSibling?.classList.contains('u-slider')).toBe(true)
  })
})

describe('LayoutBreakpointAuthor (#5602 T9) — moving and removing a point', () => {
  const frame = (w: W) => w.findComponent(FrameStub)

  it('moving with the number field emits once, on Enter; the slider follows', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 850 }, global: globalWith(FrameStub) })
    const input = numberField(w).find('input')
    expect(input.attributes('aria-label')).toBe('Breakpoint width')
    await input.setValue('800')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    await input.trigger('keydown', { key: 'Enter' })
    expect(emitCount(w)).toBe(1)
    const out = lastEmit(w)!
    expect(pointsOf(out)).toEqual([560, 800])
    expect(widthsAt(out, 800)).toEqual([50, 50])
    expect(widthsAt(out, 801)).toEqual([60, 40])
    expect(simW(w)).toBe(800)
    await feedBack(w)
    expect(dotWidths(w)).toEqual([560, 800])
    // Leaving the field with the same value emits nothing more.
    await numberField(w).find('input').trigger('blur')
    expect(emitCount(w)).toBe(1)
    // The splitter's reflow right after the move emits nothing either.
    frame(w).vm.$emit('layoutChange', [], [40, 60])
    expect(emitCount(w)).toBe(1)
  })

  it('a value that did not change emits nothing; + moves the point by 1 px at once', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 850 }, global: globalWith(FrameStub) })
    await numberField(w).find('input').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('update:modelValue')).toBeUndefined()
    await numberField(w).find('.inc').trigger('click')
    expect(emitCount(w)).toBe(1)
    expect(pointsOf(lastEmit(w)!)).toEqual([560, 851])
    expect(simW(w)).toBe(851)
  })

  it('removing makes the dot go away, and the resize event right after it emits nothing', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 850 }, global: globalWith(FrameStub) })
    await buttonByText(w, 'Remove this breakpoint')[0]!.trigger('click')
    expect(emitCount(w)).toBe(1)
    const out = lastEmit(w)!
    expect(pointsOf(out)).toEqual([560])
    expect(widthsAt(out, 850)).toEqual([60, 40])
    await feedBack(w)
    expect(dotWidths(w)).toEqual([560])
    // The splitter re-emits the old 50/50 while it reflows → ignored.
    frame(w).vm.$emit('layoutChange', [], [50, 50])
    expect(emitCount(w)).toBe(1)
    expect(panelText(w)).toBe('Move the line or fold a block to make a breakpoint at 850 px')
  })
})

describe('LayoutBreakpointAuthor (#5560 → #5602) — big to small at a width', () => {
  const frame = (w: W) => w.findComponent(FrameStub)

  it('(T6) a drag at « Medium » (719) leaves 720 and wider as they were; Narrow follows', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([70, 30]) }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 719 }, global: globalWith(FrameStub) })
    frame(w).vm.$emit('layoutChange', [], [60, 40])
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([70, 30])
    expect(widthsAt(out, 960)).toEqual([70, 30])
    expect(widthsAt(out, 719)).toEqual([60, 40])
    expect(widthsAt(out, 480)).toEqual([60, 40])
    expect(widthsAt(out, 0)).toEqual([60, 40])
  })

  it('(T6) folding a block at « Narrow » (479) leaves 480 and wider unfolded', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]) }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 479 }, global: globalWith(FrameStub) })
    await collapseToggles(w)[1]!.trigger('click')
    const out = lastEmit(w)!
    expect(foldsAt(out, 0)).toEqual(['b'])
    expect(foldsAt(out, 479)).toEqual(['b'])
    for (const t of [480, 720, 960]) expect(foldsAt(out, t)).toEqual([])
    expect(pointsOf(out)).toEqual([479])
  })

  it('(T7) a fold below a point keeps the point\'s own widths and leaves wider alone (per setting)', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 850 }, global: globalWith(FrameStub) })
    await collapseToggles(w)[1]!.trigger('click')
    const out = lastEmit(w)!
    expect(foldsAt(out, 850)).toEqual(['b'])
    expect(foldsAt(out, 560)).toEqual(['b'])
    expect(widthsAt(out, 560)).toEqual([40, 60])
    expect(foldsAt(out, 851)).toEqual([])
  })

  it('(T7) a layoutChange with the sizes already shown emits nothing', () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 700 }, global: globalWith(FrameStub) })
    frame(w).vm.$emit('layoutChange', [], [50, 50])
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })
})

/** Today's hard-coded English (before #4972) that must not show in French. */
const OLD_ENGLISH = ['author @', 'overrides @', 'a change adds a checkpoint', 'Narrow', 'Extra wide', 'Container width', 'Remove checkpoint', 'Collapse', 'Jump to', 'Click again to delete', 'Reset this size']
const editorOf = (m: unknown) => (m as { layout: { editor: Messages } }).layout.editor
/** The en values under layout.editor that differ from fr, cut at their first {placeholder}. */
function enOnlyFixedTexts(): string[] {
  const enEditor = editorOf(en)
  const frEditor = editorOf(fr)
  return leafKeys(enEditor)
    .filter(key => lookup(enEditor, key) !== lookup(frEditor, key))
    .map(key => lookup(enEditor, key)!.split('{')[0]!.trim())
}
/** Every title / aria-label value in the mounted author. */
const attrTextsOf = (w: W): string[] =>
  w.findAll('[title],[aria-label]').flatMap(e => [e.attributes('title'), e.attributes('aria-label')]).filter((s): s is string => !!s)

describe('LayoutBreakpointAuthor (#4972) — phone layout, translations, block names', () => {
  const simpleTree: LayoutTree = { renderer: 'panes', root: pair([50, 50]) }

  it('(#4972 P1) the four shortcuts are an even row with no inline left; clicking Wide shows 959px', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: simpleTree, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(w.findAll('.grid-cols-4')).toHaveLength(1)
    const marks = shortcuts(w)
    expect(marks).toHaveLength(4)
    for (const m of marks) expect(m.attributes('style') ?? '').not.toContain('left')
    expect(w.text()).not.toContain('959px')
    await marks[2]!.trigger('click')
    expect(w.text()).toContain('959px')
  })

  it('(#4972 P2) in French no English editor text remains; blocks show their registry name', () => {
    stubT(fr)
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('zz')] },
      breakpoints: [{ minWidth: 720, collapsed: ['zz'] }, { minWidth: 960, collapsed: [] }],
    }
    // Points at 719 and 959; at 959 the panel text, the number field and « Supprimer ce point » show.
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 959 }, global: globalWith(FrameStub) })
    const attrTexts = attrTextsOf(w)
    const all = [w.text(), ...attrTexts].join('\n')
    const forbidden = [...enOnlyFixedTexts(), ...OLD_ENGLISH]
    expect(forbidden.filter(s => all.includes(s))).toEqual([])
    // The French texts are actually there.
    expect(w.text()).toContain('Les modifications comptent de 720 à 959 px')
    expect(w.text()).toContain('Supprimer ce point')
    expect(w.text()).toContain('Point d\'arrêt à 719 px')
    expect(attrTexts).toContain('Largeur du conteneur')
    expect(attrTexts).toContain('Largeur du point d\'arrêt')
    // Block rows: the registry name for a known id, the id for an unknown one.
    expect(w.findAll('span.text-sm.font-medium').map(s => s.text())).toEqual(['A', 'zz'])
  })

  it('(#4972 P2b) the panel line in French: no point yet, the base without points, a point without a smaller one', () => {
    stubT(fr)
    let w = mount(LayoutBreakpointAuthor, { props: { modelValue: simpleTree, initialWidth: 479 }, global: globalWith(FrameStub) })
    expect(panelText(w)).toBe('Déplacez la ligne ou repliez un bloc pour créer un point d\'arrêt à 479 px')
    w.unmount()
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: simpleTree, initialWidth: 1200 }, global: globalWith(FrameStub) })
    expect(panelText(w)).toBe('La base : compte à toutes les largeurs')
    w.unmount()
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 560 }, global: globalWith(FrameStub) })
    expect(panelText(w)).toBe('Les modifications comptent jusqu\'à 560 px')
    w.unmount()
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: s3, initialWidth: 1200 }, global: globalWith(FrameStub) })
    expect(panelText(w)).toBe('La base : compte partout au-dessus de 850 px')
  })

  it('(#4972 P3a) the author root has no pt-16 top space', () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: simpleTree, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(w.classes()).not.toContain('pt-16')
    expect(w.classes()).toContain('p-4')
  })

  it('(#4972 P4) en, nl and fr have the same keys under layout.editor', () => {
    const keysOf = (m: unknown) => leafKeys((m as { layout: { editor: Messages } }).layout.editor).sort()
    expect(keysOf(en).length).toBeGreaterThan(0)
    expect(keysOf(nl)).toEqual(keysOf(en))
    expect(keysOf(fr)).toEqual(keysOf(en))
  })

  it('(#5602) the keys only the four sizes used are gone', () => {
    for (const m of [en, nl, fr]) {
      for (const k of ['editingAt', 'resetSize', 'sizeHasOwn']) expect(lookup(m as Messages, `layout.editor.${k}`), k).toBeUndefined()
    }
  })
})

describe('LayoutBreakpointAuthor (#4853) — with the real frame', () => {
  const real = () => globalWith(LayoutResponsiveRenderer)
  const frameTreeOf = (w: W) => w.findComponent(LayoutResponsiveRenderer).props('tree') as LayoutTree

  it('(#4853 T13) the frame provides no per-size variants at 400 / 800 / 1200', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([50, 50]),
      breakpoints: [
        { minWidth: 0, variants: { a: 'cards' } },
        { minWidth: 720, variants: { a: 'table', b: 'list' } },
      ],
    }
    for (const width of [400, 800, 1200]) {
      const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: width }, global: real() })
      await nextTick()
      const probes = w.findAll('.variants-probe')
      expect(probes.length).toBeGreaterThan(0)
      for (const p of probes) expect(p.text()).toBe('{}')
      w.unmount()
    }
  })

  it('(#4853 T14) a fold at 800 on an old 812 tree makes a point at 800: 720–800 changes, 801 and wider do not', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 812, collapsed: ['a'] }] }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    await collapseToggles(w)[1]!.trigger('click') // pane b
    const out = lastEmit(w)!
    expect(out.exactBreakpoints).toBe(true)
    expect(pointsOf(out)).toEqual([719, 800])

    await w.setProps({ modelValue: out })
    const frame = frameTreeOf(w)
    for (const width of [720, 800]) expect(resolveLayoutAtWidth(frame, width).collapsed.slice().sort()).toEqual(['a', 'b'])
    for (const width of [801, 959, 1200]) expect(resolveLayoutAtWidth(frame, width).collapsed).toEqual(['a'])
    expect(resolveLayoutAtWidth(frame, 719).collapsed).toEqual([])
    expect(dotWidths(w)).toEqual([719, 800])
  })

  it('(#4853 T15) an old 812 checkpoint counts from 720 up: one point at 719; removing it folds a everywhere', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 812, collapsed: ['a'] }] }
    let w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    expect(dotWidths(w)).toEqual([719])
    expect(numberField(w).exists()).toBe(false)
    w.unmount()

    w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 719 }, global: real() })
    await buttonByText(w, 'Remove this breakpoint')[0]!.trigger('click')
    expect(lastEmit(w)!.breakpoints).toEqual([{ minWidth: 0, collapsed: ['a'] }])
  })

  it('(#4853 T16) an in-place collapseStyle is drawn as a side tab, and kept on the next edit', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([50, 50]),
      breakpoints: [{ minWidth: 720, collapsed: ['a'], collapseStyle: 'crt-power-down' }],
    }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    await nextTick()
    for (const bp of frameTreeOf(w).breakpoints ?? []) expect(bp).not.toHaveProperty('collapseStyle')
    expect(tabs(w).map(t => t.attributes('title'))).toContain('Open a')

    await collapseToggles(w)[1]!.trigger('click') // pane b
    const at720 = lastEmit(w)!.breakpoints!.find(b => b.minWidth === 720)!
    expect(at720.collapsed).toEqual(['a', 'b'])
    expect(at720.collapseStyle).toBe('crt-power-down')
  })
})

describe('LayoutBreakpointAuthor (#5015 L3) — where folded blocks open', () => {
  const tab = (w: W, value: string) => w.find(`.u-tab[data-value="${value}"]`)
  const base: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['b'] }] }

  it('(T7) shows the setting with the hint; "Inside the layout" is selected by default', () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: base, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(w.text()).toContain('Folded blocks open')
    expect(w.text()).toContain('For the whole layout, at every size')
    expect(tab(w, 'layout').text()).toBe('Inside the layout')
    expect(tab(w, 'page').text()).toBe('Over the page')
    expect(tab(w, 'layout').attributes('aria-selected')).toBe('true')
  })

  it('(T7) choosing "Over the page" emits the same tree plus foldedOpen: page', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: base, initialWidth: 400 }, global: globalWith(FrameStub) })
    await tab(w, 'page').trigger('click')
    expect(lastEmit(w)).toEqual({ ...base, foldedOpen: 'page' })
  })

  it('(T7) choosing "Inside the layout" emits a tree without the key (deep-equal to the original)', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: { ...base, foldedOpen: 'page' }, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(tab(w, 'page').attributes('aria-selected')).toBe('true')
    await tab(w, 'layout').trigger('click')
    const out = lastEmit(w)!
    expect(out).toEqual(base)
    expect('foldedOpen' in out).toBe(false)
  })

  it('(T7) en, nl and fr have the five new keys', () => {
    for (const m of [en, nl, fr]) {
      for (const k of ['foldedOpen', 'foldedOpenLayout', 'foldedOpenPage', 'foldedOpenHint', 'expandBlock']) {
        expect(lookup(m as Messages, `layout.editor.${k}`), k).toBeTruthy()
      }
    }
    expect(lookup(fr as Messages, 'layout.editor.foldedOpenPage')).toBe('Par-dessus la page')
    expect(lookup(nl as Messages, 'layout.editor.expandBlock')).toBe('{name} openen')
  })
})

describe('LayoutBreakpointAuthor (#5575) — one drag is one edit; preview height', () => {
  const frame = (w: W) => w.findComponent(FrameStub)
  // Narrow and Medium 40/60, Wide 50/50, Extra wide 60/40 — points at 719 and 959.
  const tree: LayoutTree = {
    renderer: 'panes',
    root: pair([60, 40]),
    breakpoints: [{ minWidth: 0, root: pair([40, 60]) }, { minWidth: 720, root: pair([50, 50]) }, { minWidth: 960, root: pair([60, 40]) }],
  }
  const mountAt800 = (t: LayoutTree = tree) =>
    mount(LayoutBreakpointAuthor, { props: { modelValue: t, initialWidth: 800 }, global: globalWith(FrameStub) })
  const pointerDown = (w: W) => w.find('[data-testid="bp-stage"] > div').trigger('pointerdown')
  /** One splitter step, fed back through the v-model like a parent would. */
  async function step(w: W, s: number) {
    frame(w).vm.$emit('layoutChange', [], [s, 100 - s])
    await feedBack(w)
  }
  async function drag(w: W, from: number, to: number) {
    for (let s = from; s >= to; s--) await step(w, s)
  }

  it('(T1) a slow drag at 800 50 → 30 leaves 719 and narrower at 40/60', async () => {
    const w = mountAt800()
    await pointerDown(w)
    await drag(w, 49, 30)
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([30, 70])
    expect(widthsAt(out, 719)).toEqual([40, 60])
    expect(widthsAt(out, 0)).toEqual([40, 60])
    expect(widthsAt(out, 960)).toEqual([60, 40])
  })

  /** T10b: press, drag the wider band 50 → 40 (onto the smaller one's 40/60), let go, then one step to 39 with no new press. */
  async function dragThenReleaseThenStep(release: string) {
    const w = mountAt800()
    await pointerDown(w)
    await drag(w, 49, 40)
    await windowEvent(release)
    await step(w, 39)
    return lastEmit(w)!
  }

  it('(T10b, was T2) after pointerup the next step counts from the current layout: the smaller band follows to 39/61', async () => {
    const out = await dragThenReleaseThenStep('pointerup')
    expect(widthsAt(out, 719)).toEqual([39, 61])
    expect(widthsAt(out, 800)).toEqual([39, 61])
    expect(widthsAt(out, 960)).toEqual([60, 40])
  })

  it('(T10b, was T4) after pointercancel the next step counts from the current layout: the smaller band follows to 39/61', async () => {
    const out = await dragThenReleaseThenStep('pointercancel')
    expect(widthsAt(out, 719)).toEqual([39, 61])
    expect(widthsAt(out, 800)).toEqual([39, 61])
    expect(widthsAt(out, 960)).toEqual([60, 40])
  })

  it('(T3) steps with no pointer down (arrow keys) each count from the current layout', async () => {
    const w = mountAt800()
    await drag(w, 49, 30)
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([30, 70])
    expect(widthsAt(out, 480)).toEqual([30, 70])
  })

  it('(T5) the stage keeps the frame\'s scaled height and the root scrolls', () => {
    const w = mountAt800()
    const stage = w.find('[data-testid="bp-stage"]')
    expect(stage.exists()).toBe(true)
    expect(stage.classes()).toContain('shrink-0')
    expect(stage.classes()).not.toContain('flex-1')
    expect(stage.classes()).not.toContain('min-h-0')
    const transform = (stage.find('div').element as HTMLElement).style.transform
    const scale = Number(/scale\(([\d.]+)\)/.exec(transform)![1])
    expect((stage.element as HTMLElement).style.height).toBe(`${Math.round(520 * scale) + 32}px`)
    expect(w.classes()).toContain('overflow-y-auto')
    expect(w.classes()).toContain('p-4')
  })
})
