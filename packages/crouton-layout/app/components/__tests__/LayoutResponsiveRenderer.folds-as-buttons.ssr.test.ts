/**
 * #5832 T4 — on pages a saved fold is drawn as a button from the server, not as a side tab.
 *
 * « Locations » + « Bookings chart », bounded (as on pages), the chart saved as FOLDED below
 * 480. crouton-pages hands the renderer `foldsToButtons(tree)` (T5 in crouton-pages proves
 * that hand-over); here the real renderer draws that converted tree: the server HTML holds a
 * button with `aria-haspopup="dialog"` and the block's registry name, and no side-tab rail.
 * The control case draws the unconverted tree and does find the rail tab, so the "no rail"
 * check can't pass by matching nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { LayoutLeaf, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'
import { foldsToButtons } from '../../utils/layout-folds'

const registry: CroutonLayoutBlockRegistry = {
  'locations': { id: 'locations', name: 'Locations', description: '', icon: 'i-lucide-map-pin', component: 'TestLocations', minWidth: 220 },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: 'i-lucide-chart', component: 'TestChart', minWidth: 280 },
}

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCrouton', () => ({ croutonStates: ref([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
    getBlock: (id: string) => registry[id],
  }))
  const stores = createLayoutStoreRegistry()
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: stores.get, list: stores.list }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const leaf = (blockId: string): LayoutLeaf => ({ type: 'leaf', blockId, defaultSize: 50 })
/** A saved page layout with a fold: the chart folded below 480 (the old side tab). */
const SAVED_FOLD: LayoutTree = {
  renderer: 'panes',
  root: { type: 'split', direction: 'horizontal', children: [leaf('locations'), leaf('bookings-chart')] },
  breakpoints: [{ minWidth: 0, collapsed: ['bookings-chart'] }, { minWidth: 480, collapsed: [] }],
  foldedOpen: 'page',
}

const block = (tag: string) => defineComponent({ setup: () => () => h('div', { 'data-tag': tag }, tag) })
// Like the real UButton: the label inside, other attributes (title, aria-*) on the `<button>`.
const UButtonStub = defineComponent({
  props: { label: { type: String, default: '' }, icon: { type: String, default: '' } },
  setup: (p, { slots }) => () => h('button', { 'data-icon': p.icon }, [h('span', { 'data-label': '' }, p.label), slots.default?.()]),
})

async function serverHtml(tree: LayoutTree): Promise<HTMLElement> {
  const a = createSSRApp(defineComponent({ render: () => h(LayoutResponsiveRenderer, { tree, interactive: false, bounded: true }) }))
  a.component('CroutonLayoutRenderer', LayoutRenderer)
  a.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  a.component('CroutonPanel', defineComponent({ render: () => null }))
  a.component('USplitter', defineComponent({ render: () => null }))
  a.component('UIcon', defineComponent({ render: () => null }))
  a.component('UButton', UButtonStub)
  a.component('TestLocations', block('locations'))
  a.component('TestChart', block('chart'))
  const el = document.createElement('div')
  el.innerHTML = await renderToString(a)
  return el
}
/** A side-tab rail entry: the tuck button, titled with « Open {name} ». */
const railTabs = (el: HTMLElement) => el.querySelectorAll('button[title="layout.editor.expandBlock"]')

describe('a saved fold on a page is a button, from the server (#5832 T4)', () => {
  it('control: the unconverted tree draws a side-tab rail and no button', async () => {
    const el = await serverHtml(SAVED_FOLD)
    expect(railTabs(el).length).toBeGreaterThan(0)
    expect(el.querySelectorAll('[data-crouton-button]')).toHaveLength(0)
  })

  it('foldsToButtons(saved fold): a button with aria-haspopup="dialog" and « Bookings chart », no rail', async () => {
    const el = await serverHtml(foldsToButtons(SAVED_FOLD))
    const items = el.querySelectorAll('[data-crouton-button]')
    expect(items).toHaveLength(1)
    const button = items[0]!.querySelector('button')!
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.querySelector('[data-label]')!.textContent).toBe('Bookings chart')
    expect(railTabs(el)).toHaveLength(0)
    // The chart block itself is still drawn (in the band where it is a block).
    expect(el.querySelectorAll('[data-tag="chart"]')).toHaveLength(1)
  })
})
