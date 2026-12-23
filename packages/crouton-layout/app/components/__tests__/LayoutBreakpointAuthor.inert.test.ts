/**
 * #5468 — in the full-screen layout editor's frame (L3 breakpoint author) the blocks are
 * drawn but take no tap: each block's leaf wrapper is `inert` + `pointer-events-none
 * select-none`. The splitter handles and fold tabs stay live, so resizing and unfolding
 * still author at the slider's width (#5602: from that width down to the next smaller point).
 *
 * Real entry point: the real `LayoutBreakpointAuthor` → real `LayoutResponsiveRenderer`
 * → real `LayoutRenderer`, with `USplitter` as the reka stand-in from
 * `Layout.second-calendar.test.ts` (Nuxt UI itself needs `#imports`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref, type PropType } from 'vue'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutBreakpointAuthor from '../LayoutBreakpointAuthor.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import LayoutRenderer from '../LayoutRenderer.vue'
import { prepareTiers, resolveLayoutAtWidth } from '../../utils/layout-responsive'
import en from '../../../i18n/locales/en.json'

type Messages = Record<string, unknown>
const lookup = (messages: Messages, key: string): string | undefined => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Messages)[k] : undefined), messages)
  return typeof v === 'string' ? v : undefined
}

const blocks: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestBlock' },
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
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: vi.fn(() => null), close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(en as Messages, key)?.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? '')) ?? `[${key}]`,
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const UButton = defineComponent({
  inheritAttrs: false,
  props: { label: { type: String, default: '' } },
  emits: ['click'],
  setup(p, { emit, slots, attrs }) {
    return () => h('button', { class: ['u-button', attrs.class], title: attrs.title, onClick: () => emit('click') }, [p.label, slots.default?.()])
  },
})
const UTabs = defineComponent({
  props: { items: { type: Array, default: () => [] }, modelValue: { type: [String, Number], default: undefined } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('div', { class: 'u-tabs' }, (p.items as { label: string, value: string }[]).map(i =>
      h('button', { class: 'u-tab', onClick: () => emit('update:modelValue', i.value) }, i.label)))
  },
})
/** Nuxt UI's `Splitter.vue` template, on the real reka-ui splitter. */
type Item = { defaultSize?: number, minSize?: number, maxSize?: number, slot?: string }
const USplitter = defineComponent({
  props: {
    orientation: { type: String as PropType<'horizontal' | 'vertical'>, default: 'horizontal' },
    items: { type: Array as PropType<Item[]>, default: () => [] },
  },
  emits: ['layout'],
  setup(props, { slots, emit }) {
    return () => h(SplitterGroup, { direction: props.orientation, onLayout: (s: number[]) => emit('layout', s) }, () =>
      props.items.flatMap((item, index) => [
        ...(index > 0 ? [h(SplitterResizeHandle, { key: `h${index}`, class: 'splitter-handle' })] : []),
        h(SplitterPanel, { key: index, defaultSize: item.defaultSize, minSize: item.minSize, maxSize: item.maxSize }, () =>
          slots[item.slot || `panel-${index}`]?.({ item, index })),
      ]))
  },
})
const clicks = ref(0)
const TestBlock = defineComponent({
  setup: () => () => h('button', { class: 'blk-btn', onClick: () => { clicks.value++ } }, '«'),
})
const Null = defineComponent({ render: () => null })

const global = {
  components: {
    UButton,
    UIcon: Null,
    USlider: defineComponent({ render: () => h('div', { class: 'u-slider' }) }),
    USelect: defineComponent({ render: () => h('div', { class: 'u-select' }) }),
    UTabs,
    USplitter,
    TestBlock,
    CroutonPanel: Null,
    CroutonLayoutCollapseHandle: Null,
    CroutonLayoutRenderer: LayoutRenderer,
    CroutonLayoutResponsiveRenderer: LayoutResponsiveRenderer,
  },
}

const leaf = (id: string, size: number): LayoutLeaf => ({ type: 'leaf', blockId: id, defaultSize: size })
const root: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('a', 40), leaf('b', 30), leaf('c', 30)] }
const tree: LayoutTree = { renderer: 'panes', root, breakpoints: [{ minWidth: 720, collapsed: ['c'] }] }

type W = ReturnType<typeof mount>
async function mountAuthor(t: LayoutTree = tree): Promise<W> {
  const w = mount(LayoutBreakpointAuthor, { props: { modelValue: t, initialWidth: 800 }, global, attachTo: document.body })
  await flushPromises()
  return w
}
const lastEmit = (w: W) => {
  const all = w.emitted('update:modelValue') as [LayoutTree][] | undefined
  return all?.[all.length - 1]?.[0]
}
const openTab = (w: W, id: string) => w.findAll('button').find(b => b.attributes('title') === `Open ${id}`)
const coveredBy = (el: Element) => el.closest('[inert]')
const underNoPointer = (el: Element) => el.closest('.pointer-events-none')
/** What one size draws: its root split's child widths and its folded ids. */
const drawnAt = (t: LayoutTree, width: number) => {
  const r = resolveLayoutAtWidth(prepareTiers(t), width)
  return { sizes: ((r.root as LayoutSplit).children as LayoutLeaf[]).map(c => c.defaultSize), collapsed: r.collapsed }
}
const handleOf = (w: W) => (w.element as Element).querySelector('[data-reka-splitter-resize-handle], [role="separator"], .splitter-handle')

/** Every block is covered by its own leaf wrapper. */
function expectBlocksCovered(w: W, count = 2) {
  const btns = Array.from((w.element as Element).querySelectorAll('.blk-btn'))
  expect(btns.length).toBe(count) // a + b; c is folded at Wide
  for (const btn of btns) {
    const cover = coveredBy(btn)
    expect(cover).not.toBeNull()
    expect(cover!.classList.contains('croutonpane')).toBe(true)
    expect(cover!.classList.contains('pointer-events-none')).toBe(true)
    expect(cover!.classList.contains('select-none')).toBe(true)
  }
}

describe('LayoutBreakpointAuthor — the frame\'s blocks take no tap (#5468)', () => {
  // covers: T1
  it('each block\'s leaf wrapper is inert; the splitter handle and the fold tab are not', async () => {
    const w = await mountAuthor()
    expectBlocksCovered(w)
    const handle = handleOf(w)
    expect(handle).not.toBeNull()
    expect(coveredBy(handle!)).toBeNull()
    expect(underNoPointer(handle!)).toBeNull()
    const tab = openTab(w, 'c')
    expect(tab).toBeDefined()
    expect(coveredBy(tab!.element)).toBeNull()
    expect(underNoPointer(tab!.element)).toBeNull()
    w.unmount()
  })

  // covers: T2
  it('a splitter drag in the frame at 800 still writes the sizes from 800 down (never wider, #5560 / #5602)', async () => {
    // Nothing folded here: a resize while a pane is folded writes nothing today, with or
    // without the cover (the drawn split is a rebuilt copy `findNodePath` can't find) —
    // tracked separately, not part of #5468.
    const w = await mountAuthor({ renderer: 'panes', root, breakpoints: [{ minWidth: 720, collapsed: [] }] })
    expectBlocksCovered(w, 3)
    expect(handleOf(w)).not.toBeNull()
    const split = w.findAllComponents(LayoutRenderer).find(c => (c.props('node') as LayoutNode).type === 'split')!
    expect(split).toBeDefined()
    // What the real splitter emits on a drag (sizes of all three panes).
    split.vm.$emit('layoutChange', split.props('node') as LayoutSplit, [30, 40, 30])
    await flushPromises()
    const out = lastEmit(w)!
    for (const width of [0, 480, 720, 800]) expect(drawnAt(out, width).sizes).toEqual([30, 40, 30])
    for (const width of [801, 960]) expect(drawnAt(out, width).sizes).toEqual([40, 30, 30])
    w.unmount()
  })

  // covers: T3
  it('tapping a fold tab still unfolds that block at this size', async () => {
    const w = await mountAuthor()
    expectBlocksCovered(w)
    await openTab(w, 'c')!.trigger('click')
    await flushPromises()
    const out = lastEmit(w)!
    // Unfolded from 800 down to the point at 719 only: anything wider keeps the fold (#5560 / #5602).
    expect(drawnAt(out, 720).collapsed).not.toContain('c')
    expect(drawnAt(out, 800).collapsed).not.toContain('c')
    expect(drawnAt(out, 801).collapsed).toContain('c')
    expect(drawnAt(out, 960).collapsed).toContain('c')
    w.unmount()
  })
})
