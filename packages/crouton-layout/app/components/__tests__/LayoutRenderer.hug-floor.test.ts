/**
 * A vertical split with a content-sized (`hug`) pane keeps its other panes at their own
 * minimum height (#2562).
 *
 * Before: the hug branch gave every `fill` pane `flex:1 1 0` + `min-h-0` and dropped the
 * block's declared `minHeight`. On a phone, booking-demo's rail (Filters · Locations ·
 * New booking · List) put an open New booking form (hug) beside Locations (160 px) and the
 * List (240 px) — both were squashed to 16 px and a strip of a location card peeked above
 * the form header. The stacked layout already floors its panes; the hug branch now does too.
 *
 * Tree: booking-demo's real rail (`pocs/booking-demo/app/pages/admin/[team]/blocks.vue`),
 * floors from crouton-bookings' `app.config.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'

vi.mock('../../composables/useLayoutFlip', () => ({ useLayoutFlip: () => {} }))

const registry: CroutonLayoutBlockRegistry = {
  'bookings-filters': { id: 'bookings-filters', name: 'Filters', description: '', icon: '', component: 'TestFilters', minWidth: 240, minHeight: 56, sizing: { width: 'fill', height: 'hug' } },
  'bookings-locations': { id: 'bookings-locations', name: 'Locations', description: '', icon: '', component: 'TestLocations', minWidth: 220, minHeight: 160, sizing: { width: 'fill', height: 'fill' } },
  'bookings-create': { id: 'bookings-create', name: 'New booking', description: '', icon: '', component: 'TestCreate', minWidth: 280, minHeight: 120, sizing: { width: 'fill', height: 'hug' } },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'TestList', minWidth: 300, minHeight: 240, sizing: { width: 'fill', height: 'fill' } },
} as CroutonLayoutBlockRegistry

const rail: LayoutSplit = {
  type: 'split',
  direction: 'vertical',
  children: [
    { type: 'leaf', blockId: 'bookings-filters', defaultSize: 30 },
    { type: 'leaf', blockId: 'bookings-locations', defaultSize: 30 },
    { type: 'leaf', blockId: 'bookings-create', defaultSize: 25 },
    { type: 'leaf', blockId: 'bookings-list', defaultSize: 40 },
  ],
}

class FakeRO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let app: App | null = null
let el: HTMLElement

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeRO)
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  el = document.createElement('div')
  document.body.appendChild(el)
})
afterEach(() => {
  app?.unmount()
  app = null
  el.remove()
  vi.unstubAllGlobals()
})

async function mount(node: LayoutSplit) {
  app = createApp(defineComponent({ render: () => h(LayoutRenderer, { node, interactive: true }) }))
  app.component('CroutonLayoutRenderer', LayoutRenderer)
  app.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  app.component('USplitter', defineComponent({ render: () => h('div', { 'data-test': 'splitter' }) }))
  for (const name of ['TestFilters', 'TestLocations', 'TestCreate', 'TestList'])
    app.component(name, defineComponent({ render: () => h('div', name) }))
  app.mount(el)
  await nextTick()
}

const panes = () => Array.from(el.querySelectorAll<HTMLElement>('[data-crouton-pane]'))

describe('a hug pane does not squash its fill neighbours (#2562)', () => {
  it('renders the rail through the hug branch, not the splitter', async () => {
    await mount(rail)
    expect(el.querySelector('[data-test="splitter"]')).toBeNull()
    expect(panes()).toHaveLength(4)
  })

  it('floors Locations at 160 px and the List at 240 px', async () => {
    await mount(rail)
    const [, locations, , list] = panes()
    expect(locations!.style.flex).toMatch(/^1 1 0/)
    expect(locations!.style.minHeight).toBe('160px')
    expect(list!.style.minHeight).toBe('240px')
  })

  it('leaves the hug panes content-sized', async () => {
    await mount(rail)
    const [filters, , create] = panes()
    expect(filters!.style.flex).toBe('0 0 auto')
    expect(create!.style.flex).toBe('0 0 auto')
  })
})
