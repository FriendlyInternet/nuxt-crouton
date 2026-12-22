/**
 * T9 (#5504) — the interactive renderer stacks at the page's own threshold (`splitStacks`,
 * `Math.round(softMinWidth)`), not at the capped `panelMinSizePct` sum it used before.
 *
 * Calendar (520) + Options (40): the page stacks below 560 px. The old rule summed the
 * capped percentages — at 450 px that is min(115.6, 90) + 8.9 = 98.9 < 100 → no stack, so
 * Preview / the editor frame / the Builder squeezed two columns the page would stack.
 *
 * Real entry point: the real `LayoutRenderer.vue` (interactive), measured through VueUse's
 * real `useElementSize` on a controllable ResizeObserver (harness of `LayoutRenderer.stack-settle.test.ts`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutRenderer from '../LayoutRenderer.vue'

vi.mock('../../composables/useLayoutFlip', () => ({ useLayoutFlip: () => {} }))

const registry: CroutonLayoutBlockRegistry = {
  calendar: { id: 'calendar', name: 'Calendar', description: '', icon: '', component: 'TestBlock', minWidth: 520 },
  options: { id: 'options', name: 'Options', description: '', icon: '', component: 'TestBlock', minWidth: 40 },
}
const tree: LayoutSplit = {
  type: 'split',
  direction: 'horizontal',
  children: [
    { type: 'leaf', blockId: 'calendar', defaultSize: 70 },
    { type: 'leaf', blockId: 'options', defaultSize: 30 },
  ],
}

let currentWidth = 0
class FakeRO {
  targets = new Set<Element>()
  constructor(private cb: ResizeObserverCallback) {}
  observe(el: Element) {
    this.targets.add(el)
    setTimeout(() => {
      if (!this.targets.has(el)) return
      const entry = {
        target: el,
        contentRect: { width: currentWidth, height: 800 },
        contentBoxSize: [{ inlineSize: currentWidth, blockSize: 800 }],
        borderBoxSize: [{ inlineSize: currentWidth, blockSize: 800 }],
      } as unknown as ResizeObserverEntry
      this.cb([entry], this as unknown as ResizeObserver)
    }, 0)
  }
  unobserve(el: Element) { this.targets.delete(el) }
  disconnect() { this.targets.clear() }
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
  currentWidth = 0
  vi.stubGlobal('ResizeObserver', FakeRO)
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeRO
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
  app.component('CroutonLayoutRenderer', LayoutRenderer)
  app.component('CroutonLayoutCollapseHandle', defineComponent({ render: () => null }))
  app.component('USplitter', defineComponent({
    props: { items: { type: Array, default: () => [] } },
    setup(props, { slots }) {
      return () => h('div', { 'data-test': 'splitter' },
        (props.items as unknown[]).map((_, index) => h('div', { 'data-panel': '' }, slots.pane?.({ index, collapsed: false, collapse: () => {}, expand: () => {} }))))
    },
  }))
  app.component('TestBlock', defineComponent({ render: () => h('div', 'block') }))
  app.mount(el)
}

const branch = () => (el.firstElementChild as HTMLElement | null)?.firstElementChild as HTMLElement | null
const isSplitter = () => branch()?.getAttribute('data-test') === 'splitter'
const isStacked = () => {
  const b = branch()
  return !!b && !isSplitter() && b.classList.contains('flex-col')
    && Array.from(b.children).every(c => c.hasAttribute('data-crouton-pane'))
}

describe('interactive renderer — stacks at the page threshold (#5504)', () => {
  // covers: T9
  it('Calendar + Options at 450 px is stacked (the page stacks below 560)', async () => {
    currentWidth = 450
    mount()
    await ticks(20)
    expect(isStacked()).toBe(true)
    expect(el.querySelector('[data-test="splitter"]')).toBeNull()
  })

  // covers: T9
  it('Calendar + Options at 600 px draws the splitter', async () => {
    currentWidth = 600
    mount()
    await ticks(20)
    expect(isSplitter()).toBe(true)
  })
})
