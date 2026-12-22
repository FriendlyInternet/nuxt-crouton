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
 * 390 px phone width through `useElementSize` — since #5504 that split is STACKED (two
 * 520 px Calendars don't fit side by side, as on the page), so a wide case (1100 px) keeps
 * the « adds up to 100 » check running through the real splitter (T5).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import type { CroutonLayoutStoreDefinition, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue' // the pane's drop zones (#5338)
import LayoutSettingsSheet from '../LayoutSettingsSheet.vue'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'

// Every editor pane's measured width; each case sets it (390 = a phone).
const size = vi.hoisted(() => ({ width: 390 }))
vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return {
    ...actual,
    useElementSize: () => ({ width: ref(size.width), height: ref(600) }),
    // The settings sheet (#5546) on a phone screen: the bottom drawer.
    useMediaQuery: () => ref(false),
  }
})
/** UDrawer / USlideover stand-in: inline while open — its title, its ✕ (the `close` label) and the body. */
const sheetStub = (kind: string) => defineComponent({
  props: { open: Boolean, title: { type: String, default: '' }, close: { type: [Boolean, Object], default: undefined } },
  emits: ['update:open'],
  setup: (p, { slots, emit }) => () => (p.open
    ? h('div', { 'data-stub': kind }, [
        h('span', { 'data-testid': 'sheet-title' }, p.title),
        h('button', { 'aria-label': (p.close as Record<string, string> | undefined)?.['aria-label'], 'onClick': () => emit('update:open', false) }),
        slots.body?.(),
      ])
    : null),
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
  // Layout.vue reads the team's saved blocks (#5426); none here.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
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
      components: {
        CroutonLayoutEditorPane: LayoutEditorPane, CroutonLayoutEditorDropZones: LayoutEditorDropZones, USplitter, TestBlock,
        CroutonLayoutSettingsSheet: LayoutSettingsSheet, UDrawer: sheetStub('drawer'), USlideover: sheetStub('slideover'),
      },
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

/** Select the Calendar, add a second one (the « Welkom » box add flow), tap the second. */
async function addSecondAndOpenIt() {
  const { w, last } = mountLayout({ renderer: 'panes', root: calendar() })
  await settle()
  await w.find('[data-testid="editor-pane"]').trigger('click')
  useActiveLayoutInserter().add('bookings-calendar')
  await settle()
  // Tap the second Calendar itself — that opens its settings (#5454: no ⚙︎ button).
  const second = w.find('[data-testid="editor-pane"][data-path="1"]')
  expect(second.exists()).toBe(true)
  await second.trigger('click')
  await settle()
  return { w, last }
}

function expectBothCalendarsAndSettings(w: VueWrapper, root: LayoutSplit) {
  expect(root.type).toBe('split')
  expect(root.children.map(c => (c as { blockId?: string }).blockId)).toEqual(['bookings-calendar', 'bookings-calendar'])
  expect(shares(root).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 5)
  expect(w.findAll('[data-testid="editor-pane"]')).toHaveLength(2)
  expect(w.find('[data-testid="config-panel"]').exists()).toBe(true)
  const invalid = warn.mock.calls.filter((args: unknown[]) => String(args[0]).includes('Invalid layout total size'))
  expect(invalid).toEqual([])
}

describe('a second Calendar next to a selected one, at phone width', () => {
  // covers: T5 — since #5504 the two are also stacked (no splitter) at 390 px
  it('stays in the layout after its settings are opened, and the split adds up to 100', async () => {
    size.width = 390
    const { w, last } = await addSecondAndOpenIt()
    expectBothCalendarsAndSettings(w, last().root as LayoutSplit)
    expect(w.find('[data-testid="editor-stack"]').exists()).toBe(true)
    expect(w.findComponent(SplitterGroup).exists()).toBe(false)
  })
})

describe('a second Calendar next to a selected one, on a wide box', () => {

  // covers: T5
  it('at 1100 px: side by side in the real splitter, and the split adds up to 100', async () => {
    size.width = 1100
    const { w, last } = await addSecondAndOpenIt()
    expect(w.findComponent(SplitterGroup).exists()).toBe(true)
    expect(w.find('[data-testid="editor-stack"]').exists()).toBe(false)
    expectBothCalendarsAndSettings(w, last().root as LayoutSplit)
  })
})
