/**
 * #5851 T7 — only the outermost layout has the layout padding (`p-(--ui-layout-gap)`):
 *  - the side panel (`CroutonLayoutBlockPanel`) provides « already padded » — its renderer's
 *    root has no padding, both alone (crouton-pages' button row mounts it outside any layout)
 *    and inside a `CroutonLayoutResponsiveRenderer`;
 *  - a bare `CroutonLayoutRenderer` pads its own root once, and a nested split inside it does not;
 *  - the drawer inside the box has the padding.
 *
 * happy-dom mounts of the real `LayoutBlockPanel`, `LayoutRenderer` and `LayoutResponsiveRenderer`;
 * `CroutonPanel` is a stub that draws its body while open (it lives in crouton-core).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { createLayoutStoreRegistry } from '@fyit/crouton-core/app/utils/layout-store-registry'
import LayoutBlockPanel from '../LayoutBlockPanel.vue'
import LayoutRenderer from '../LayoutRenderer.vue'
import LayoutResponsiveRenderer from '../LayoutResponsiveRenderer.vue'

const PAD = 'p-(--ui-layout-gap)'

const blocks: CroutonLayoutBlockRegistry = {
  map: { id: 'map', name: 'Map', description: '', icon: '', component: 'TestMap', openable: true },
  plain: { id: 'plain', name: 'Plain', description: '', icon: '', component: 'TestPlain' },
  opener: { id: 'opener', name: 'Opener', description: '', icon: '', component: 'TestOpener' },
}
const TestMap = defineComponent({ setup: () => () => h('div', { class: 'map-marker' }, 'map') })
const TestPlain = defineComponent({ setup: () => () => h('div', { class: 'plain-block' }, 'plain') })
// A block that opens a side panel, as crouton-pages' button row does.
const TestOpener = defineComponent({
  setup: () => () => h('div', { class: 'opener' }, [h(LayoutBlockPanel, { blockId: 'map', title: 'Carte', open: true })]),
})

interface Entry { id: string, isOpen: boolean, containerType: string, title?: string }
function fakeStack() {
  const croutonStates = ref<Entry[]>([])
  let n = 0
  return {
    croutonStates,
    openBlockPanel: (title: string) => {
      const id = `e${++n}`
      croutonStates.value.push({ id, isOpen: true, containerType: 'block', title })
      return id
    },
    close: (id?: string) => {
      const s = id ? croutonStates.value.find(x => x.id === id) : croutonStates.value.at(-1)
      if (s) s.isOpen = false
    },
    removeState: (id: string) => {
      const i = croutonStates.value.findIndex(x => x.id === id)
      if (i !== -1) croutonStates.value.splice(i, 1)
    },
  }
}

beforeEach(() => {
  const stack = fakeStack()
  vi.stubGlobal('useCrouton', () => stack)
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  const registry = createLayoutStoreRegistry()
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: registry.get, list: registry.list }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const global = {
  components: {
    TestMap,
    TestPlain,
    TestOpener,
    CroutonLayoutRenderer: LayoutRenderer,
    CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
    UIcon: defineComponent({ render: () => null }),
    UButton: defineComponent({ emits: ['click'], setup(_, { emit }) { return () => h('button', { class: 'u-button', onClick: () => emit('click') }) } }),
    USplitter: defineComponent({ render: () => h('div', { class: 'splitter-stub' }) }),
    CroutonPanel: defineComponent({
      name: 'CroutonPanel',
      props: { open: Boolean, expanded: Boolean, title: String, side: String, level: Number },
      emits: ['update:open', 'update:expanded', 'after:leave'],
      setup(props, { slots }) {
        return () => h('div', { class: 'crouton-panel-stub' }, props.open ? [slots.body?.()] : [])
      },
    }),
  },
}

async function settle() {
  for (let i = 0; i < 4; i++) await nextTick()
}

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const padded = (el: Element | null | undefined) => !!el && el.classList.contains(PAD)

describe('T7 — only the outermost layout is padded (#5851)', () => {
  it('the side panel alone (outside any layout): its renderer has no layout padding', async () => {
    const w = mount(LayoutBlockPanel, { props: { blockId: 'map', title: 'Carte', open: true }, global, attachTo: document.body })
    await settle()
    const marker = w.find('.map-marker')
    expect(marker.exists(), 'the block is drawn').toBe(true)
    const root = marker.element.closest('.croutonpane')
    expect(root, 'the renderer root').not.toBeNull()
    expect(padded(root)).toBe(false)
    expect(w.findAll(`[class~="${PAD}"]`)).toHaveLength(0)
    w.unmount()
  })

  it('the side panel inside a responsive renderer: its renderer has no layout padding either', async () => {
    const tree: LayoutTree = { renderer: 'panes', root: leaf('opener') }
    const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 600, interactive: false }, global, attachTo: document.body })
    await settle()
    const marker = w.find('.map-marker')
    expect(marker.exists(), 'the panel block is drawn').toBe(true)
    expect(padded(marker.element.closest('.croutonpane'))).toBe(false)
    // The box itself is padded once (its measured wrapper), nothing inside it again.
    expect(w.findAll(`[class~="${PAD}"]`)).toHaveLength(1)
    w.unmount()
  })

  it('a bare renderer pads its own root once; a nested split inside it does not', async () => {
    const w = mount(LayoutRenderer, { props: { node: row(leaf('plain'), row(leaf('plain'), leaf('plain'))), interactive: false }, global })
    await settle()
    const grids = w.findAll('.croutonviewgrid')
    expect(grids).toHaveLength(2)
    expect(padded(grids[0]!.element)).toBe(true)
    expect(padded(grids[1]!.element)).toBe(false)
    expect(w.findAll(`[class~="${PAD}"]`)).toHaveLength(1)
    w.unmount()
  })

  it('a bare leaf pads itself once', async () => {
    const w = mount(LayoutRenderer, { props: { node: leaf('plain'), interactive: false }, global })
    await settle()
    expect(padded(w.find('.plain-block').element.closest('.croutonpane'))).toBe(true)
    expect(w.findAll(`[class~="${PAD}"]`)).toHaveLength(1)
    w.unmount()
  })

  it('the drawer inside the box has the padding', async () => {
    const tree: LayoutTree = {
      renderer: 'panes',
      root: row(leaf('plain', { id: 'p1' }), leaf('map', { id: 'p2' })),
      breakpoints: [{ minWidth: 0, collapsed: ['p2'] }],
    }
    const w = mount(LayoutResponsiveRenderer, { props: { tree, width: 800, interactive: false }, global, attachTo: document.body })
    await settle()
    const tab = w.findAll('button').find(b => (b.attributes('title') ?? '').startsWith('layout.editor.expandBlock'))
    expect(tab, 'the fold tab').toBeTruthy()
    await tab!.trigger('click')
    await settle()
    const dialog = w.find('[role="dialog"]')
    expect(dialog.exists(), 'the drawer is open').toBe(true)
    const content = dialog.find('.map-marker').element.parentElement
    expect(padded(content)).toBe(true)
    w.unmount()
  })
})
