/**
 * #5688 — a tap on a block button opens that block (published path only).
 *
 * The REAL `LayoutRenderer` is registered as `CroutonLayoutRenderer`, so a split draws its
 * buttons through `LayoutBlockButton` exactly as on a live page; the root row (a one-block
 * layout) is drawn by the responsive renderer itself. A tap goes through the provided
 * `LAYOUT_BUTTON_OPEN_KEY` → `showLeaf` → the page `CroutonPanel` from the right, titled
 * with the registry name, whatever `foldedOpen` says. It stays open while the measured band
 * still shows the leaf as a button. Off the published path (a `width`, or `inertBlocks`)
 * the tap does nothing and emits nothing.
 *
 * Harness copied from `LayoutResponsiveRenderer.drawer.test.ts`: a controllable
 * `useElementSize`, an in-memory panel stack, a store registry feeding `cfg`, and a
 * `CroutonPanel` stub that emits `after:leave` once closed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, inject, nextTick, ref, toRaw, watch, type Ref } from 'vue'
import * as vueuse from '@vueuse/core'
import type { LayoutLeaf, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { LAYOUT_BUTTON_OPEN_KEY } from '../../composables/useCroutonLayoutResponsive'

vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vueuse/core')>()
  const { ref: vref } = await import('vue')
  const width = vref(0)
  return { ...actual, useElementSize: () => ({ width, height: vref(0), stop: () => {} }), __width: width }
})
const width = (vueuse as unknown as { __width: Ref<number> }).__width

const blocks: CroutonLayoutBlockRegistry = {
  cfg: { id: 'cfg', name: 'Cfg', description: '', icon: '', component: 'TestCfg' },
  probe: { id: 'probe', name: 'Probe', description: '', icon: '', component: 'TestProbe' },
}

const Cfg = defineComponent({
  props: { label: { type: String, default: 'empty' }, count: { type: Number, default: -1 } },
  setup(p) {
    return () => h('div', { class: 'cfg-block' }, `${p.label}:${p.count}`)
  },
})
/** What a block inside the renderer reads from `LAYOUT_BUTTON_OPEN_KEY` (T7 b). */
let probeValue: unknown = 'unset'
const Probe = defineComponent({
  setup() {
    const open = inject(LAYOUT_BUTTON_OPEN_KEY, computed(() => null))
    probeValue = open.value
    return () => h('div', { class: 'probe-block' })
  },
})

interface Entry { id: string, isOpen: boolean, containerType: string, title?: string }
/** An in-memory stand-in for `useCrouton()`'s panel stack. */
function fakeStack() {
  const croutonStates = ref<Entry[]>([])
  let n = 0
  return {
    croutonStates,
    openBlockPanel: vi.fn((title: string) => {
      if (croutonStates.value.length >= 5) return null
      const id = `e${++n}`
      croutonStates.value.push({ id, isOpen: true, containerType: 'block', title })
      return id
    }),
    close: (id?: string) => {
      const s = id ? croutonStates.value.find(x => x.id === id) : croutonStates.value.at(-1)
      if (s) s.isOpen = false
    },
    removeState: (id: string) => {
      const i = croutonStates.value.findIndex(x => x.id === id)
      if (i !== -1) croutonStates.value.splice(i, 1)
    },
    closeAll: () => {
      croutonStates.value.forEach((s) => { s.isOpen = false })
      setTimeout(() => { croutonStates.value = [] }, 300)
    },
    reset: () => { croutonStates.value = [] },
  }
}
let stack: ReturnType<typeof fakeStack>

beforeEach(() => {
  width.value = 0
  probeValue = 'unset'
  stack = fakeStack()
  vi.stubGlobal('useCrouton', () => stack)
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.name ? `${k}:${p.name}` : k) }))
  const registry = createLayoutStoreRegistry()
  registry.register({
    id: 'test',
    setup: () => ({ count: ref(7) }),
    feeds: { cfg: { props: (s: { count: { value: number } }) => ({ count: s.count.value }) } },
  })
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

const global = {
  components: {
    TestCfg: Cfg,
    TestProbe: Probe,
    UIcon: defineComponent({ render: () => null }),
    UButton: defineComponent({
      props: { label: { type: String, default: '' } },
      emits: ['click'],
      setup(p, { emit }) { return () => h('button', { class: 'u-button', onClick: () => emit('click') }, p.label) },
    }),
    USplitter: defineComponent({ render: () => null }),
    CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
    CroutonLayoutRenderer: LayoutRenderer,
    CroutonPanel: defineComponent({
      name: 'CroutonPanel',
      props: { open: Boolean, expanded: Boolean, title: String, side: String, level: Number },
      emits: ['update:open', 'update:expanded', 'after:leave'],
      setup(props, { slots, emit }) {
        watch(() => props.open, (o) => { if (!o) nextTick(() => emit('after:leave')) })
        return () => h('div', { class: 'crouton-panel-stub' }, props.open ? [slots.default?.(), slots.body?.()] : [])
      },
    }),
  },
}

const p = (id: string, label: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId: 'cfg', id, config: { label }, ...extra })
const split = (a: LayoutLeaf, b: LayoutLeaf): LayoutSplit => ({ type: 'split', direction: 'horizontal', children: [a, b] })

type Vm = { openLeaf: LayoutLeaf | null, currentTier: number | null }
const vm = (w: ReturnType<typeof mount>) => w.vm as unknown as Vm
const panel = (w: ReturnType<typeof mount>) => w.findComponent({ name: 'CroutonPanel' })
const dialog = (w: ReturnType<typeof mount>) => w.find('[role="dialog"]')
const flush = async () => { await nextTick(); await nextTick(); await nextTick() }
const buttonIn = (w: ReturnType<typeof mount>) => w.find('[data-crouton-button] button')
/** The fold tabs in the rails (title is the `expandBlock` text). */
const tabs = (w: ReturnType<typeof mount>) => w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('layout.editor.expandBlock'))

/** `p2` (sourced) a button below 480, no `foldedOpen`. */
const buttonTree = (): LayoutTree => ({
  renderer: 'panes',
  root: split(p('p1', 'one'), p('p2', 'two', { source: 'test' })),
  breakpoints: [{ minWidth: 0, buttons: ['p2'] }, { minWidth: 480, buttons: [] }],
})

describe('block button tap (#5688)', () => {
  // covers: T1
  it('(T1) a split\'s button opens the leaf in CroutonPanel with its own config + store, no foldedOpen needed', async () => {
    const tree = buttonTree()
    width.value = 300
    const w = mount(LayoutResponsiveRenderer, { props: { tree, interactive: false }, global })
    await flush()
    expect(w.findAll('[data-crouton-button]')).toHaveLength(1)
    await buttonIn(w).trigger('click')
    await flush()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(1)
    expect(stack.openBlockPanel).toHaveBeenCalledWith('Cfg')
    expect(panel(w).exists()).toBe(true)
    expect(panel(w).props('title')).toBe('Cfg')
    expect(panel(w).props('side')).toBe('right')
    expect(panel(w).find('.cfg-block').text()).toBe('two:7')
    expect(dialog(w).exists()).toBe(false)
    expect(toRaw(vm(w).openLeaf)).toBe((tree.root as LayoutSplit).children[1])
  })

  // covers: T2
  it('(T2) ✕ closes it and empties the stack', async () => {
    width.value = 300
    const w = mount(LayoutResponsiveRenderer, { props: { tree: buttonTree(), interactive: false }, global })
    await flush()
    await buttonIn(w).trigger('click')
    await flush()
    expect(vm(w).openLeaf).not.toBeNull()
    panel(w).vm.$emit('update:open', false)
    await flush()
    expect(vm(w).openLeaf).toBeNull()
    expect(stack.croutonStates.value).toEqual([])
  })

  // covers: T3
  it('(T3) stays open from one button band to another; closes once the band draws it', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      exactBreakpoints: true,
      root: split(p('p1', 'one'), p('p2', 'two')),
      breakpoints: [{ minWidth: 0, buttons: ['p2'] }, { minWidth: 360, buttons: ['p2'] }, { minWidth: 480, buttons: [] }],
    }
    const leaf = (tree.root as LayoutSplit).children[1]
    width.value = 300
    const w = mount(LayoutResponsiveRenderer, { props: { tree, interactive: false }, global })
    await flush()
    expect(vm(w).currentTier).toBe(0)
    await buttonIn(w).trigger('click')
    await flush()
    expect(toRaw(vm(w).openLeaf)).toBe(leaf)

    width.value = 400
    await flush()
    expect(vm(w).currentTier).toBe(360)
    expect(toRaw(vm(w).openLeaf)).toBe(leaf)
    expect(stack.croutonStates.value).toHaveLength(1)

    width.value = 479
    await flush()
    expect(toRaw(vm(w).openLeaf)).toBe(leaf)

    width.value = 600
    await flush()
    expect(vm(w).openLeaf).toBeNull()
    expect(stack.croutonStates.value).toEqual([])
  })

  // covers: T4
  it('(T4) a fold still opens in the box after a button panel closed, and while one is open', async () => {
    const tree = (): LayoutTree => ({
      renderer: 'panes',
      root: split(p('p1', 'one'), p('p2', 'two')),
      breakpoints: [{ minWidth: 0, collapsed: ['p1'], buttons: ['p2'] }, { minWidth: 480, collapsed: [], buttons: [] }],
    })
    width.value = 300
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree(), interactive: false }, global })
    await flush()
    await buttonIn(w).trigger('click')
    await flush()
    expect(panel(w).exists()).toBe(true)
    panel(w).vm.$emit('update:open', false)
    await flush()
    expect(stack.croutonStates.value).toEqual([])
    expect(tabs(w)).toHaveLength(1)
    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(dialog(w).exists()).toBe(true)
    expect(dialog(w).find('.cfg-block').text()).toBe('one:-1')
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(1)
    w.unmount()

    // Button panel still open → tapping the fold tab shows the in-box drawer.
    stack = fakeStack()
    const w2 = mount(LayoutResponsiveRenderer, { props: { tree: tree(), interactive: false }, global })
    await flush()
    await buttonIn(w2).trigger('click')
    await flush()
    expect(panel(w2).exists()).toBe(true)
    await tabs(w2)[0]!.trigger('click')
    await flush()
    expect(panel(w2).exists()).toBe(false)
    expect(dialog(w2).exists()).toBe(true)
    expect(dialog(w2).find('.cfg-block').text()).toBe('one:-1')
    expect(stack.croutonStates.value).toEqual([])
  })

  // covers: T5
  it('(T5) two layouts on one page each open their own leaf', async () => {
    const treeA: LayoutTree = { ...buttonTree(), root: split(p('p1', 'one'), p('p2', 'A')) }
    const treeB: LayoutTree = { ...buttonTree(), root: split(p('p1', 'one'), p('p2', 'B')) }
    const Two = defineComponent({
      setup() {
        return () => h('div', [
          h(LayoutResponsiveRenderer, { tree: treeA, interactive: false, ref: 'a', class: 'lay-a' }),
          h(LayoutResponsiveRenderer, { tree: treeB, interactive: false, ref: 'b', class: 'lay-b' }),
        ])
      },
    })
    width.value = 300
    const w = mount(Two, { global })
    await flush()
    const [a, b] = w.findAllComponents(LayoutResponsiveRenderer)
    await b!.find('[data-crouton-button] button').trigger('click')
    await flush()
    expect(toRaw((b!.vm as unknown as Vm).openLeaf)).toBe((treeB.root as LayoutSplit).children[1])
    expect((a!.vm as unknown as Vm).openLeaf).toBeNull()
    const panels = w.findAllComponents({ name: 'CroutonPanel' })
    expect(panels).toHaveLength(1)
    expect(panels[0]!.find('.cfg-block').text()).toBe('B:-1')
  })

  // covers: T6
  it('(T6) a one-block layout drawn in the root row opens its leaf', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: p('solo', 'solo', { source: 'test' }),
      breakpoints: [{ minWidth: 0, buttons: ['solo'] }, { minWidth: 480, buttons: [] }],
    }
    width.value = 300
    const w = mount(LayoutResponsiveRenderer, { props: { tree, interactive: false }, global })
    await flush()
    const btn = w.find('[data-crouton-button-row] [data-crouton-button] button')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    await flush()
    expect(toRaw(vm(w).openLeaf)).toBe(tree.root)
    expect(panel(w).exists()).toBe(true)
    expect(panel(w).find('.cfg-block').text()).toBe('solo:7')
  })

  // covers: T7
  it('(T7) only the published path opens: inert does nothing, a `width` provides null', async () => {
    // (a) published but inert: the button is drawn, the tap does nothing and emits nothing.
    width.value = 300
    const inert = mount(LayoutResponsiveRenderer, { props: { tree: buttonTree(), interactive: false, inertBlocks: true }, global })
    await flush()
    expect(buttonIn(inert).exists()).toBe(true)
    await buttonIn(inert).trigger('click')
    await flush()
    expect(vm(inert).openLeaf).toBeNull()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(0)
    expect(inert.emitted('expand')).toBeUndefined()
    inert.unmount()

    // (b) editor frame (`width` given; `interactive: false` so the stubbed splitter isn't
    // used): since #5689 the frame draws the button too, but a tap opens nothing and emits
    // nothing; at a width where it is a block, the block reads the key as null.
    const frameTree: LayoutTree = {
      renderer: 'panes',
      root: split(p('p1', 'one'), { type: 'leaf', blockId: 'probe', id: 'p2' }),
      breakpoints: [{ minWidth: 0, buttons: ['p2'] }, { minWidth: 480, buttons: [] }],
    }
    const frame = mount(LayoutResponsiveRenderer, { props: { tree: frameTree, width: 300, interactive: false }, global })
    await flush()
    const frameBtn = frame.find('[data-crouton-button] button')
    expect(frameBtn.exists()).toBe(true)
    await frameBtn.trigger('click')
    await flush()
    expect(vm(frame).openLeaf).toBeNull()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(0)
    expect(frame.emitted('expand')).toBeUndefined()
    frame.unmount()
    const wide = mount(LayoutResponsiveRenderer, { props: { tree: frameTree, width: 600, interactive: false }, global })
    await flush()
    expect(wide.find('[data-crouton-button]').exists()).toBe(false)
    expect(wide.find('.probe-block').exists()).toBe(true)
    expect(probeValue).toBeNull()
    wide.unmount()

    // (c) the same tree published, not inert → the tap opens it.
    const live = mount(LayoutResponsiveRenderer, { props: { tree: buttonTree(), interactive: false }, global })
    await flush()
    await buttonIn(live).trigger('click')
    await flush()
    expect(vm(live).openLeaf).not.toBeNull()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(1)
    expect(live.emitted('expand')).toEqual([['cfg']])
  })
})
