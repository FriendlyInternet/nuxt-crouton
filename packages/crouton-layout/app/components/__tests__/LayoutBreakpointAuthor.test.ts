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
import { editAtSize } from '../../utils/layout-sizes'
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

type W = ReturnType<typeof mount>
const lastEmit = (w: W) => {
  const all = w.emitted('update:modelValue') as [LayoutTree][] | undefined
  return all?.[all.length - 1]?.[0]
}
const buttonByText = (w: W, text: string) => w.findAll('button').filter(b => b.text().trim() === text)
/** The per-pane collapse toggle, in block order (a, b). */
const collapseToggles = (w: W) => w.findAll('button').filter(b => ['Collapse', 'Collapsed'].includes(b.text().trim()))
const tabs = (w: W) => w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('Open '))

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

  it('(#4853 T12, #5560) Reset works on Narrow; no pickers; no slider markers or locks-upward bar', async () => {
    // A fold at 0 counts at every size; `collapsed: []` at 480 keeps it to Narrow only.
    const at0: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['a'] }, { minWidth: 480, collapsed: [] }] }

    // Slider at 400, Narrow has its own fold → Reset shows and makes it follow Medium again.
    let w = mount(LayoutBreakpointAuthor, { props: { modelValue: at0, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(buttonByText(w, 'Reset this size')).toHaveLength(1)
    await buttonByText(w, 'Reset this size')[0]!.trigger('click')
    expect(lastEmit(w)!.breakpoints).toBeUndefined()
    // No variant select, no collapse-motion picker.
    expect(w.find('.u-select').exists()).toBe(false)
    expect(w.text()).not.toContain('Collapse motion')
    // The slider has no checkpoint markers and no "locks upward" bar any more.
    expect(w.find('[class*="bg-primary/30"]').exists()).toBe(false)
    expect(w.findAll('button').filter(b => /^(Jump to|Click again to delete) /.test(b.attributes('title') ?? ''))).toHaveLength(0)
    w.unmount()

    // Slider at 800: Wide follows Extra wide → no Reset button.
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: at0, initialWidth: 800 }, global: globalWith(FrameStub) })
    expect(buttonByText(w, 'Reset this size')).toHaveLength(0)
    w.unmount()
  })
})

describe('LayoutBreakpointAuthor (#5584) — a marked tree is edited as four sizes', () => {
  // Exact widths 561 / 851 (#5576); this editor only knows the four sizes until 8b-4.
  const marked: LayoutTree = {
    renderer: 'panes',
    root: pair([40, 60]),
    breakpoints: [{ minWidth: 561, root: pair([50, 50]) }, { minWidth: 851, root: pair([60, 40]) }],
    exactBreakpoints: true,
  }

  it('draws the four-size copy (480 / 720, no mark); opening emits nothing', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: marked, initialWidth: 800 }, global: globalWith(FrameStub) })
    await nextTick()
    const frameTree = w.findComponent(FrameStub).props('tree') as LayoutTree
    expect(frameTree).not.toHaveProperty('exactBreakpoints')
    expect(frameTree.breakpoints!.map(b => b.minWidth)).toEqual([480, 720])
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('an edit emits a four-size tree without the mark', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: marked, initialWidth: 1200 }, global: globalWith(FrameStub) })
    w.findComponent(FrameStub).vm.$emit('layoutChange', [], [70, 30])
    const out = lastEmit(w)!
    expect(out).not.toHaveProperty('exactBreakpoints')
    for (const bp of out.breakpoints ?? []) expect([0, 480, 720, 960]).toContain(bp.minWidth)
    expect((resolveLayoutAtWidth(prepareTiers(out), 960).root as { children: LayoutLeaf[] }).children.map(c => c.defaultSize)).toEqual([70, 30])
  })
})

describe('LayoutBreakpointAuthor (#5560) — big to small', () => {
  const frame = (w: W) => w.findComponent(FrameStub)
  const widthsAt = (tree: LayoutTree, t: number) =>
    ((resolveLayoutAtWidth(prepareTiers(tree), t).root as { children: LayoutLeaf[] }).children).map(c => c.defaultSize)
  const foldsAt = (tree: LayoutTree, t: number) => resolveLayoutAtWidth(prepareTiers(tree), t).collapsed
  const dots = (w: W) => w.findAll('.grid-cols-4 > button').map(b => b.find('[data-testid="size-own-dot"]').exists())

  it('(T6) a drag at Medium leaves Wide and Extra wide as they were; Narrow follows', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([70, 30]) }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 500 }, global: globalWith(FrameStub) })
    frame(w).vm.$emit('layoutChange', [], [60, 40])
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([70, 30])
    expect(widthsAt(out, 960)).toEqual([70, 30])
    expect(widthsAt(out, 480)).toEqual([60, 40])
    expect(widthsAt(out, 0)).toEqual([60, 40])
  })

  it('(T6) folding a block at Narrow leaves the other three sizes unfolded', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]) }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 400 }, global: globalWith(FrameStub) })
    await collapseToggles(w)[1]!.trigger('click')
    const out = lastEmit(w)!
    expect(foldsAt(out, 0)).toEqual(['b'])
    for (const t of [480, 720, 960]) expect(foldsAt(out, t)).toEqual([])
  })

  it('(T7) the dot and Reset show exactly for sizes with their own; nothing emitted on mount or when switching sizes', async () => {
    // Medium has its own widths; Narrow has its own fold; Wide follows Extra wide.
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([60, 40]),
      breakpoints: [{ minWidth: 0, collapsed: ['a'] }, { minWidth: 480, collapsed: [] }, { minWidth: 720, root: pair([70, 30]) }],
    }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 1200 }, global: globalWith(FrameStub) })
    expect(dots(w)).toEqual([true, true, false, false])
    expect(w.text()).toContain('This size has its own setting')
    const marks = w.findAll('.grid-cols-4 > button')
    const resetShown: boolean[] = []
    for (const m of marks) {
      await m.trigger('click')
      resetShown.push(buttonByText(w, 'Reset this size').length === 1)
    }
    expect(resetShown).toEqual([true, true, false, false])
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('(T7) a layoutChange right after a reset emits nothing more; one with the shown sizes emits nothing', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([60, 40]), breakpoints: [{ minWidth: 720, root: pair([70, 30]) }] }
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 500 }, global: globalWith(FrameStub) })
    // The shown sizes again (a reflow) → nothing.
    frame(w).vm.$emit('layoutChange', [], [60, 40])
    expect(w.emitted('update:modelValue')).toBeUndefined()
    await buttonByText(w, 'Reset this size')[0]!.trigger('click')
    const reset = lastEmit(w)!
    expect(reset.breakpoints).toBeUndefined()
    expect(widthsAt(reset, 0)).toEqual([70, 30])
    // The splitter re-emits the old sizes while it reflows → ignored.
    frame(w).vm.$emit('layoutChange', [], [60, 40])
    expect(w.emitted('update:modelValue')).toHaveLength(1)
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
  const sizeMarks = (w: W) => w.findAll('.grid-cols-4 > button')

  it('(#4972 P1) the four size marks are an even row with no inline left; clicking Wide shows 720px', async () => {
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: simpleTree, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(w.findAll('.grid-cols-4')).toHaveLength(1)
    const marks = sizeMarks(w)
    expect(marks).toHaveLength(4)
    for (const m of marks) expect(m.attributes('style') ?? '').not.toContain('left')
    expect(marks.map(m => m.text())).toEqual(['Narrow<480', 'Medium≥480', 'Wide≥720', 'Extra wide≥960'])
    expect(w.text()).not.toContain('720px')
    await marks[2]!.trigger('click')
    expect(w.text()).toContain('720px')
  })

  it('(#4972 P2) in French no English editor text remains; blocks show their registry name', () => {
    stubT(fr)
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('zz')] },
      breakpoints: [{ minWidth: 720, collapsed: ['zz'] }, { minWidth: 960, collapsed: [] }],
    }
    // At 800 Wide has its own fold, so the heading, the dot text and Reset show.
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: globalWith(FrameStub) })
    const attrTexts = attrTextsOf(w)
    const all = [w.text(), ...attrTexts].join('\n')
    const forbidden = [...enOnlyFixedTexts(), ...OLD_ENGLISH]
    expect(forbidden.filter(s => all.includes(s))).toEqual([])
    // The French texts are actually there.
    expect(w.text()).toContain('Les modifications s\'appliquent à Large ≥720px et aux tailles plus petites sans réglage propre')
    expect(w.text()).toContain('Réinitialiser cette taille')
    expect(w.text()).toContain('Cette taille a son propre réglage')
    expect(attrTexts).toContain('Largeur du conteneur')
    // Block rows: the registry name for a known id, the id for an unknown one.
    expect(w.findAll('span.text-sm.font-medium').map(s => s.text())).toEqual(['A', 'zz'])
  })

  it('(#4972 P2b) at Narrow the heading reads the editingAt text without ≥0px', () => {
    stubT(fr)
    const w = mount(LayoutBreakpointAuthor, { props: { modelValue: simpleTree, initialWidth: 400 }, global: globalWith(FrameStub) })
    expect(w.text()).toContain('Les modifications s\'appliquent à Étroit et aux tailles plus petites sans réglage propre')
    expect(w.text()).not.toContain('≥0px')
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

  it('(#4853 T15, #5560) an old 812 checkpoint counts as Wide and Extra wide: Reset shows at Medium, not at 800', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 812, collapsed: ['a'] }] }
    // At 800 (Wide) the fold equals Extra wide's → nothing of its own here.
    let w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 800 }, global: real() })
    expect(buttonByText(w, 'Reset this size')).toHaveLength(0)
    w.unmount()

    // At 500 (Medium) nothing is folded, unlike Wide → Reset makes it follow Wide (and Narrow goes along).
    w = mount(LayoutBreakpointAuthor, { props: { modelValue: tree, initialWidth: 500 }, global: real() })
    expect(buttonByText(w, 'Reset this size')).toHaveLength(1)
    await buttonByText(w, 'Reset this size')[0]!.trigger('click')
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
  const widthsAt = (tree: LayoutTree, t: number) =>
    ((resolveLayoutAtWidth(prepareTiers(tree), t).root as { children: LayoutLeaf[] }).children).map(c => c.defaultSize)
  // Narrow and Medium 40/60, Wide 50/50, Extra wide 60/40.
  const tree: LayoutTree = {
    renderer: 'panes',
    root: pair([60, 40]),
    breakpoints: [{ minWidth: 0, root: pair([40, 60]) }, { minWidth: 720, root: pair([50, 50]) }, { minWidth: 960, root: pair([60, 40]) }],
  }
  const mountAt800 = (t: LayoutTree = tree) =>
    mount(LayoutBreakpointAuthor, { props: { modelValue: t, initialWidth: 800 }, global: globalWith(FrameStub) })
  const pointerDown = (w: W) => w.find('[data-testid="bp-stage"] > div').trigger('pointerdown')
  const windowEvent = async (type: string) => {
    window.dispatchEvent(new Event(type))
    await nextTick()
  }
  /** One splitter step, fed back through the v-model like a parent would. */
  async function step(w: W, s: number) {
    frame(w).vm.$emit('layoutChange', [], [s, 100 - s])
    const out = lastEmit(w)
    if (out && out !== (w.props() as { modelValue?: LayoutTree }).modelValue) await w.setProps({ modelValue: out })
  }
  async function drag(w: W, from: number, to: number) {
    for (let s = from; s >= to; s--) await step(w, s)
  }

  it('(T1) a slow drag at Wide 50 → 30 leaves Medium and Narrow at 40/60', async () => {
    const w = mountAt800()
    await pointerDown(w)
    await drag(w, 49, 30)
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([30, 70])
    expect(widthsAt(out, 480)).toEqual([40, 60])
    expect(widthsAt(out, 0)).toEqual([40, 60])
    expect(widthsAt(out, 960)).toEqual([60, 40])
  })

  it('(T2) a second drag starts from the first one\'s result', async () => {
    const w = mountAt800()
    await pointerDown(w)
    await drag(w, 49, 30)
    await windowEvent('pointerup')
    await pointerDown(w)
    await step(w, 35)
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([35, 65])
    expect(widthsAt(out, 480)).toEqual([40, 60])
  })

  it('(T3) steps with no pointer down (arrow keys) each count from the current layout', async () => {
    const w = mountAt800()
    await drag(w, 49, 30)
    const out = lastEmit(w)!
    expect(widthsAt(out, 720)).toEqual([30, 70])
    expect(widthsAt(out, 480)).toEqual([30, 70])
  })

  it('(T4) after pointercancel the next drag starts from the current layout', async () => {
    const w = mountAt800()
    await pointerDown(w)
    await step(w, 45)
    const after45 = lastEmit(w)!
    await windowEvent('pointercancel')
    await pointerDown(w)
    await step(w, 30)
    expect(lastEmit(w)).toEqual(editAtSize(after45, 720, v => ({ ...v, root: applySizes(v.root, [], [30, 70]) })))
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
