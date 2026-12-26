/**
 * #5832 T8/T9 — the full-screen editor gets « Bloc / Bouton » per leaf instead of « Replier ».
 *
 * T8: « Button » at 479 emits exactly `setShownAs(tree, path, 479, 'button')`; two copies of
 *     a block get their own rows and only one becomes a button; « Block » brings it back; a
 *     leaf inside a nested box becomes a button and a block again; no « Collapse » and no
 *     « Folded blocks open »; `foldedOpen` is carried through; each row's group has
 *     `role="group"` and the block's name as `aria-label`.
 * T9: a leaf that is still folded (a Builder tree): neither tab selected; « Block » takes it
 *     out of `collapsed`; mounting emits nothing.
 *
 * Leaves carry pane ids, so `setShownAs` makes no random ids and the emits compare exactly.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutBreakpointAuthor from '../LayoutBreakpointAuthor.vue'
import { isLeafButton, isLeafCollapsed, prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../../utils/layout-responsive'
import { setShownAs } from '../../utils/layout-sizes'
import en from '../../../i18n/locales/en.json'

type Messages = Record<string, unknown>
const lookup = (key: string): string | undefined => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Messages)[k] : undefined), en)
  return typeof v === 'string' ? v : undefined
}

const blocks: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: '', component: 'TestBlock' },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: '', component: 'TestBlock' },
}

beforeEach(() => {
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(key)?.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? '')) ?? `[${key}]`,
  }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({ blocks: ref(blocks), getBlock: (id: string) => blocks[id] }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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
const FrameStub = defineComponent({
  name: 'FrameStub',
  props: { tree: { type: Object, required: true }, width: { type: Number, default: undefined } },
  setup: () => () => h('div', { class: 'frame-stub' }),
})
const global = {
  components: {
    UTabs,
    UButton: defineComponent({ props: { label: String }, setup: p => () => h('button', p.label) }),
    UIcon: defineComponent({ render: () => null }),
    USlider: defineComponent({ render: () => h('div') }),
    UInputNumber: defineComponent({ render: () => h('div') }),
    CroutonLayoutResponsiveRenderer: FrameStub,
  },
}

const leaf = (blockId: string, id: string): LayoutLeaf => ({ type: 'leaf', blockId, id, defaultSize: 50 })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const nested = (root: LayoutNode): LayoutNode => ({ type: 'nested', label: 'Box', layout: { renderer: 'panes', root } })

type W = ReturnType<typeof mount>
const rows = (w: W) => w.findAll('[data-testid="bp-leaf-row"]')
const tab = (w: W, i: number, value: 'block' | 'button') => rows(w)[i]!.find(`.u-tab[data-value="${value}"]`)
const lastEmit = (w: W) => {
  const all = w.emitted('update:modelValue') as [LayoutTree][] | undefined
  return all?.at(-1)?.[0]
}
/** Per pane id at width `t`: 'fold', 'button' or 'block'. */
function stateAt(tree: LayoutTree, t: number, id: string): string {
  const r = resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), t)
  const find = (n: LayoutNode): LayoutLeaf | undefined =>
    n.type === 'leaf' ? (n.id === id ? n : undefined) : n.type === 'nested' ? find(n.layout.root) : n.children.map(find).find(Boolean)
  const l = find(r.root)!
  const c = new Set(r.collapsed)
  return isLeafCollapsed(l, c) ? 'fold' : isLeafButton(l, new Set(r.buttons), c) ? 'button' : 'block'
}
const mountAt = (modelValue: LayoutTree, initialWidth = 479) =>
  mount(LayoutBreakpointAuthor, { props: { modelValue, initialWidth }, global })

describe('LayoutBreakpointAuthor « Bloc / Bouton » (#5832 T8)', () => {
  const two: LayoutTree = { renderer: 'panes', root: row(leaf('locations', 'pl'), leaf('bookings-chart', 'pc')) }

  it('« Button » at 479 emits the same tree as setShownAs', async () => {
    const w = mountAt(two)
    expect(tab(w, 1, 'block').attributes('aria-selected')).toBe('true')
    await tab(w, 1, 'button').trigger('click')
    expect(lastEmit(w)).toEqual(setShownAs(two, [1], 479, 'button'))
    expect(stateAt(lastEmit(w)!, 479, 'pc')).toBe('button')
  })

  it('« Block » brings it back, and the row shows « Button » selected while it is one', async () => {
    const w = mountAt(two)
    await tab(w, 1, 'button').trigger('click')
    await w.setProps({ modelValue: lastEmit(w)! })
    expect(tab(w, 1, 'button').attributes('aria-selected')).toBe('true')
    await tab(w, 1, 'block').trigger('click')
    expect(stateAt(lastEmit(w)!, 479, 'pc')).toBe('block')
  })

  it('choosing what it already is emits nothing', async () => {
    const w = mountAt(two)
    await tab(w, 0, 'block').trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('two copies of a block get their own rows; only the chosen one becomes a button', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(leaf('locations', 'p1'), leaf('locations', 'p2')) }
    const w = mountAt(tree)
    expect(rows(w)).toHaveLength(2)
    await tab(w, 1, 'button').trigger('click')
    const out = lastEmit(w)!
    expect(stateAt(out, 479, 'p2')).toBe('button')
    expect(stateAt(out, 479, 'p1')).toBe('block')
  })

  it('a leaf inside a nested box has its own row and becomes a button and a block again', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(leaf('locations', 'pl'), nested(leaf('bookings-chart', 'pc'))) }
    const w = mountAt(tree)
    expect(rows(w)).toHaveLength(2)
    expect(rows(w)[1]!.text()).toContain('Box')
    await tab(w, 1, 'button').trigger('click')
    const out = lastEmit(w)!
    expect(out).toEqual(setShownAs(tree, [1, 0], 479, 'button'))
    expect(stateAt(out, 479, 'pc')).toBe('button')
    await w.setProps({ modelValue: out })
    await tab(w, 1, 'block').trigger('click')
    expect(stateAt(lastEmit(w)!, 479, 'pc')).toBe('block')
  })

  it('no « Collapse » and no « Folded blocks open »', () => {
    const w = mountAt(two)
    for (const s of ['Collapse', 'Collapsed', 'Folded blocks open', 'Inside the layout', 'Over the page']) expect(w.text()).not.toContain(s)
    expect(w.text()).toContain('Block')
    expect(w.text()).toContain('Button')
  })

  it('a tree with foldedOpen: page keeps it after an edit', async () => {
    const w = mountAt({ ...two, foldedOpen: 'page' })
    await tab(w, 1, 'button').trigger('click')
    expect(lastEmit(w)!.foldedOpen).toBe('page')
  })

  it('each row\'s choice sits in a role="group" labelled with the block\'s name', () => {
    const w = mountAt(two)
    const groups = w.findAll('[role="group"]')
    expect(groups.map(g => g.attributes('aria-label'))).toEqual(['Locations', 'Bookings chart'])
    expect(groups[1]!.find('.u-tabs').exists()).toBe(true)
  })
})

describe('LayoutBreakpointAuthor « Bloc / Bouton » with a folded leaf — a Builder tree (#5832 T9)', () => {
  const folded: LayoutTree = {
    renderer: 'panes',
    root: row(leaf('locations', 'pl'), leaf('bookings-chart', 'pc')),
    breakpoints: [{ minWidth: 0, collapsed: ['bookings-chart'] }],
  }

  it('mounting emits nothing; neither tab is selected for the folded leaf', () => {
    const w = mountAt(folded)
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(tab(w, 1, 'block').attributes('aria-selected')).toBe('false')
    expect(tab(w, 1, 'button').attributes('aria-selected')).toBe('false')
    expect(tab(w, 0, 'block').attributes('aria-selected')).toBe('true')
  })

  it('« Block » takes it out of `collapsed`', async () => {
    const w = mountAt(folded)
    await tab(w, 1, 'block').trigger('click')
    const out = lastEmit(w)!
    expect(stateAt(out, 479, 'pc')).toBe('block')
    expect(resolveLayoutAtWidth(prepareTiers(toEditorBands(out)), 479).collapsed).toEqual([])
  })
})
