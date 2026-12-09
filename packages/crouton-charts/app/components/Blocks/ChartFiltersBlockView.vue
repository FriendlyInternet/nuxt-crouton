<script setup lang="ts">
/**
 * Chart Filters Block — editor node view (#3949)
 *
 * A placeholder card: the bar's filters depend on the charts on the page,
 * which only the rendered page knows.
 *
 * Note: Uses explicit imports because this component is loaded
 * via VueNodeViewRenderer which bypasses Nuxt auto-imports.
 */
import { NodeViewWrapper } from '@tiptap/vue-3'

// The block has no settings, so the node view's `updateAttributes` is not
// declared; keep it (and any other extra prop) off the root element.
defineOptions({ inheritAttrs: false })

defineProps<{
  node: { attrs: Record<string, unknown> }
  selected: boolean
  deleteNode: () => void
  getPos: () => number
}>()

const { t } = useT()
</script>

<template>
  <NodeViewWrapper data-type="chart-filters-block">
    <CroutonBlockFrame
      :node="node"
      :get-pos="getPos"
      :selected="selected"
      icon="i-lucide-filter"
      :label="t('charts.blocks.filters.name')"
      @delete="deleteNode"
    >
      <div class="bg-gray-50/50 dark:bg-gray-800/30 rounded-lg p-4 border border-gray-100 dark:border-gray-700/50">
        <p class="text-sm text-gray-600 dark:text-gray-300">
          {{ t('charts.blocks.filters.editorHint') }}
        </p>
        <div class="mt-3 flex flex-wrap gap-2" aria-hidden="true">
          <div class="h-8 w-32 rounded-md bg-gray-200/70 dark:bg-gray-700/60" />
          <div class="h-8 w-32 rounded-md bg-gray-200/70 dark:bg-gray-700/60" />
          <div class="h-8 w-24 rounded-md bg-gray-200/70 dark:bg-gray-700/60" />
        </div>
      </div>
    </CroutonBlockFrame>
  </NodeViewWrapper>
</template>
