/**
 * Live entry (#5628): the real page-editor box `Layout.vue` → real `LayoutEditorPane` →
 * Nuxt UI `USplitter`, with the real width slider (`LayoutWidthSlider`, `USlider`).
 *
 * `window.__t.mount({ tree, canvasHeight })` mounts it (no inner block list, publishing
 * itself as the active inserter); every `update:modelValue` is recorded in `emitted` and
 * fed back as the new `modelValue`, as a host's v-model does. `add(blockId)` adds a block
 * the way the outside Blocks panel does (`useActiveLayoutInserter().add`).
 *
 * `settings: true` (#5735, opt-in so the other live tests keep their taps): the real
 * settings sheet (`CroutonLayoutSettingsSheet` → Nuxt UI `UDrawer` / `USlideover`) and `UTabs`.
 *
 * `preview: true` (#5851, opt-in): « Aperçu » draws the real `CroutonLayoutResponsiveRenderer`
 * → `CroutonLayoutRenderer` (otherwise it draws nothing), so a test can compare it with the editor.
 */
import { createApp, defineComponent, h, shallowRef, type Component } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import USplitter from '@nuxt/ui/components/Splitter.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import USlider from '@nuxt/ui/components/Slider.vue'
import UInputNumber from '@nuxt/ui/components/InputNumber.vue'
import UBadge from '@nuxt/ui/components/Badge.vue'
import UTabs from '@nuxt/ui/components/Tabs.vue'
import UDrawer from '@nuxt/ui/components/Drawer.vue'
import USlideover from '@nuxt/ui/components/Slideover.vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { useActiveLayoutInserter } from '../../../composables/useActiveLayoutInserter'
import { Empty, clone, fill, installStubs, plainBlock, testBlock } from './stubs'

// « Calendar » needs 520 px and « Bookings chart » 280 px, as in the ticket's T5 —
// they still fill on both axes; only the width floor differs from a plain block.
installStubs({
  a: plainBlock('a', 'A'),
  b: plainBlock('b', 'B'),
  cal: { ...plainBlock('cal', 'Calendar'), sizing: fill, minWidth: 520 },
  chart: { ...plainBlock('chart', 'Bookings chart'), sizing: fill, minWidth: 280 }
}, {
  useFetch: () => ({ data: shallowRef([]), refresh: () => {} }),
  useTeamContext: () => ({ getTeamId: () => 'team-1' })
})

const { default: Layout } = await import('../../Layout.vue')
const { default: LayoutEditorPane } = await import('../../LayoutEditorPane.vue')
const { default: LayoutEditorDropZones } = await import('../../LayoutEditorDropZones.vue')
const { default: LayoutEditorNestedPane } = await import('../../LayoutEditorNestedPane.vue')
const { default: LayoutSettingsSheet } = await import('../../LayoutSettingsSheet.vue')
const { default: LayoutResponsiveRenderer } = await import('../../LayoutResponsiveRenderer.vue')
const { default: LayoutRenderer } = await import('../../LayoutRenderer.vue')

const TestBlock = testBlock('test-block h-full w-full')

const emitted: LayoutTree[] = []
const model = shallowRef<LayoutTree | null>(null)
const inserter = useActiveLayoutInserter()

;(window as unknown as Record<string, unknown>).__t = {
  emitted,
  resizes: [],
  mount(cfg: { tree: LayoutTree, canvasHeight?: string, settings?: boolean, preview?: boolean }) {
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
    if (cfg.settings) Object.assign(comps, { CroutonLayoutSettingsSheet: LayoutSettingsSheet, UTabs, UDrawer, USlideover })
    if (cfg.preview) {
      Object.assign(comps, {
        CroutonLayoutResponsiveRenderer: LayoutResponsiveRenderer,
        CroutonLayoutRenderer: LayoutRenderer,
        CroutonLayoutCollapseHandle: Empty,
        CroutonPanel: Empty
      })
    }
    for (const [name, c] of Object.entries(comps)) app.component(name, c)
    app.mount('#app')
  },
  add(blockId: string) {
    return inserter.add(blockId)
  }
}
