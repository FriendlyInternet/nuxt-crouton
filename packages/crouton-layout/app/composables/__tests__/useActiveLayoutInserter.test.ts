/**
 * #5091 — the active editable layout, published for an outside Blocks panel.
 *
 * L1: `add(blockId)` goes into that layout and never removes or replaces a block already
 *     there (empty → one leaf; a pane selected → to its right; nothing selected → to the
 *     right of the whole layout, both kept). Through the real `Layout.vue` (pane stubbed,
 *     as in Layout.texts.test.ts) and the emitted `update:modelValue`, plus the pure
 *     `layoutAddTarget` rule.
 * L2: the last layout whose `inserterActive` turned on wins; turning it off or unmounting
 *     clears the slot only if it is still the active one; read-only or inactive never registers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../../components/Layout.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../useCroutonLayoutEdit'
import {
  useActiveLayoutInserter,
  layoutAddTarget,
  registerLayoutInserter,
  unregisterLayoutInserter,
  setLayoutPanelPresent,
} from '../useActiveLayoutInserter'

const blocks: CroutonLayoutBlockRegistry = {
  calendar: { id: 'calendar', name: 'Calendar', description: 'A calendar', icon: 'i-lucide-calendar', component: 'X' },
  list: { id: 'list', name: 'Bookings list', description: 'A list', icon: 'i-lucide-list', component: 'X' },
  filters: { id: 'filters', name: 'Filters', description: 'Filters', icon: 'i-lucide-filter', component: 'X' },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: () => null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  // Layout.vue reads the store registry for groups (#5264); none registered here.
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  // …and the team's saved blocks (#5426); none here.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})

const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  setLayoutPanelPresent(false)
  vi.unstubAllGlobals()
})

const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
const stubs = {
  UBadge: true, UButton: true, UIcon: true, UFormField: true,
  USwitch: true, UInputNumber: true, USelect: true, UInput: true,
}

function mountLayout(props: Record<string, unknown>) {
  let api: LayoutEditApi | undefined
  const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
  const wrapper = mount(Layout, {
    props,
    global: { stubs: { CroutonLayoutEditorPane: EditorPane, ...stubs } },
  })
  mounted.push(wrapper)
  return { wrapper, api: () => api! }
}

const lastEmitted = (w: VueWrapper) =>
  (w.emitted('update:modelValue')?.at(-1)?.[0] ?? null) as LayoutTree | null

/** Every leaf blockId in document order. */
const leaves = (n: LayoutNode | null | undefined): string[] =>
  !n ? [] : n.type === 'leaf' ? [n.blockId] : n.type === 'split' ? n.children.flatMap(leaves) : []

describe('L1 — add goes into the active layout and never replaces a block', () => {
  it('layoutAddTarget: empty → center at root; selected pane → its right; else → right of root', () => {
    const two: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('calendar'), leaf('list')] } as LayoutNode
    expect(layoutAddTarget(null, null)).toEqual({ path: [], edge: 'center' })
    expect(layoutAddTarget(null, [1])).toEqual({ path: [], edge: 'center' })
    expect(layoutAddTarget(two, [1])).toEqual({ path: [1], edge: 'right' })
    expect(layoutAddTarget(two, null)).toEqual({ path: [], edge: 'right' })
    // a stale selection (path no longer exists) falls back to the root's right
    expect(layoutAddTarget(two, [5])).toEqual({ path: [], edge: 'right' })
    expect(layoutAddTarget(leaf('calendar'), [])).toEqual({ path: [], edge: 'right' })
  })

  it('on an empty layout, add("calendar") gives one Calendar leaf', () => {
    const { wrapper } = mountLayout({ modelValue: null, inserterActive: true })
    const ins = useActiveLayoutInserter()
    expect(ins.active.value).toBe(true)
    expect(ins.add('calendar')).toBe(true)
    expect(lastEmitted(wrapper)?.root).toEqual(leaf('calendar'))
  })

  it('with a pane selected, the new block lands to that pane\'s right', () => {
    const two: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('calendar'), leaf('list')] } as LayoutNode
    const { wrapper, api } = mountLayout({ modelValue: tree(two), inserterActive: true })
    api().select([0])
    useActiveLayoutInserter().add('filters')
    const root = lastEmitted(wrapper)?.root
    expect(leaves(root)).toEqual(['calendar', 'filters', 'list'])
  })

  it('with two blocks and nothing selected, both stay and a third is added', () => {
    const two: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('calendar'), leaf('list')] } as LayoutNode
    const { wrapper } = mountLayout({ modelValue: tree(two), inserterActive: true })
    useActiveLayoutInserter().add('filters')
    expect(leaves(lastEmitted(wrapper)?.root)).toEqual(['calendar', 'list', 'filters'])
  })

  it('items are the layout blocks as { id, name, icon, description }', () => {
    mountLayout({ modelValue: null, inserterActive: true })
    expect(useActiveLayoutInserter().items.value).toEqual([
      { id: 'calendar', name: 'Calendar', icon: 'i-lucide-calendar', description: 'A calendar' },
      { id: 'list', name: 'Bookings list', icon: 'i-lucide-list', description: 'A list' },
      { id: 'filters', name: 'Filters', icon: 'i-lucide-filter', description: 'Filters' },
    ])
  })

  it('add with no active layout returns false', () => {
    expect(useActiveLayoutInserter().active.value).toBe(false)
    expect(useActiveLayoutInserter().add('calendar')).toBe(false)
  })

  it('drop with no active layout returns false (#5188)', () => {
    expect(useActiveLayoutInserter().drop([0], 'calendar', 'right')).toBe(false)
  })

  it('drop(path, blockId, edge) places the block where a laptop drop on that zone would (#5188)', () => {
    const two: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('calendar'), leaf('list')] } as LayoutNode
    const { wrapper } = mountLayout({ modelValue: tree(two), inserterActive: true })
    expect(useActiveLayoutInserter().drop([0], 'filters', 'right')).toBe(true)
    expect(leaves(lastEmitted(wrapper)?.root)).toEqual(['calendar', 'filters', 'list'])
  })
})

describe('L2 — which layout is active', () => {
  it('the last layout turned on wins; turning off the other one leaves it active', async () => {
    const a = mountLayout({ modelValue: null, inserterActive: true })
    const b = mountLayout({ modelValue: null, inserterActive: false })
    const ins = useActiveLayoutInserter()

    await b.wrapper.setProps({ inserterActive: true })
    ins.add('calendar')
    expect(lastEmitted(b.wrapper)?.root).toEqual(leaf('calendar'))
    expect(a.wrapper.emitted('update:modelValue')).toBeUndefined()

    // A turning off is not the active one → B stays
    await a.wrapper.setProps({ inserterActive: false })
    expect(ins.active.value).toBe(true)

    // B turning off clears it
    await b.wrapper.setProps({ inserterActive: false })
    expect(ins.active.value).toBe(false)
  })

  it('unmounting clears the slot only if it is still the active one', () => {
    const a = mountLayout({ modelValue: null, inserterActive: true })
    const b = mountLayout({ modelValue: null, inserterActive: true })
    const ins = useActiveLayoutInserter()
    a.wrapper.unmount()
    mounted.splice(mounted.indexOf(a.wrapper), 1)
    expect(ins.active.value).toBe(true)
    b.wrapper.unmount()
    mounted.splice(mounted.indexOf(b.wrapper), 1)
    expect(ins.active.value).toBe(false)
  })

  it('a read-only layout or one with inserterActive=false never registers', async () => {
    const ro = mountLayout({ modelValue: null, editable: false, inserterActive: true })
    mountLayout({ modelValue: null })
    expect(useActiveLayoutInserter().active.value).toBe(false)
    await ro.wrapper.setProps({ editable: true })
    await nextTick()
    expect(useActiveLayoutInserter().active.value).toBe(true)
  })

  it('unregister with a stale id leaves the current registration', () => {
    const id = Symbol('x')
    registerLayoutInserter({ id, items: () => [], add: () => {}, drop: () => {}, setDragging: () => {} })
    unregisterLayoutInserter(Symbol('other'))
    expect(useActiveLayoutInserter().active.value).toBe(true)
    unregisterLayoutInserter(id)
    expect(useActiveLayoutInserter().active.value).toBe(false)
  })

  it('panelPresent follows setLayoutPanelPresent', () => {
    const { panelPresent } = useActiveLayoutInserter()
    expect(panelPresent.value).toBe(false)
    setLayoutPanelPresent(true)
    expect(panelPresent.value).toBe(true)
  })
})
