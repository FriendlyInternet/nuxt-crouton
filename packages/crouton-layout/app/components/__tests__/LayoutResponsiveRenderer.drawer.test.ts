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
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, toRaw, type Ref } from 'vue'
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

beforeEach(() => {
  width.value = 0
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
  },
}

const p = (id: string, label: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId: 'cfg', id, config: { label }, ...extra })
const pair = (sizes: [number, number], extra2: Partial<LayoutLeaf> = {}): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: [{ ...p('p1', 'one'), defaultSize: sizes[0] }, { ...p('p2', 'two', extra2), defaultSize: sizes[1] }],
})

/** The tab buttons in the rails (title starts with "Expand"). */
function tabs(w: ReturnType<typeof mount>) {
  return w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('Expand'))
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
    for (const c of hideClasses([720, 960]).split(' ')) expect(tab.classes()).toContain(c)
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
