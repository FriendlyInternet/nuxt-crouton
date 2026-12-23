/**
 * The fold drawer opens the folded LEAF (#4772), measured path (editor `width` given):
 * two panes of the same block open with their own config, a sourced pane gets its
 * store feed, and the drawer follows the same pane across a checkpoint copy.
 *
 * Also the PUBLISHED path (#4866, T13): no `width`, `interactive=false`. Every fold's
 * tab is in the DOM at every width (CSS hides it per tier); clicking one opens that
 * pane's own leaf, and the drawer closes once the measured tier no longer folds it.
 * `useElementSize` is swapped for a controllable width; the measured-path tests pass
 * `width`, so they never read it. The SSR suite next door runs the real module.
 *
 * PAGE PANEL (#5015, L1/L2): `useCrouton` is a small in-memory panel stack (the same
 * open / close / closeAll-with-300ms-clean-up / removeState / reset semantics as the
 * real composable) and `CroutonPanel` a stub that draws its body while open and emits
 * `after:leave` once it closes — so a test can assert the stack ends up empty.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, toRaw, watch, type Ref } from 'vue'
import * as vueuse from '@vueuse/core'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { hideClasses } from '../../utils/layout-responsive'

vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vueuse/core')>()
  const { ref: vref } = await import('vue')
  const width = vref(0)
  return { ...actual, useElementSize: () => ({ width, height: vref(0), stop: () => {} }), __width: width }
})
const width = (vueuse as unknown as { __width: Ref<number> }).__width

const blocks: CroutonLayoutBlockRegistry = {
  cfg: { id: 'cfg', name: 'Cfg', description: '', icon: '', component: 'TestCfg' },
}

const Cfg = defineComponent({
  props: { label: { type: String, default: 'empty' }, count: { type: Number, default: -1 } },
  setup(p) {
    return () => h('div', { class: 'cfg-block' }, `${p.label}:${p.count}`)
  },
})

interface Entry { id: string, isOpen: boolean, containerType: string, title?: string }
/** An in-memory stand-in for `useCrouton()`'s panel stack. */
function fakeStack() {
  const croutonStates = ref<Entry[]>([])
  let n = 0
  const api = {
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
  return api
}
let stack: ReturnType<typeof fakeStack>

beforeEach(() => {
  width.value = 0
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
    UIcon: defineComponent({ render: () => null }),
    UButton: defineComponent({ emits: ['click'], setup(_, { emit }) { return () => h('button', { class: 'u-button', onClick: () => emit('click') }) } }),
    CroutonLayoutRenderer: defineComponent({ render: () => h('div', { class: 'renderer-stub' }) }),
    CroutonPanel: defineComponent({
      name: 'CroutonPanel',
      props: { open: Boolean, expanded: Boolean, title: String, side: String, level: Number },
      emits: ['update:open', 'update:expanded', 'after:leave'],
      setup(props, { slots, emit }) {
        // The real USlideover emits after:leave once its exit motion ends.
        watch(() => props.open, (o) => { if (!o) nextTick(() => emit('after:leave')) })
        return () => h('div', { class: 'crouton-panel-stub' }, props.open ? [slots.default?.(), slots.body?.()] : [])
      },
    }),
  },
}

const p = (id: string, label: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId: 'cfg', id, config: { label }, ...extra })
const pair = (sizes: [number, number], extra2: Partial<LayoutLeaf> = {}): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: [{ ...p('p1', 'one'), defaultSize: sizes[0] }, { ...p('p2', 'two', extra2), defaultSize: sizes[1] }],
})

/** The tab buttons in the rails (title is the `expandBlock` text). */
function tabs(w: ReturnType<typeof mount>) {
  return w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('layout.editor.expandBlock'))
}

describe('LayoutResponsiveRenderer drawer (measured path)', () => {
  it('(T9) opens the folded pane with its own config + store feed, still emits the block id', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([50, 50], { source: 'test' }),
      breakpoints: [{ minWidth: 0, collapsed: ['p2'] }],
    }
    const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 500 }, global })
    expect(tabs(w)).toHaveLength(1)
    await tabs(w)[0]!.trigger('click')
    await nextTick()
    const block = w.find('.cfg-block')
    expect(block.exists()).toBe(true)
    expect(block.text()).toBe('two:7')
    expect(w.emitted('expand')).toEqual([['cfg']])
  })

  it('(T14) stays open across a checkpoint copy while the pane is folded, closes when it unfolds', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: pair([50, 50]),
      breakpoints: [
        { minWidth: 480, root: pair([40, 60]), collapsed: ['p2'] },
        { minWidth: 720, root: pair([30, 70]) },
        { minWidth: 960, collapsed: [] },
      ],
    }
    const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 500 }, global })
    await tabs(w)[0]!.trigger('click')
    await nextTick()
    expect(w.find('.cfg-block').text()).toBe('two:-1')

    await w.setProps({ width: 800 })
    await nextTick()
    expect(w.find('.cfg-block').exists()).toBe(true)
    expect(w.find('.cfg-block').text()).toBe('two:-1')
    const copyP2 = (tree.breakpoints![1]!.root as { children: LayoutNode[] }).children[1]
    // test-utils hands props through a reactive wrapper, so compare the raw objects.
    expect(toRaw((w.vm as unknown as { openLeaf: LayoutLeaf | null }).openLeaf)).toBe(copyP2)

    await w.setProps({ width: 1000 })
    await nextTick()
    expect((w.vm as unknown as { openLeaf: LayoutLeaf | null }).openLeaf).toBeNull()
  })

  it('(#4853 T17) Esc on the open drawer closes it and does not reach the window (the host editor stays)', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['p2'] }] }
    const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 500 }, global, attachTo: document.body })
    await tabs(w)[0]!.trigger('click')
    await nextTick()
    expect((w.vm as unknown as { openLeaf: LayoutLeaf | null }).openLeaf).not.toBeNull()

    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      const panel = w.find('[tabindex="-1"]')
      expect(panel.exists()).toBe(true)
      await panel.trigger('keydown', { key: 'Escape' })
      await nextTick()
      expect((w.vm as unknown as { openLeaf: LayoutLeaf | null }).openLeaf).toBeNull()
      expect(onWindowKey).not.toHaveBeenCalled()
    }
    finally {
      window.removeEventListener('keydown', onWindowKey)
      w.unmount()
    }
  })
})

type Vm = { openLeaf: LayoutLeaf | null, currentTier: number | null }

describe('LayoutResponsiveRenderer drawer (published path)', () => {
  it('(T13) the tab is always in the DOM; it opens its own leaf and closes when the tier unfolds it', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'horizontal', children: [p('p1', 'one'), p('p2', 'two', { source: 'test' })] },
      breakpoints: [{ minWidth: 0, collapsed: ['p2'] }, { minWidth: 720, collapsed: [] }],
    }
    width.value = 800
    const w = mount(LayoutResponsiveRenderer, { props: { tree, interactive: false }, global })
    await nextTick()
    // Folded at 0 and 480 (480 inherits the 0 checkpoint) → hidden at 720 and 960.
    expect(tabs(w)).toHaveLength(1)
    const tab = tabs(w)[0]!
    // The host's container id, read from its band `<style>` (every class carries it, #5576).
    const id = /\.g-([A-Za-z0-9-]+)\{/.exec(w.find('style').text())?.[1] ?? ''
    expect(id).toMatch(/^cl/)
    for (const c of hideClasses(id, [720, 960]).split(' ')) expect(tab.classes()).toContain(c)
    expect((w.vm as unknown as Vm).currentTier).toBe(720)

    width.value = 300
    await nextTick()
    expect((w.vm as unknown as Vm).currentTier).toBe(0)
    await tabs(w)[0]!.trigger('click')
    await nextTick()
    expect(w.find('.cfg-block').text()).toBe('two:7')
    expect(w.emitted('expand')).toEqual([['cfg']])
    expect(toRaw((w.vm as unknown as Vm).openLeaf)).toBe((tree.root as LayoutSplit).children[1])

    width.value = 800
    await nextTick()
    await nextTick()
    expect((w.vm as unknown as Vm).openLeaf).toBeNull()
  })
})

// --- #5015: folded blocks open over the page -----------------------------------

const panel = (w: ReturnType<typeof mount>) => w.findComponent({ name: 'CroutonPanel' })
const dialog = (w: ReturnType<typeof mount>) => w.find('[role="dialog"]')
const flush = async () => { await nextTick(); await nextTick(); await nextTick() }

describe('LayoutResponsiveRenderer page panel — measured path (#5015 L1)', () => {
  // interactive (default) and no `width`: the self-measuring renderer, opened through `openAt`.
  const tree = (): LayoutTree => ({
    renderer: 'panes',
    root: pair([50, 50], { source: 'test' }),
    breakpoints: [{ minWidth: 0, collapsed: ['p2'] }, { minWidth: 720, collapsed: [] }],
    foldedOpen: 'page',
  })

  it('(T5) opens the folded leaf in CroutonPanel with its component and bound props, not the in-box drawer', async () => {
    width.value = 400
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
    await nextTick()
    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(1)
    expect(stack.openBlockPanel).toHaveBeenCalledWith('Cfg')
    expect(stack.croutonStates.value).toHaveLength(1)
    expect(panel(w).exists()).toBe(true)
    expect(panel(w).props('open')).toBe(true)
    expect(panel(w).props('side')).toBe('right')
    expect(panel(w).props('level')).toBe(0)
    expect(panel(w).find('.cfg-block').text()).toBe('two:7')
    expect(dialog(w).exists()).toBe(false)
    expect(w.emitted('expand')).toEqual([['cfg']])
  })

  it('(T5) closeAll() from outside closes it and leaves the stack empty after the 300 ms clean-up', async () => {
    vi.useFakeTimers()
    try {
      width.value = 400
      const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
      await nextTick()
      await tabs(w)[0]!.trigger('click')
      await flush()
      stack.closeAll()
      await flush()
      expect((w.vm as unknown as Vm).openLeaf).toBeNull()
      vi.advanceTimersByTime(300)
      await flush()
      expect(stack.croutonStates.value).toEqual([])
      expect(panel(w).exists()).toBe(false)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('(T5) reset() closes the leaf; the next tab opens a fresh panel', async () => {
    width.value = 400
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
    await nextTick()
    await tabs(w)[0]!.trigger('click')
    await flush()
    stack.reset()
    await flush()
    expect((w.vm as unknown as Vm).openLeaf).toBeNull()
    expect(stack.croutonStates.value).toEqual([])

    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(2)
    expect(stack.croutonStates.value).toHaveLength(1)
    expect(panel(w).find('.cfg-block').text()).toBe('two:7')
  })

  it('(T5) closing the panel (✕ / Esc) closes the leaf and removes the entry', async () => {
    width.value = 400
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
    await nextTick()
    await tabs(w)[0]!.trigger('click')
    await flush()
    panel(w).vm.$emit('update:open', false)
    await flush()
    expect((w.vm as unknown as Vm).openLeaf).toBeNull()
    expect(stack.croutonStates.value).toEqual([])
  })

  it('(T5) unmounting leaves the stack empty', async () => {
    width.value = 400
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
    await nextTick()
    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(stack.croutonStates.value).toHaveLength(1)
    w.unmount()
    expect(stack.croutonStates.value).toEqual([])
  })

  it('(T5) a width change that unfolds the pane removes the entry', async () => {
    width.value = 400
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
    await nextTick()
    await tabs(w)[0]!.trigger('click')
    await flush()
    width.value = 1000
    await flush()
    expect((w.vm as unknown as Vm).openLeaf).toBeNull()
    expect(stack.croutonStates.value).toEqual([])
  })

  it('(T5) a full stack falls back to the in-box drawer', async () => {
    for (let i = 0; i < 5; i++) stack.openBlockPanel(`x${i}`)
    width.value = 400
    const w = mount(LayoutResponsiveRenderer, { props: { tree: tree() }, global })
    await nextTick()
    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(panel(w).exists()).toBe(false)
    expect(dialog(w).exists()).toBe(true)
    expect(dialog(w).find('.cfg-block').text()).toBe('two:7')
  })
})

describe('LayoutResponsiveRenderer page panel — published path (#5015 L1)', () => {
  it('(T9) on the live page\'s props (interactive=false, no width) the tab opens CroutonPanel; unfolding the tier removes the entry', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: { type: 'split', direction: 'horizontal', children: [p('p1', 'one'), p('p2', 'two', { source: 'test' })] },
      breakpoints: [{ minWidth: 0, collapsed: ['p2'] }, { minWidth: 720, collapsed: [] }],
      foldedOpen: 'page',
    }
    width.value = 300
    // Same props as crouton-pages PaneBlock.vue renders a published layout with.
    const w = mount(LayoutResponsiveRenderer, { props: { tree, interactive: false }, global })
    await nextTick()
    expect((w.vm as unknown as Vm).currentTier).toBe(0)
    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(stack.openBlockPanel).toHaveBeenCalledTimes(1)
    expect(panel(w).exists()).toBe(true)
    expect(panel(w).find('.cfg-block').text()).toBe('two:7')
    expect(dialog(w).exists()).toBe(false)
    expect(toRaw((w.vm as unknown as Vm).openLeaf)).toBe((tree.root as LayoutSplit).children[1])

    width.value = 800
    await flush()
    expect((w.vm as unknown as Vm).openLeaf).toBeNull()
    expect(stack.croutonStates.value).toEqual([])
  })
})

describe('LayoutResponsiveRenderer page panel — editor frame and default (#5015 L2)', () => {
  it('(T6) with foldedOpen page and `width` set (the editor frame), the in-box drawer opens and no panel', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['p2'] }], foldedOpen: 'page' }
    const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 500 }, global })
    await tabs(w)[0]!.trigger('click')
    await flush()
    expect(stack.openBlockPanel).not.toHaveBeenCalled()
    expect(panel(w).exists()).toBe(false)
    expect(dialog(w).exists()).toBe(true)
  })

  it('(T6) with the key absent the in-box drawer opens as today: no "overlay" pill, translated close label', async () => {
    width.value = 300
    const tree: LayoutTree = { renderer: 'panes', root: pair([50, 50]), breakpoints: [{ minWidth: 0, collapsed: ['p2'] }] }
    const cases: { tree: LayoutTree, width?: number, interactive?: boolean }[] = [{ tree, width: 500 }, { tree, interactive: false }, { tree }]
    for (const props of cases) {
      const w = mount(LayoutResponsiveRenderer, { props, global })
      await nextTick()
      expect(tabs(w)[0]!.attributes('title')).toBe('layout.editor.expandBlock:cfg')
      await tabs(w)[0]!.trigger('click')
      await flush()
      expect(panel(w).exists()).toBe(false)
      expect(dialog(w).exists()).toBe(true)
      expect(dialog(w).text().toLowerCase()).not.toContain('overlay')
      expect(dialog(w).find('button[aria-label="form.close"]').exists()).toBe(true)
      w.unmount()
    }
    expect(stack.openBlockPanel).not.toHaveBeenCalled()
  })
})
