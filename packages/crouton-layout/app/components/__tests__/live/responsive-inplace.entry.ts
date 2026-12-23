/**
 * Live entry (#5627): the real `LayoutResponsiveRenderer` with an IN-PLACE `collapseStyle`
 * → `LayoutRenderer` → Nuxt UI `USplitter`, where folded panes stay in their slots as thin
 * handles (`PaneCollapseSync` alone moves them; the follow is off there).
 *
 * `window.__t.mount({ tree, width })` mounts it; `setModel(tree)` hands it a new `tree` from
 * outside; every `layout-change` is recorded in `emitted`.
 */
import { computed, createApp, defineComponent, h, shallowRef, type Component } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import USplitter from '@nuxt/ui/components/Splitter.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'

const g = globalThis as Record<string, unknown>
// Plain leaves with no `minWidth`; Fill on both axes.
const fill = { width: 'fill', height: 'fill' } as const
const blocks: Record<string, { id: string, name: string, description: string, icon: string, component: string, sizing: typeof fill }> = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock', sizing: fill },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock', sizing: fill },
  c: { id: 'c', name: 'C', description: '', icon: '', component: 'TestBlock', sizing: fill }
}
// The auto-imported composables, before any component module is loaded
// (`LayoutCollapseHandle.vue` uses Nuxt's auto-imported `computed`).
g.computed = computed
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

const { default: LayoutResponsiveRenderer } = await import('../../LayoutResponsiveRenderer.vue')
const { default: LayoutRenderer } = await import('../../LayoutRenderer.vue')
const { default: LayoutCollapseHandle } = await import('../../LayoutCollapseHandle.vue')

const TestBlock = defineComponent({ render: () => h('div', { class: 'test-block' }) })
const Empty = defineComponent({ render: () => null })

const emitted: { path: number[], sizes: number[] }[] = []
const tree = shallowRef<LayoutTree | null>(null)

;(window as unknown as Record<string, unknown>).__t = {
  emitted,
  resizes: [],
  mount(cfg: { tree: LayoutTree, width: number }) {
    tree.value = cfg.tree
    const app = createApp(defineComponent({
      setup: () => () => tree.value && h(LayoutResponsiveRenderer as Component, {
        tree: tree.value,
        width: cfg.width,
        onLayoutChange: (path: number[], sizes: number[]) => { emitted.push({ path: [...path], sizes: [...sizes] }) }
      })
    }))
    app.use(ui)
    const comps: Record<string, Component> = {
      USplitter, UButton,
      UIcon: Empty,
      CroutonPanel: Empty,
      TestBlock,
      CroutonLayoutRenderer: LayoutRenderer,
      CroutonLayoutCollapseHandle: LayoutCollapseHandle
    }
    for (const [name, c] of Object.entries(comps)) app.component(name, c)
    app.mount('#app')
  },
  setModel(next: LayoutTree) {
    tree.value = next
  }
}
