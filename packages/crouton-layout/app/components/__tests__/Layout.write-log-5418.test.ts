/**
 * #5418 diagnostic — remove in Part 2 (T2).
 *
 * The real `Layout.vue` + real `LayoutEditorPane.vue` (harness of
 * Layout.second-calendar.test.ts): every write of the box goes through `apply`, which
 * now logs one `[layout-write #5418]` console line with *why* (drop, resize, …), and
 * the outside inserter logs when it turns on and when it adds — each with `visible`,
 * so a phone log tells the hidden editor copy from the visible one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import type { CroutonLayoutStoreDefinition, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'

vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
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

type Item = { defaultSize?: number, minSize?: number, maxSize?: number, slot?: string }
const USplitter = defineComponent({
  name: 'USplitter',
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

let info: { mock: { calls: unknown[][] }, mockRestore: () => void }
beforeEach(() => {
  info = vi.spyOn(console, 'info').mockImplementation(() => {})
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
  info.mockRestore()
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
  return w
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await flushPromises()
    await nextTick()
  }
}

const lines = () => info.mock.calls
  .map((args: unknown[]) => String(args[0]))
  .filter((s: string) => s.startsWith('[layout-write #5418] '))
  .map((s: string) => JSON.parse(s.slice('[layout-write #5418] '.length)) as Record<string, unknown>)

const calendar = (): LayoutNode => ({ type: 'leaf', blockId: 'bookings-calendar', source: 'bookings', defaultSize: 65 })

describe('T2 #5418 diagnostic: Layout.vue logs every write with why', () => {
  it('logs inserter-on, inserter-add then apply/drop with 2 leaves, and a splitter resize', async () => {
    const w = mountLayout({ renderer: 'panes', root: calendar() })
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
  })
})
