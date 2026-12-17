/**
 * #5091 — the inner block list can be handed to an outside Blocks panel.
 *
 * L3: `palette=false` renders no `[data-testid=palette-item]`; the default renders them
 *     (so the layout admin page and the booking-demo POC are unchanged).
 * L4: with the real `LayoutEditorPane`, `useActiveLayoutInserter().setDragging(true)` on the
 *     active layout shows the pane drop zones (a drag started outside the layout), and
 *     `setDragging(false)` hides them again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import Layout from '../Layout.vue'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue' // the pane's drop zones (#5338)
import { useActiveLayoutInserter } from '../../composables/useActiveLayoutInserter'

const blocks: CroutonLayoutBlockRegistry = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock' },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock' },
}

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(blocks),
    blocksList: ref(Object.values(blocks)),
    getBlock: (id: string) => blocks[id],
    checkViability: () => ({ viable: true, violations: [] }),
    resolveComponentName: (id: string) => blocks[id]?.component ?? null,
    sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {},
  }))
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  // Layout.vue reads the store registry for groups (#5264); none registered here.
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: () => undefined, list: () => [] }))
  // …and the team's saved blocks (#5426); none here.
  vi.stubGlobal('useFetch', () => ({ data: ref([]), refresh: vi.fn() }))
  vi.stubGlobal('useTeamContext', () => ({ getTeamId: () => 'team-1' }))
})

const mounted: VueWrapper[] = []
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.unstubAllGlobals()
})

const uiStubs = {
  UBadge: true, UButton: true, UIcon: true, UFormField: true,
  USwitch: true, UInputNumber: true, USelect: true, UInput: true,
}
const leaf = (blockId: string): LayoutNode => ({ type: 'leaf', blockId })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })
const TestBlock = defineComponent({ setup: () => () => h('div', { class: 'test-block' }, 'block') })

function mountLayout(props: Record<string, unknown>, realPane = false) {
  const wrapper = mount(Layout, {
    props,
    global: realPane
      ? { components: { CroutonLayoutEditorPane: LayoutEditorPane, CroutonLayoutEditorDropZones: LayoutEditorDropZones, TestBlock }, stubs: uiStubs }
      : { stubs: { CroutonLayoutEditorPane: true, ...uiStubs } },
  })
  mounted.push(wrapper)
  return wrapper
}

describe('L3 — palette prop', () => {
  it('palette=false renders no palette items', () => {
    const w = mountLayout({ modelValue: tree(leaf('a')), palette: false })
    expect(w.findAll('[data-testid="palette-item"]')).toHaveLength(0)
  })

  it('the default renders them', () => {
    const w = mountLayout({ modelValue: tree(leaf('a')) })
    expect(w.findAll('[data-testid="palette-item"]').map(i => i.attributes('data-block-id'))).toEqual(['a', 'b'])
  })
})

describe('L4 — setDragging from outside shows the drop zones', () => {
  it('setDragging(true) shows the zones; setDragging(false) hides them', async () => {
    const w = mountLayout({ modelValue: tree(leaf('a')), palette: false, inserterActive: true }, true)
    const zonesWrap = () => w.find('[data-testid="drop-zone"]').element.parentElement as HTMLElement
    expect(zonesWrap().style.display).toBe('none')

    useActiveLayoutInserter().setDragging(true)
    await nextTick()
    expect(zonesWrap().style.display).not.toBe('none')

    useActiveLayoutInserter().setDragging(false)
    await nextTick()
    expect(zonesWrap().style.display).toBe('none')
  })
})
