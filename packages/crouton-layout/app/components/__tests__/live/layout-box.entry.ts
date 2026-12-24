/**
 * Live entry (#5628): the real page-editor box `Layout.vue` → real `LayoutEditorPane` →
 * Nuxt UI `USplitter`, with the real width slider (`LayoutWidthSlider`, `USlider`).
 *
 * `window.__t.mount({ tree, canvasHeight })` mounts it (no inner block list, publishing
 * itself as the active inserter); every `update:modelValue` is recorded in `emitted` and
 * fed back as the new `modelValue`, as a host's v-model does. `add(blockId)` adds a block
 * the way the outside Blocks panel does (`useActiveLayoutInserter().add`).
 */
import { createApp, defineComponent, h, shallowRef, type Component } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import USplitter from '@nuxt/ui/components/Splitter.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import USlider from '@nuxt/ui/components/Slider.vue'
import UInputNumber from '@nuxt/ui/components/InputNumber.vue'
import UBadge from '@nuxt/ui/components/Badge.vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { useActiveLayoutInserter } from '../../../composables/useActiveLayoutInserter'

const g = globalThis as Record<string, unknown>
// Fill on both axes, so a vertical split is a splitter too. « Calendar » needs 520 px and
// « Bookings chart » 280 px, as in the ticket's T5.
const fill = { width: 'fill', height: 'fill' } as const
const blocks: Record<string, { id: string, name: string, description: string, icon: string, component: string, sizing: typeof fill, minWidth?: number }> = {
  a: { id: 'a', name: 'A', description: '', icon: '', component: 'TestBlock', sizing: fill },
  b: { id: 'b', name: 'B', description: '', icon: '', component: 'TestBlock', sizing: fill },
  cal: { id: 'cal', name: 'Calendar', description: '', icon: '', component: 'TestBlock', sizing: fill, minWidth: 520 },
  chart: { id: 'chart', name: 'Bookings chart', description: '', icon: '', component: 'TestBlock', sizing: fill, minWidth: 280 }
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
g.useFetch = () => ({ data: shallowRef([]), refresh: () => {} })
g.useTeamContext = () => ({ getTeamId: () => 'team-1' })

const { default: Layout } = await import('../../Layout.vue')
const { default: LayoutEditorPane } = await import('../../LayoutEditorPane.vue')
const { default: LayoutEditorDropZones } = await import('../../LayoutEditorDropZones.vue')
const { default: LayoutEditorNestedPane } = await import('../../LayoutEditorNestedPane.vue')

const TestBlock = defineComponent({ render: () => h('div', { class: 'test-block h-full w-full' }) })
const Empty = defineComponent({ render: () => null })

const emitted: LayoutTree[] = []
const model = shallowRef<LayoutTree | null>(null)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const inserter = useActiveLayoutInserter()

;(window as unknown as Record<string, unknown>).__t = {
  emitted,
  resizes: [],
  mount(cfg: { tree: LayoutTree, canvasHeight?: string }) {
    model.value = cfg.tree
    const app = createApp(defineComponent({
      setup: () => () => h(Layout as Component, {
        'modelValue': model.value,
        'canvasHeight': cfg.canvasHeight,
        'palette': false,
        'inserterActive': true,
        'onUpdate:modelValue': (t: LayoutTree) => {
          emitted.push(clone(t))
          model.value = t
        }
      })
    }))
    app.use(ui)
    const comps: Record<string, Component> = {
      USplitter, UButton, USlider, UInputNumber, UBadge,
      UIcon: Empty,
      UFormField: Empty,
      USwitch: Empty,
      USelect: Empty,
      UInput: Empty,
      USeparator: Empty,
      TestBlock,
      CroutonLayoutEditorPane: LayoutEditorPane,
      CroutonLayoutEditorDropZones: LayoutEditorDropZones,
      CroutonLayoutEditorNestedPane: LayoutEditorNestedPane,
      CroutonLayoutSettingsSheet: Empty,
      CroutonLayoutSaveAsBlock: Empty,
      CroutonLayoutStoreScope: Empty,
      CroutonLayoutResponsiveRenderer: Empty
    }
    for (const [name, c] of Object.entries(comps)) app.component(name, c)
    app.mount('#app')
  },
  add(blockId: string) {
    return inserter.add(blockId)
  }
}
