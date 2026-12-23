/**
 * #5560 — in the page editor (`CroutonLayout`), adding or removing a block applies to
 * every size's widths (`editEverySize`), so the widths set per size survive. `sources`
 * stay computed from the main root, exactly as without checkpoints.
 *
 * T4 (Layout.vue half): with own widths at 480 and 960, removing a block and adding
 *     one (also a saved block) keeps both sizes' widths; `sources` equals the result
 *     without checkpoints; removing a folded block leaves no id behind.
 * T8: adding a block through the outside inserter to a layout with own widths at 960
 *     keeps a drawn 960 arrangement (`prepareTiers(emitted).breakpoints` has a 960 root).
 *
 * Mounts the real Layout.vue; the editor pane is a stub that only reads the edit API the
 * real panes use (`LAYOUT_EDIT_KEY`), so `drop` / `remove` run the production handlers.
 * Nuxt auto-imports are stubbed; the store registry is a real `createLayoutStoreRegistry()`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import Layout from '../Layout.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'
import { prepareTiers, resolveLayoutAtWidth } from '../../utils/layout-responsive'
import type { SavedLayoutBlock } from '../../utils/layout-groups'

const blocks: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'X', source: 'bookings' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'X', source: 'bookings' },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'X' },
  d: { id: 'd', name: 'D', description: '', icon: '', component: 'X' },
}
let savedRows: SavedLayoutBlock[] = []

beforeEach(() => {
  savedRows = []
  vi.stubGlobal('useFetch', () => ({ data: ref(savedRows), refresh: vi.fn() }))
  const registry = createLayoutStoreRegistry()
  registry.register({ id: 'bookings', setup: () => ({}), feeds: { a: { props: () => ({}) }, b: { props: () => ({}) } } })
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: registry.get, list: registry.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

let api: LayoutEditApi | null = null
const PaneStub = defineComponent({
  setup() {
    api = inject(LAYOUT_EDIT_KEY, null)
    return () => h('div', { class: 'pane-stub' })
  },
})
const Pass = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })

function mountLayout(model: LayoutTree) {
  const w = mount(Layout, {
    props: { modelValue: model, inserterActive: true, palette: false },
    global: {
      components: { CroutonLayoutEditorPane: PaneStub, CroutonLayoutStoreScope: Pass },
      stubs: {
        UBadge: true, UIcon: true, UButton: true, UTooltip: Pass, CroutonLayoutSaveAsBlock: true,
        CroutonLayoutSettingsSheet: true, CroutonLayoutRenderer: true,
      },
    },
  })
  mounted.push(w)
  const emitted = () => (w.emitted('update:modelValue') ?? []).map(e => e[0] as LayoutTree)
  return { w, last: () => emitted().at(-1)! }
}

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const row = (sizes: number[]): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: [leaf('a', { source: 'bookings' }), leaf('b', { source: 'bookings' }), leaf('c')].map((c, i) => ({ ...c, defaultSize: sizes[i] })),
})
/** Own widths at 480 (60/20/20) and at 960 (20/40/40); main 40/30/30; c folded at 960. */
const withOwn: LayoutTree = {
  renderer: 'panes',
  root: row([40, 30, 30]),
  sources: { bookings: { options: { scope: 'personal' } } },
  breakpoints: [
    { minWidth: 480, root: row([60, 20, 20]) },
    { minWidth: 720, root: row([40, 30, 30]) },
    { minWidth: 960, root: row([20, 40, 40]), collapsed: ['c'] },
  ],
}
const { breakpoints: _b, ...withoutOwn } = withOwn
const widthsAt = (tree: LayoutTree, t: number) =>
  ((resolveLayoutAtWidth(prepareTiers(tree), t).root as LayoutSplit).children).map(c => Math.round((c.defaultSize ?? 0) * 10) / 10)

describe('Layout.vue — add and remove apply to every size (#5560)', () => {
  // covers: T4
  it('removing a block keeps 480 and 960 widths for the blocks that stay; sources as without checkpoints', async () => {
    const { last } = mountLayout(withOwn)
    api!.remove([1])
    await nextTick()
    const out = last()
    expect(widthsAt(out, 480)).toEqual([75, 25])
    expect(widthsAt(out, 960)).toEqual([33.3, 66.7])

    const plain = mountLayout(withoutOwn as LayoutTree)
    api!.remove([1])
    await nextTick()
    expect(out.sources).toEqual(plain.last().sources)
    expect(out.root).toEqual(plain.last().root)
  })

  // covers: T4
  it('removing a folded block leaves no id in any collapsed', async () => {
    const { last } = mountLayout(withOwn)
    api!.remove([2])
    await nextTick()
    for (const bp of last().breakpoints ?? []) expect(bp.collapsed ?? []).not.toContain('c')
  })

  // covers: T4
  it('adding a saved block keeps both sizes\' widths; sources as without checkpoints', async () => {
    savedRows = [{ id: 'saved-p', name: 'P', icon: '', tree: { renderer: 'panes', root: leaf('d'), sources: {} } }]
    const { last } = mountLayout(withOwn)
    api!.drop([2], 'saved-p', 'bottom')
    await nextTick()
    const out = last()
    expect(widthsAt(out, 480)).toEqual([60, 20, 20])
    expect(widthsAt(out, 960)).toEqual([20, 40, 40])
    expect(prepareTiers(out).breakpoints!.find(b => b.minWidth === 960)!.root).toBeDefined()

    const plain = mountLayout(withoutOwn as LayoutTree)
    api!.drop([2], 'saved-p', 'bottom')
    await nextTick()
    expect(out.sources).toEqual(plain.last().sources)
  })

  // covers: T8
  it('adding a block through the inserter keeps a drawn 960 arrangement', async () => {
    const { last } = mountLayout(withOwn)
    useActiveLayoutInserter().drop([0], 'd', 'right')
    await nextTick()
    const out = last()
    const at960 = prepareTiers(out).breakpoints!.find(b => b.minWidth === 960)!
    expect(at960.root).toBeDefined()
    expect(widthsAt(out, 960)).toEqual([20, 40, 40])
    // The new block shares a's 20 % at 960 with it.
    const first = (resolveLayoutAtWidth(prepareTiers(out), 960).root as LayoutSplit).children[0] as LayoutNode
    expect(first.type).toBe('split')
  })
})

/** #5584 — a marked layout (`exactBreakpoints`): 40/30/30, 60/20/20 from 561, 20/40/40 from 851. */
const marked: LayoutTree = {
  renderer: 'panes',
  root: row([40, 30, 30]),
  breakpoints: [
    { minWidth: 561, root: row([60, 20, 20]) },
    { minWidth: 851, root: row([20, 40, 40]) },
  ],
  exactBreakpoints: true,
}

describe('Layout.vue — a marked layout keeps its exact widths (#5584)', () => {
  // covers: #5576 T8 (second half)
  it('adding a block keeps 561, 851 and the mark', async () => {
    const { last } = mountLayout(marked)
    api!.drop([2], 'd', 'right')
    await nextTick()
    const out = last()
    expect(out.exactBreakpoints).toBe(true)
    expect(out.breakpoints!.map(b => b.minWidth)).toEqual([561, 851])
    expect(widthsAt(out, 560).slice(0, 2)).toEqual([40, 30])
    expect(widthsAt(out, 561).slice(0, 2)).toEqual([60, 20])
    expect(widthsAt(out, 851).slice(0, 2)).toEqual([20, 40])
  })

  it('removing a block keeps the mark; an edit that leaves no breakpoints drops it', async () => {
    const { last } = mountLayout(marked)
    api!.remove([2])
    await nextTick()
    expect(last().exactBreakpoints).toBe(true)
    expect(last().breakpoints!.map(b => b.minWidth)).toEqual([561, 851])

    // A stale checkpoint (another shape, never drawn) is gone after the edit, and the mark with it.
    const stale: LayoutTree = { ...marked, breakpoints: [{ minWidth: 561, root: { type: 'leaf', blockId: 'x' } }] }
    const second = mountLayout(stale)
    api!.remove([2])
    await nextTick()
    expect(second.last().breakpoints).toBeUndefined()
    expect(second.last()).not.toHaveProperty('exactBreakpoints')
  })
})
