/**
 * Live entry (#5627): the real `LayoutBreakpointAuthor` (full-screen editor) with the real
 * `LayoutResponsiveRenderer` → `LayoutRenderer` → Nuxt UI `USplitter` frame.
 *
 * `window.__t.mount({ tree, initialWidth })` mounts it; `setModel(tree)` sets a new
 * `modelValue` from outside; every `update:modelValue` is recorded in `emitted` (and fed
 * back as the new `modelValue`, as a host's v-model does).
 */
import { createApp, defineComponent, h, shallowRef, type Component } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import USplitter from '@nuxt/ui/components/Splitter.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import USlider from '@nuxt/ui/components/Slider.vue'
import UTabs from '@nuxt/ui/components/Tabs.vue'
import UInputNumber from '@nuxt/ui/components/InputNumber.vue'
import UBadge from '@nuxt/ui/components/Badge.vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { Empty, clone, installStubs, plainBlock, testBlock } from './stubs'

// Plain leaves with no `minWidth`.
installStubs({ a: plainBlock('a', 'A'), b: plainBlock('b', 'B'), c: plainBlock('c', 'C') })

const { default: LayoutBreakpointAuthor } = await import('../../LayoutBreakpointAuthor.vue')
const { default: LayoutResponsiveRenderer } = await import('../../LayoutResponsiveRenderer.vue')
const { default: LayoutRenderer } = await import('../../LayoutRenderer.vue')
const { default: LayoutCollapseHandle } = await import('../../LayoutCollapseHandle.vue')

const TestBlock = testBlock()

const emitted: LayoutTree[] = []
const model = shallowRef<LayoutTree | null>(null)

;(window as unknown as Record<string, unknown>).__t = {
  emitted,
  resizes: [],
  mount(cfg: { tree: LayoutTree, initialWidth?: number }) {
    model.value = cfg.tree
    const app = createApp(defineComponent({
      setup: () => () => model.value && h(LayoutBreakpointAuthor as Component, {
        'modelValue': model.value,
        'initialWidth': cfg.initialWidth,
        'onUpdate:modelValue': (t: LayoutTree) => {
          emitted.push(clone(t))
          model.value = t
        }
      })
    }))
    app.use(ui)
    const comps: Record<string, Component> = {
      USplitter, UButton, USlider, UTabs, UInputNumber, UBadge,
      UIcon: Empty,
      CroutonPanel: Empty,
      TestBlock,
      CroutonLayoutResponsiveRenderer: LayoutResponsiveRenderer,
      CroutonLayoutRenderer: LayoutRenderer,
      CroutonLayoutCollapseHandle: LayoutCollapseHandle
    }
    for (const [name, c] of Object.entries(comps)) app.component(name, c)
    app.mount('#app')
  },
  setModel(tree: LayoutTree) {
    model.value = tree
  }
}
