/**
 * E6 (#4762) — rule: an edit in the page's inline composer (`CroutonLayout`) never
 * drops the breakpoints set in Edit layout, nor the tree's `sources` map.
 *
 * Mounts the real `Layout.vue` and drives one edit through the real edit API it
 * provides (the same pattern as LayoutStoreScope.test.ts case (h)); only the
 * editor pane (which would render the drag surface) and the Nuxt UI chrome are
 * stubbed, and the block registry auto-import is stubbed with one test block.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, inject, ref } from 'vue'
import type { LayoutBreakpoint, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'
import { pointsOf } from '../../utils/layout-sizes'

const blocks: CroutonLayoutBlockRegistry = {
  counter: { id: 'counter', name: 'Counter', description: '', icon: '', component: 'TestCounter' },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  // Layout.vue reads the store registry for groups (#5264); none registered here.
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  // …and the team's saved blocks (#5426); none here.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const leaf = (blockId: string, source?: string): LayoutNode => ({ type: 'leaf', blockId, ...(source ? { source } : {}) })
const split = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const sized = (n: LayoutNode, defaultSize: number): LayoutNode => ({ ...n, defaultSize })

describe('CroutonLayout inline edit (#4762)', () => {
  // Changed on purpose (#5628): a resize now counts at ONE width. The width is not measured
  // here (happy-dom: 0), so it goes to the base — the widest checkpoint — and the main root
  // (the narrowest version) and the points stay as they were.
  it('a resize at the base changes the widest checkpoint only, keeping the points and sources', () => {
    let api: LayoutEditApi | undefined
    const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
    const breakpoints: LayoutBreakpoint[] = [
      { minWidth: 480, label: 'Medium', collapsed: ['counter'] },
      { minWidth: 720, collapsed: [], root: split(sized(leaf('counter', 'test'), 40), sized(leaf('counter', 'test'), 60)) },
    ]
    const sources = { test: { options: { start: 3 } } }
    const model: LayoutTree = { renderer: 'panes', root: split(leaf('counter', 'test'), leaf('counter', 'test')), breakpoints, sources }
    const w = mount(Layout, {
      props: { modelValue: model },
      global: {
        stubs: { CroutonLayoutEditorPane: EditorPane, UBadge: true, UButton: true, UIcon: true, UFormField: true, USwitch: true, UInputNumber: true, USelect: true, UInput: true },
      },
    })
    const before = pointsOf(model)
    api!.resize([], [30, 70])
    const emitted = w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree
    const widest = emitted.breakpoints!.at(-1)!
    expect((widest.root as { children: LayoutNode[] }).children.map(c => c.defaultSize)).toEqual([30, 70])
    expect(emitted.root).toEqual(model.root)
    expect(pointsOf(emitted)).toEqual(before)
    expect(emitted.breakpoints!.find(b => b.minWidth === 480)?.collapsed).toEqual(['counter'])
    expect(emitted.sources).toEqual({ test: { options: { start: 3 } } })
  })

  it('(#5015 S2) an inline edit keeps `foldedOpen: \'page\'`; a tree without it emits none', () => {
    let api: LayoutEditApi | undefined
    const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
    const stubs = { CroutonLayoutEditorPane: EditorPane, UBadge: true, UButton: true, UIcon: true, UFormField: true, USwitch: true, UInputNumber: true, USelect: true, UInput: true }
    const w = mount(Layout, {
      props: { modelValue: { renderer: 'panes', root: split(leaf('counter'), leaf('counter')), foldedOpen: 'page' } as LayoutTree },
      global: { stubs },
    })
    api!.resize([], [40, 60])
    expect((w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree).foldedOpen).toBe('page')

    // The watch re-syncs from a new modelValue: dropping the key drops it on the next edit.
    w.setProps({ modelValue: { renderer: 'panes', root: split(leaf('counter'), leaf('counter')) } })
    return w.vm.$nextTick().then(() => {
      api!.resize([], [30, 70])
      expect('foldedOpen' in (w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree)).toBe(false)
    })
  })

  it('a tree without breakpoints still emits none', () => {
    let api: LayoutEditApi | undefined
    const EditorPane = defineComponent({ setup() { api = inject(LAYOUT_EDIT_KEY); return () => h('div') } })
    const w = mount(Layout, {
      props: { modelValue: { renderer: 'panes', root: split(leaf('counter'), leaf('counter')) } },
      global: { stubs: { CroutonLayoutEditorPane: EditorPane, UBadge: true, UButton: true, UIcon: true, UFormField: true, USwitch: true, UInputNumber: true, USelect: true, UInput: true } },
    })
    api!.resize([], [40, 60])
    const emitted = w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree
    expect('breakpoints' in emitted).toBe(false)
  })
})
