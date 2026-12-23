/**
 * Live entry (#5627): the real `LayoutEditorPane` (page editor pane) with the Nuxt UI
 * `USplitter`, under a stub editor provided at `LAYOUT_EDIT_KEY`.
 *
 * `window.__t.mount({ node })` mounts it at path `[]`; `setNode(node)` hands it a new `node`
 * prop from outside; every `editor.resize(path, sizes)` call is recorded in `resizes`.
 */
import { createApp, defineComponent, h, provide, ref, shallowRef, type Component } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import USplitter from '@nuxt/ui/components/Splitter.vue'
import UBadge from '@nuxt/ui/components/Badge.vue'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../../../composables/useCroutonLayoutEdit'

const g = globalThis as Record<string, unknown>
// Plain leaves with no `minWidth`; Fill on both axes.
const fill = { width: 'fill', height: 'fill' } as const
const blocks: Record<string, { id: string, name: string, description: string, icon: string, component: string, sizing: typeof fill }> = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock', sizing: fill },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock', sizing: fill },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestBlock', sizing: fill }
}
// The auto-imported composables, before any component module is loaded.
g.useT = () => ({ t: (key: string) => key })
g.useCroutonLayoutStoreRegistry = () => ({ get: () => undefined, list: () => [] })
g.useCroutonLayoutBlocks = () => ({
  blocks: shallowRef(blocks),
  blocksList: shallowRef(Object.values(blocks)),
  getBlock: (id: string) => blocks[id],
  checkViability: () => ({ viable: true, violations: [] }),
  resolveComponentName: (id: string) => blocks[id]?.component ?? null,
  sanitizeConfig: (_id: string, c?: Record<string, unknown>) => c ?? {}
})
g.useCrouton = () => ({ croutonStates: shallowRef([]), openBlockPanel: () => null, close: () => {}, removeState: () => {} })

const { default: LayoutEditorPane } = await import('../../LayoutEditorPane.vue')
const { default: LayoutEditorDropZones } = await import('../../LayoutEditorDropZones.vue')
const { default: LayoutEditorNestedPane } = await import('../../LayoutEditorNestedPane.vue')

const TestBlock = defineComponent({ render: () => h('div', { class: 'test-block' }) })
const Empty = defineComponent({ render: () => null })

const resizes: { path: number[], sizes: number[] }[] = []
const node = shallowRef<LayoutNode | null>(null)

;(window as unknown as Record<string, unknown>).__t = {
  emitted: [],
  resizes,
  mount(cfg: { node: LayoutNode }) {
    node.value = cfg.node
    const app = createApp(defineComponent({
      setup() {
        const editor: LayoutEditApi = {
          dragging: ref(false),
          selectedPath: ref(null),
          drop: () => {},
          remove: () => {},
          resize: (path, sizes) => { resizes.push({ path: [...path], sizes: [...sizes] }) },
          select: () => {}
        }
        provide(LAYOUT_EDIT_KEY, editor)
        return () => node.value && h(LayoutEditorPane as Component, { node: node.value, path: [] })
      }
    }))
    app.use(ui)
    const comps: Record<string, Component> = {
      USplitter, UBadge,
      UIcon: Empty,
      TestBlock,
      CroutonLayoutEditorPane: LayoutEditorPane,
      CroutonLayoutEditorDropZones: LayoutEditorDropZones,
      CroutonLayoutEditorNestedPane: LayoutEditorNestedPane
    }
    for (const [name, c] of Object.entries(comps)) app.component(name, c)
    app.mount('#app')
  },
  setNode(next: LayoutNode) {
    node.value = next
  }
}
