/**
 * A Fit pane in a stacked interactive row is as tall as what it shows (#5099).
 *
 * Before: the stacked branch gave EVERY pane `min-h-72` (288px). The bookings calendar in
 * week view is one row (~156px with padding), so on a phone a ~140px empty band sat under it.
 *
 * After: a pane whose child derives `height: 'hug'` (Fit) drops the floor; Fill panes and
 * sub-splits (a split always derives fill) keep `min-h-72`.
 *
 * Harness from `LayoutRenderer.stack-settle.test.ts`; stacking is forced by an injected
 * container width of 390 with an observer that reports nothing (`basisWidth` falls back).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'
import { LAYOUT_CONTAINER_WIDTH_KEY } from '../../composables/useCroutonLayoutResponsive'

vi.mock('../../composables/useLayoutFlip', () => ({ useLayoutFlip: () => {} }))

const registry: CroutonLayoutBlockRegistry = {
  'bookings-calendar-only': { id: 'bookings-calendar-only', name: 'Calendar', description: '', icon: '', component: 'TestCalendar', minWidth: 460, minHeight: 160, sizing: { width: 'fill', height: 'hug' } },
  'bookings-locations': { id: 'bookings-locations', name: 'Locations', description: '', icon: '', component: 'TestLocations', minWidth: 220, minHeight: 160, sizing: { width: 'fill', height: 'fill' } },
  'bookings-filters': { id: 'bookings-filters', name: 'Filters', description: '', icon: '', component: 'TestFilters', minWidth: 240, minHeight: 56, sizing: { width: 'fill', height: 'hug' } },
  'bookings-list': { id: 'bookings-list', name: 'List', description: '', icon: '', component: 'TestList', minWidth: 300, minHeight: 240, sizing: { width: 'fill', height: 'fill' } },
}

const tree: LayoutSplit = {
  type: 'split',
  direction: 'horizontal',
  children: [
    { type: 'leaf', blockId: 'bookings-calendar-only', defaultSize: 40 },
    { type: 'leaf', blockId: 'bookings-locations', defaultSize: 20 },
    {
      type: 'split',
      direction: 'vertical',
      defaultSize: 40,
      children: [
        { type: 'leaf', blockId: 'bookings-filters', defaultSize: 30 },
        { type: 'leaf', blockId: 'bookings-list', defaultSize: 70 },
      ],
    },
  ],
}

// No-op observer: reports nothing, so the renderer uses the injected width.
class FakeRO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function ticks(n: number) {
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0))
    await nextTick()
  }
}

let app: App | null = null
let el: HTMLElement

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeRO)
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeRO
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

function mount() {
  app = createApp(defineComponent({ render: () => h(LayoutRenderer, { node: tree, interactive: true }) }))
  app.provide(LAYOUT_CONTAINER_WIDTH_KEY, ref(390))
  app.component('CroutonLayoutRenderer', LayoutRenderer)
  app.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  app.component('USplitter', defineComponent({
    props: { items: { type: Array, default: () => [] }, orientation: { type: String, default: 'horizontal' } },
    setup(props, { slots }) {
      return () => h('div', { 'data-test': 'splitter' },
        (props.items as unknown[]).map((_, index) => h('div', { 'data-panel': '' }, slots.pane?.({ index, collapsed: false, collapse: () => {}, expand: () => {} }))))
    },
  }))
  for (const name of ['TestCalendar', 'TestFilters', 'TestLocations', 'TestList'])
    app.component(name, defineComponent({ render: () => h('div', name) }))
  app.mount(el)
}

// The stacked branch element inside the measured wrapper.
const stacked = () => (el.firstElementChild as HTMLElement)?.firstElementChild as HTMLElement | null
const topPanes = () => Array.from(stacked()?.children ?? []).filter(c => c.hasAttribute('data-crouton-pane')) as HTMLElement[]

describe('stacked interactive row: a Fit pane has no 288px floor (#5099)', () => {
  // covers: T1
  it('drops min-h-72 only on the Fit pane; the Fill pane and the sub-split keep it', async () => {
    mount()
    await ticks(10)
    const panes = topPanes()
    expect(panes).toHaveLength(3)
    // Pane 0 — calendar-only, Fit (hug height).
    expect(panes[0]!.classList.contains('min-h-72')).toBe(false)
    expect(panes[0]!.classList.contains('shrink-0')).toBe(true)
    // Pane 1 — locations, Fill.
    expect(panes[1]!.classList.contains('min-h-72')).toBe(true)
    // Pane 2 — a sub-split, which always derives fill.
    expect(panes[2]!.classList.contains('min-h-72')).toBe(true)
  })
})
