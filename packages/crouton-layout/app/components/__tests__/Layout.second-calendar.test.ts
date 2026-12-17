/**
 * #5264 (owner phone test, PR #5376) — a second Calendar added next to a selected
 * one must not vanish when its settings button is tapped.
 *
 * Cause: an edge drop gave the new leaf its block's `defaultSize` (Calendar: 65)
 * while the pane it split shed its size (→ an even 50), so the new split was
 * 50 + 65 = 115 %. And at phone width each Calendar's `minWidth: 520` is a 90 %
 * panel floor, so the floors alone were 180 %. reka's splitter "normalized" both
 * into sizes that do not add up (`Invalid layout total size: 50%, 65%`) and wrote
 * them back through `editor.resize`, squeezing one Calendar out of view.
 *
 * Real entry point: the real `Layout.vue` + real `LayoutEditorPane.vue`, with
 * `USplitter` as a stand-in that renders reka-ui's real `SplitterGroup` /
 * `SplitterPanel` exactly as Nuxt UI's `Splitter.vue` does (Nuxt UI itself needs
 * `#imports`, which a plain vitest run cannot resolve). The pane is measured at a
 * 390 px phone width through `useElementSize`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import type { CroutonLayoutStoreDefinition, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'

vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  // A phone: every editor pane is 390 px wide.
  return { ...actual, useElementSize: () => ({ width: ref(390), height: ref(600) }) }
})

const blocks: CroutonLayoutBlockRegistry = {
  'bookings-calendar': {
    id: 'bookings-calendar', name: 'Calendar', description: '', icon: '', component: 'TestBlock',
    source: 'bookings', minWidth: 520, defaultSize: 65,
  },
}
const bookingsStore: CroutonLayoutStoreDefinition = {
  id: 'bookings',
  setup: () => ({}),
  feeds: { 'bookings-calendar': {} },
  optionsSchema: [],
}

/** Nuxt UI's `Splitter.vue` template, on the real reka-ui splitter. */
type Item = { defaultSize?: number, minSize?: number, maxSize?: number, slot?: string }
const USplitter = defineComponent({
  props: {
    orientation: { type: String as PropType<'horizontal' | 'vertical'>, default: 'horizontal' },
    items: { type: Array as PropType<Item[]>, default: () => [] },
  },
  emits: ['layout'],
  setup(props, { slots, emit }) {
    return () => h(SplitterGroup, { direction: props.orientation, onLayout: (s: number[]) => emit('layout', s) }, () =>
      props.items.flatMap((item, index) => [
        ...(index > 0 ? [h(SplitterResizeHandle, { key: `h${index}` })] : []),
        h(SplitterPanel, { key: index, defaultSize: item.defaultSize, minSize: item.minSize, maxSize: item.maxSize }, () =>
          slots[item.slot || `panel-${index}`]?.({ item, index })),
      ]))
  },
})
const Btn = defineComponent({
  inheritAttrs: false,
  emits: ['click'],
  setup: (_, { slots, emit, attrs }) => () =>
    h('button', { 'aria-label': attrs['aria-label'], 'onClick': (e: Event) => emit('click', e) }, slots.default?.()),
})
const TestBlock = defineComponent({ setup: () => () => h('div', 'calendar') })

let warn: { mock: { calls: unknown[][] }, mockRestore: () => void }
beforeEach(() => {
  warn = vi.spyOn(console, 'warn')
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => (blocks[id] ? 'TestBlock' : null),
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.name ? `${k}:${p.name}` : k) }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({
    get: (id: string) => (id === 'bookings' ? bookingsStore : undefined),
    list: () => [bookingsStore],
  }))
})
const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  warn.mockRestore()
  vi.unstubAllGlobals()
})

function mountLayout(model: LayoutTree) {
  const w = mount(Layout, {
    props: {
      'modelValue': model,
      'inserterActive': true,
      'onUpdate:modelValue': (next: LayoutTree | null) => w.setProps({ modelValue: next }),
    },
    attachTo: document.body,
    global: {
      components: { CroutonLayoutEditorPane: LayoutEditorPane, USplitter, TestBlock },
      stubs: {
        CroutonLayoutRenderer: true, UBadge: true, UIcon: true, UButton: Btn,
        UFormField: true, USwitch: true, UInputNumber: true, USelect: true, UInput: true,
        Transition: false, Teleport: true,
      },
    },
  })
  mounted.push(w)
  return { w, last: () => w.emitted('update:modelValue')!.at(-1)![0] as LayoutTree }
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await flushPromises()
    await nextTick()
  }
}

const calendar = (): LayoutNode => ({ type: 'leaf', blockId: 'bookings-calendar', source: 'bookings', defaultSize: 65 })
/** What a child really gets: its size, or an even share when it has none. */
const shares = (s: LayoutSplit) => s.children.map(c => c.defaultSize ?? 100 / s.children.length)

describe('a second Calendar next to a selected one, at phone width', () => {
  it('stays in the layout after its settings are opened, and the split adds up to 100', async () => {
    const { w, last } = mountLayout({ renderer: 'panes', root: calendar() })
    await settle()

    // Select the Calendar, add a second Calendar (the « Welkom » box add flow).
    await w.find('[data-testid="editor-pane"]').trigger('click')
    useActiveLayoutInserter().add('bookings-calendar')
    await settle()

    // Tap the second Calendar's settings button.
    const second = w.find('[data-testid="editor-pane"][data-path="1"]')
    expect(second.exists()).toBe(true)
    await second.find('button[aria-label="layout.block.configure:Calendar"]').trigger('click')
    await settle()

    const root = last().root as LayoutSplit
    expect(root.type).toBe('split')
    expect(root.children.map(c => (c as { blockId?: string }).blockId)).toEqual(['bookings-calendar', 'bookings-calendar'])
    expect(shares(root).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 5)
    expect(w.findAll('[data-testid="editor-pane"]')).toHaveLength(2)
    expect(w.find('[data-testid="config-panel"]').exists()).toBe(true)
    const invalid = warn.mock.calls.filter((args: unknown[]) => String(args[0]).includes('Invalid layout total size'))
    expect(invalid).toEqual([])
  })
})

// #5418 diagnostic — remove in Part 2 (T2). Every write of the box goes through `apply`,
// which logs one `[layout-write #5418]` console line with *why* (drop, resize, …); the
// outside inserter logs when it turns on and when it adds — each with `visible`, so a
// phone log tells the hidden editor copy from the visible one.
describe('T2 #5418 diagnostic: Layout.vue logs every write with why', () => { // #5418 diagnostic — remove in Part 2
  it('logs inserter-on, inserter-add then apply/drop with 2 leaves, and a splitter resize', async () => { // #5418 diagnostic — remove in Part 2
    const info = vi.spyOn(console, 'info').mockImplementation(() => {}) // #5418 diagnostic — remove in Part 2
    const PREFIX = '[layout-write #5418] ' // #5418 diagnostic — remove in Part 2
    const lines = () => info.mock.calls // #5418 diagnostic — remove in Part 2
      .map((args: unknown[]) => String(args[0]))
      .filter((s: string) => s.startsWith(PREFIX))
      .map((s: string) => JSON.parse(s.slice(PREFIX.length)) as Record<string, unknown>)
    try { // #5418 diagnostic — remove in Part 2
      const { w } = mountLayout({ renderer: 'panes', root: calendar() })
      await settle()

      const on = lines().find(l => l.event === 'inserter-on')
      expect(on).toBeDefined()
      expect(on).toHaveProperty('visible')
      expect(on!.L).toMatch(/^L/)

      await w.find('[data-testid="editor-pane"]').trigger('click')
      useActiveLayoutInserter().add('bookings-calendar')
      await settle()

      const all = lines()
      const addAt = all.findIndex(l => l.event === 'inserter-add')
      expect(addAt).toBeGreaterThanOrEqual(0)
      expect(all[addAt]).toMatchObject({ blockId: 'bookings-calendar' })
      expect(all[addAt]).toHaveProperty('visible')
      const drop = all.slice(addAt).find(l => l.event === 'apply' && l.why === 'drop')
      expect(drop).toMatchObject({ leaves: 2 })

      // The splitter's size write-back goes through editor.resize → apply(…, 'resize').
      w.findComponent(USplitter).vm.$emit('layout', [40, 60])
      await settle()
      const resize = lines().filter(l => l.event === 'apply' && l.why === 'resize').at(-1)
      expect(resize).toMatchObject({ leaves: 2, sizes: [40, 60] })
    }
    finally {
      info.mockRestore() // #5418 diagnostic — remove in Part 2
    }
  })
})
