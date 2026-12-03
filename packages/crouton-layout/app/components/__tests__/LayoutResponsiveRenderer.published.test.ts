/**
 * The fold drawer on the PUBLISHED path (#4866, T13 of #4772): no `width`,
 * `interactive=false`. Every fold's tab is in the DOM at every width (CSS hides it
 * per tier); clicking one opens that pane's own leaf (config + store feed), and the
 * drawer closes once the measured tier no longer folds it.
 *
 * Lives in its own file because it swaps `useElementSize` for a controllable width
 * (the real module otherwise); the SSR suite next door runs the real one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, toRaw, type Ref } from 'vue'
import * as vueuse from '@vueuse/core'
import type { LayoutLeaf, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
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

function tabs(w: ReturnType<typeof mount>) {
  return w.findAll('button').filter(b => (b.attributes('title') ?? '').startsWith('Expand'))
}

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
