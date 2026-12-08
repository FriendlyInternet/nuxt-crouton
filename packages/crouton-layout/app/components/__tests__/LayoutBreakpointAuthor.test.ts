/**
 * The layout editor works in the four layout sizes (#4853). The editor (L3 breakpoint
 * author) writes and removes on `snapBreakpoints(tree)` at `snapTier(slider)`, draws its
 * frame from `prepareTiers(tree)` with `collapseStyle` stripped (folds as side tabs, as
 * published), hides the variant and collapse-motion pickers, and gives the frame no
 * per-size variants.
 *
 * T11/T12 use a props-capturing frame stub; T13–T16 mount the real
 * `LayoutResponsiveRenderer` as the frame (with `CroutonLayoutRenderer` stubbed to a
 * variants probe). `import.meta.client` is undefined here, so the author's mount guard
 * is already in the past — tests with the real frame assert on the LAST emit after
 * their own click, never on "nothing emitted".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref, type Component } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutBreakpointAuthor from '../LayoutBreakpointAuthor.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { prepareTiers, resolveLayoutAtWidth } from '../../utils/layout-responsive'
import { LAYOUT_VARIANTS_KEY } from '../../composables/useCroutonLayoutResponsive'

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
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const UButton = defineComponent({
  props: { label: { type: String, default: '' } },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { class: 'u-button', onClick: () => emit('click') }, [p.label, slots.default?.()])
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
      USlider: defineComponent({ render: () => h('div', { class: 'u-slider' }) }),
      USelect: defineComponent({ render: () => h('div', { class: 'u-select' }) }),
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

type W = ReturnType<typeof mount>
const lastEmit = (w: W) => {
  const all = w.emitted('update:modelValue') as [LayoutTree][] | undefined
  return all?.[all.length - 1]?.[0]
}
const buttonByText = (w: W, text: string) => w.findAll('button').filter(b => b.text().trim() === text)
/** The per-pane collapse toggle, in block order (a, b). */
const collapseToggles = (w: W) => w.findAll('button').filter(b => ['Collapse', 'Collapsed'].includes(b.text().trim()))
/** Checkpoint markers on the ruler (title starts with "Jump to" / "Click again"). */
const markerAt = (w: W, px: number) => w.findAll('button').find(b => /^(Jump to|Click again to delete) /.test(b.attributes('title') ?? '') && b.text().trim() === String(px))!
const tabs = (w: W) => w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('Expand'))

describe('LayoutBreakpointAuthor (#4853) — frame tree and controls', () => {
  it('(#4853 T11) the frame gets prepareTiers(tree): 812 → 720, leaf keeps the main config; nothing emitted on mount', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([50, 50]),
      breakpoints: [{ minWidth: 812, root: pair([30, 70], 'copy'), collapsed: ['a'] }],
    }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: globalWith(FrameStub) })
    await nextTick()
    const frameTree = w.findComponent(FrameStub).props('tree') as LayoutTree
    expect(frameTree).toEqual(prepareTiers(tree))
    expect(frameTree.breakpoints).toHaveLength(1)
    expect(frameTree.breakpoints![0]!.minWidth).toBe(720)
    const bpRoot = frameTree.breakpoints![0]!.root as { children: LayoutLeaf[] }
    expect(bpRoot.children[0]!.config).toEqual({ label: 'main-a' })
    expect(bpRoot.children[0]!.defaultSize).toBe(30)
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('(#4853 T12) Remove and marker delete work on the Narrow checkpoint; no pickers; the bar starts at 0%', async () => {
    const at0: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['a'] }] }

    // Slider at 400 with a checkpoint at 0 → Remove shows and removes it.
    let w = mount(LayoutBreakpointAuthor, { props: { modelValue: at0, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(buttonByText(w, 'Remove checkpoint')).toHaveLength(1)
    await buttonByText(w, 'Remove checkpoint')[0]!.trigger('click')
    expect(lastEmit(w)!.breakpoints).toBeUndefined()
    // No variant select, no collapse-motion picker.
    expect(w.find('.u-select').exists()).toBe(false)
    expect(w.text()).not.toContain('Collapse motion')
    // The "locks upward" bar is clamped to the slider's left edge (not −25%).
    const bar = w.find('[class*="bg-primary/30"]')
    expect(bar.exists()).toBe(true)
    expect(bar.attributes('style')).toContain('left: 0%')
    w.unmount()

    // Two clicks on the Narrow checkpoint marker remove it.
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: at0, initialWidth: 400 }, global: globalWith(FrameStub) })
    await markerAt(w, 0).trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    await markerAt(w, 0).trigger('click')
    expect(lastEmit(w)!.breakpoints).toBeUndefined()
    w.unmount()

    // Slider at 800 with 0 + 720 → Remove removes 720 only.
    const both: LayoutTree = { ...at0, breakpoints: [{ minWidth: 0, collapsed: ['a'] }, { minWidth: 720, collapsed: [] }] }
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: both, initialWidth: 800 }, global: globalWith(FrameStub) })
    await buttonByText(w, 'Remove checkpoint')[0]!.trigger('click')
    expect(lastEmit(w)!.breakpoints).toEqual([{ minWidth: 0, collapsed: ['a'] }])
    w.unmount()

    // Slider at 800 with only 0 → no Remove button (nothing at the Wide mark).
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: at0, initialWidth: 800 }, global: globalWith(FrameStub) })
    expect(buttonByText(w, 'Remove checkpoint')).toHaveLength(0)
    w.unmount()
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

  it('(#4853 T14) an edit at 800 on an old 812 tree lands one checkpoint at 720 that shows at 720 / 800 / 959', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 812, collapsed: ['a'] }] }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    await collapseToggles(w)[1]!.trigger('click') // pane b
    const out = lastEmit(w)!
    const inWide = (out.breakpoints ?? []).filter(b => b.minWidth >= 720 && b.minWidth < 960)
    expect(inWide).toHaveLength(1)
    expect(inWide[0]!.minWidth).toBe(720)
    expect(inWide[0]!.collapsed).toEqual(['a', 'b'])

    await w.setProps({ modelValue: out })
    const frame = frameTreeOf(w)
    for (const width of [720, 800, 959]) expect(resolveLayoutAtWidth(frame, width).collapsed).toEqual(['a', 'b'])
  })

  it('(#4853 T15) Remove (and a double click on the 720 marker) drops an old 812 checkpoint at 800', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 812, collapsed: ['a'] }] }
    let w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    expect(buttonByText(w, 'Remove checkpoint')).toHaveLength(1)
    await buttonByText(w, 'Remove checkpoint')[0]!.trigger('click')
    expect(lastEmit(w)!.breakpoints).toBeUndefined()
    w.unmount()

    w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    await markerAt(w, 720).trigger('click')
    await markerAt(w, 720).trigger('click')
    expect(lastEmit(w)!.breakpoints).toBeUndefined()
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
    expect(tabs(w).map(t => t.attributes('title'))).toContain('Expand a')

    await collapseToggles(w)[1]!.trigger('click') // pane b
    const at720 = lastEmit(w)!.breakpoints!.find(b => b.minWidth === 720)!
    expect(at720.collapsed).toEqual(['a', 'b'])
    expect(at720.collapseStyle).toBe('crt-power-down')
  })
})
