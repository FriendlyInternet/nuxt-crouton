/**
 * #5338 (T6) — in the editor, a nested node (a saved block) acts as one block:
 * a click selects it (ring), its toolbar shows its label and a remove button (no
 * settings button), and while dragging it offers top/left/right/bottom drop zones
 * but no centre « replace ».
 *
 * Mounts the real `LayoutEditorPane.vue` (which hands a nested node to the real
 * `LayoutEditorNestedPane.vue`, and its real shared `LayoutEditorDropZones.vue`)
 * with a recording edit API; the nested preview
 * renderer and Nuxt UI are stubbed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { LayoutNested } from '@fyit/crouton-core/app/types/layout'
import LayoutEditorPane from '../LayoutEditorPane.vue'
import LayoutEditorNestedPane from '../LayoutEditorNestedPane.vue'
import LayoutEditorDropZones from '../LayoutEditorDropZones.vue'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../../composables/useCroutonLayoutEdit'

beforeEach(() => {
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref({}),
    resolveComponentName: () => null,
    sanitizeConfig: () => ({}),
    getBlock: () => undefined,
  }))
  vi.stubGlobal('useT', () => ({ t: (k: string, p?: Record<string, unknown>) => (p?.name ? `${k}:${p.name}` : k) }))
})
afterEach(() => vi.unstubAllGlobals())

const Btn = defineComponent({
  inheritAttrs: false,
  emits: ['click'],
  setup: (_, { attrs, emit }) => () => h('button', {
    'aria-label': attrs['aria-label'],
    'data-testid': attrs['data-testid'],
    'data-icon': attrs.icon,
    'onClick': (e: Event) => emit('click', e),
  }),
})

function mountNested(node: LayoutNested, path = [1]) {
  const selectedPath = ref<string | null>(null)
  const api: LayoutEditApi = {
    dragging: ref(false),
    selectedPath,
    drop: vi.fn(),
    remove: vi.fn(),
    resize: vi.fn(),
    select: vi.fn((p: number[]) => { selectedPath.value = pathKey(p) }),
  }
  const w = mount(LayoutEditorPane, {
    props: { node, path },
    global: {
      provide: { [LAYOUT_EDIT_KEY as symbol]: api },
      components: { CroutonLayoutEditorNestedPane: LayoutEditorNestedPane, CroutonLayoutEditorDropZones: LayoutEditorDropZones },
      stubs: { CroutonLayoutRenderer: true, UButton: Btn },
    },
  })
  return { w, api }
}

const saved: LayoutNested = { type: 'nested', ref: 'saved-block-1', label: 'Planning', layout: { renderer: 'panes', root: { type: 'leaf', blockId: 'x' } } }

describe('T6 — a nested node acts as a block in the editor', () => {
  // covers: T6
  it('a click selects it and draws the selection ring', async () => {
    const { w, api } = mountNested(saved)
    const pane = w.find('[data-testid="editor-pane-nested"]')
    expect(pane.classes()).not.toContain('ring-primary')
    await pane.trigger('click')
    expect(api.select).toHaveBeenCalledWith([1])
    await nextTick()
    expect(pane.classes()).toContain('ring-primary')
  })

  // covers: T6
  it('its toolbar shows the label and a remove button, and no settings button', async () => {
    const { w, api } = mountNested(saved)
    expect(w.find('[data-testid="nested-label"]').text()).toBe('Planning')
    const remove = w.find('[data-testid="nested-remove"]')
    expect(remove.attributes('aria-label')).toBe('layout.block.remove:Planning')
    await remove.trigger('click')
    expect(api.remove).toHaveBeenCalledWith([1])
    expect(api.select).not.toHaveBeenCalled()
    expect(w.findAll('button[data-icon="i-lucide-settings-2"]')).toHaveLength(0)
    expect(w.findAll('button')).toHaveLength(1)
  })

  // covers: T6
  it('falls back to « Saved block » when it has no label', () => {
    const { w } = mountNested({ ...saved, label: undefined })
    expect(w.find('[data-testid="nested-label"]').text()).toBe('layout.block.savedBlock')
  })

  // covers: T6
  it('while dragging it offers the four edge drop zones and no centre zone', async () => {
    const { w, api } = mountNested(saved)
    const zones = w.find('.layout-dropzones')
    expect(zones.attributes('style')).toContain('display: none')
    api.dragging.value = true
    await nextTick()
    expect(zones.attributes('style') ?? '').not.toContain('display: none')
    const edges = w.findAll('[data-testid="drop-zone"]').map(z => z.attributes('data-drop-edge'))
    expect(edges).toEqual(['top', 'left', 'right', 'bottom'])
    await w.find('[data-drop-edge="left"]').trigger('drop', { dataTransfer: { getData: () => 'bookings-list', types: ['application/x-crouton-block'] } })
    expect(api.drop).toHaveBeenCalledWith([1], 'bookings-list', 'left')
  })
})
