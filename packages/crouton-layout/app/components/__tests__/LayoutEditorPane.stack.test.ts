/**
 * #5504 (T2, T3, T4, T6) — the editor pane stacks a horizontal split that doesn't fit side
 * by side, at the page's own threshold (`splitStacks`), and settles there.
 *
 * Real entry point: the real `LayoutEditorPane.vue` (recursing into itself), measured
 * through VueUse's real `useElementSize` on a controllable ResizeObserver (the harness of
 * `LayoutRenderer.stack-settle.test.ts`). Two splitters: a light stand-in for the shape
 * checks, and — for the "tree stays as saved" check — reka-ui's real `SplitterGroup` /
 * `SplitterPanel` rendered as Nuxt UI's `Splitter.vue` does (as `Layout.second-calendar.test.ts`;
 * Nuxt UI itself needs `#imports`, which a plain vitest run cannot resolve).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref, type App, type PropType } from 'vue'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import type { LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { LAYOUT_EDIT_KEY } from '../../composables/useCroutonLayoutEdit'
import { LAYOUT_PADDED_KEY } from '../../utils/layout-gap'

const registry: CroutonLayoutBlockRegistry = {
  calendar: { id: 'calendar', name: 'Calendar', description: '', icon: '', component: 'TestBlock', minWidth: 520 },
}

const twoCalendars = (a = 65, b = 35): LayoutSplit => reactive({
  type: 'split',
  direction: 'horizontal',
  children: [
    { type: 'leaf', blockId: 'calendar', defaultSize: a },
    { type: 'leaf', blockId: 'calendar', defaultSize: b },
  ],
}) as LayoutSplit

// A controllable ResizeObserver: `observe(el)` reports `currentWidth` on the next macrotask
// (as a real observer does on attach); `fire()` re-reports to every live observation.
let currentWidth = 0
const live = new Set<FakeRO>()
class FakeRO {
  targets = new Set<Element>()
  constructor(private cb: ResizeObserverCallback) { live.add(this) }
  observe(el: Element) {
    this.targets.add(el)
    setTimeout(() => { if (this.targets.has(el)) this.report(el) }, 0)
  }
  unobserve(el: Element) { this.targets.delete(el) }
  disconnect() { this.targets.clear(); live.delete(this) }
  report(el: Element) {
    const entry = {
      target: el,
      contentRect: { width: currentWidth, height: 800 },
      contentBoxSize: [{ inlineSize: currentWidth, blockSize: 800 }],
      borderBoxSize: [{ inlineSize: currentWidth, blockSize: 800 }],
    } as unknown as ResizeObserverEntry
    this.cb([entry], this as unknown as ResizeObserver)
  }
  fire() { for (const el of this.targets) this.report(el) }
}

async function ticks(n: number) {
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0))
    await nextTick()
  }
}

/** A light splitter stand-in: one `data-panel` per item, the pane slot inside. */
const StubSplitter = defineComponent({
  props: { items: { type: Array, default: () => [] }, orientation: { type: String, default: 'horizontal' } },
  setup(props, { slots }) {
    return () => h('div', { 'data-test': 'splitter' },
      (props.items as unknown[]).map((_, index) => h('div', { 'data-panel': '' }, slots.pane?.({ index }))))
  },
})

/** Nuxt UI's `Splitter.vue` template, on the real reka-ui splitter. */
type Item = { defaultSize?: number, minSize?: number, maxSize?: number, slot?: string }
const RekaSplitter = defineComponent({
  props: {
    orientation: { type: String as PropType<'horizontal' | 'vertical'>, default: 'horizontal' },
    items: { type: Array as PropType<Item[]>, default: () => [] },
  },
  emits: ['layout'],
  setup(props, { slots, emit }) {
    return () => h(SplitterGroup, { 'direction': props.orientation, 'data-test': 'splitter', 'onLayout': (s: number[]) => emit('layout', s) }, () =>
      props.items.flatMap((item, index) => [
        ...(index > 0 ? [h(SplitterResizeHandle, { key: `h${index}` })] : []),
        h(SplitterPanel, { key: index, defaultSize: item.defaultSize, minSize: item.minSize, maxSize: item.maxSize }, () =>
          slots.pane?.({ item, index })),
      ]))
  },
})

let app: App | null = null
let el: HTMLElement
let mo: MutationObserver | null = null
let switches = 0

beforeEach(() => {
  currentWidth = 0
  switches = 0
  live.clear()
  vi.stubGlobal('ResizeObserver', FakeRO)
  ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeRO
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
    getBlock: (id: string) => registry[id],
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  el = document.createElement('div')
  document.body.appendChild(el)
})
afterEach(() => {
  mo?.disconnect()
  mo = null
  app?.unmount()
  app = null
  el.remove()
  vi.unstubAllGlobals()
})

function mountPane(node: LayoutSplit, splitter: 'stub' | 'reka' = 'stub') {
  const editor = {
    selectedPath: ref<string | null>(null),
    dragging: ref(false),
    select: vi.fn(),
    remove: vi.fn(),
    drop: vi.fn(),
    // Like the real edit API: persist the splitter's sizes into the tree.
    resize: vi.fn((path: number[], sizes: number[]) => {
      if (path.length) return
      sizes.forEach((s, i) => { node.children[i]!.defaultSize = s })
    }),
  }
  app = createApp(defineComponent({ render: () => h(LayoutEditorPane, { node, path: [] }) }))
  app.provide(LAYOUT_EDIT_KEY, editor as never)
  // The pane inside the layout's edge space (#5851) — as `Layout.vue` draws it.
  app.provide(LAYOUT_PADDED_KEY, true)
  app.component('CroutonLayoutEditorPane', LayoutEditorPane)
  app.component('USplitter', splitter === 'reka' ? RekaSplitter : StubSplitter)
  app.component('UBadge', defineComponent({ setup: (_, { slots }) => () => h('span', slots.default?.()) }))
  app.component('CroutonLayoutEditorDropZones', defineComponent({ render: () => null }))
  app.component('CroutonLayoutEditorNestedPane', defineComponent({ render: () => null }))
  app.component('TestBlock', defineComponent({ render: () => h('div', 'calendar') }))
  app.mount(el)
  // Count branch switches on the measured WRAPPER (it never changes itself, so counting at
  // `el` would pass trivially). Each new branch ELEMENT added = one switch.
  mo = new MutationObserver((records) => {
    for (const r of records) r.addedNodes.forEach((n) => { if (n.nodeType === 1) switches++ })
  })
  mo.observe(wrapper(), { childList: true })
  return editor
}

const wrapper = () => el.firstElementChild as HTMLElement
/** The active branch element INSIDE the measured wrapper. */
const branch = () => wrapper()?.firstElementChild as HTMLElement | null
const isStacked = () => branch()?.getAttribute('data-testid') === 'editor-stack'
const isSplitter = () => branch()?.getAttribute('data-test') === 'splitter'
const panePaths = () => Array.from(el.querySelectorAll('[data-testid="editor-pane"]')).map(p => p.getAttribute('data-path'))

describe('LayoutEditorPane — a split that doesn\'t fit is stacked, as on the page (#5504)', () => {
  // covers: T2
  it('two 520 px Calendars at 390 px: stacked column, no splitter, panes 0 and 1 in order', async () => {
    currentWidth = 390
    mountPane(twoCalendars())
    await ticks(20)
    expect(isStacked()).toBe(true)
    expect(el.querySelector('[data-test="splitter"]')).toBeNull()
    expect(panePaths()).toEqual(['0', '1'])
    // Each child is full width; a Fit (default) block gets no 288 px floor.
    for (const c of Array.from(branch()!.children)) {
      expect(c.classList.contains('w-full')).toBe(true)
      expect(c.classList.contains('shrink-0')).toBe(true)
    }
    expect(branch()!.className).toContain('overflow-y-auto')
  })

  // covers: T3
  it('the same split at 1100 px still draws the splitter (guard)', async () => {
    currentWidth = 1100
    mountPane(twoCalendars())
    await ticks(20)
    expect(isSplitter()).toBe(true)
    expect(el.querySelector('[data-testid="editor-stack"]')).toBeNull()
    expect(panePaths()).toEqual(['0', '1'])
  })

  // covers: T4
  it('stacked: tapping the second pane selects [1] and nothing else', async () => {
    currentWidth = 390
    const editor = mountPane(twoCalendars())
    await ticks(20)
    expect(isStacked()).toBe(true)
    const callsBefore = editor.resize.mock.calls.length
    ;(el.querySelector('[data-testid="editor-pane"][data-path="1"]') as HTMLElement).click()
    await nextTick()
    expect(editor.select).toHaveBeenCalledTimes(1)
    expect(editor.select).toHaveBeenCalledWith([1])
    expect(editor.remove).not.toHaveBeenCalled()
    expect(editor.drop).not.toHaveBeenCalled()
    expect(editor.resize.mock.calls.length).toBe(callsBefore)
  })

  // covers: T4
  it('a saved 65/35 split opened at 390 px settles stacked and the tree stays as saved (real reka splitter)', async () => {
    currentWidth = 390
    const node = twoCalendars(65, 35)
    const editor = mountPane(node, 'reka')
    await ticks(20)
    expect(isStacked()).toBe(true)
    const callsWhenStacked = editor.resize.mock.calls.length
    await ticks(20)
    expect(isStacked()).toBe(true)
    expect(editor.resize.mock.calls.length).toBe(callsWhenStacked)
    expect(node.direction).toBe('horizontal')
    expect(node.children.map(c => c.defaultSize)).toEqual([65, 35])
  })

  // covers: T6
  it('a too-narrow split switches to stacked once and stays; widening to 1400 goes back once', async () => {
    currentWidth = 390
    mountPane(twoCalendars())
    await ticks(20)
    expect(isStacked()).toBe(true)
    const settled = switches
    expect(settled).toBeLessThanOrEqual(1)
    await ticks(20)
    expect(isStacked()).toBe(true)
    expect(switches).toBe(settled)

    currentWidth = 1400
    for (const ro of live) ro.fire()
    await ticks(5)
    expect(isSplitter()).toBe(true)
    expect(switches - settled).toBe(1)
    await ticks(20)
    expect(isSplitter()).toBe(true)
    expect(switches - settled).toBe(1)
  })
})
