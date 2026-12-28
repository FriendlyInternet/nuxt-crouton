<script setup lang="ts">
/**
 * CroutonLayoutWidthSplit (#5689) — one split drawn at a GIVEN width (the editors' frame)
 * when a child is only buttons there. `CroutonLayoutRenderer` decides everything (styles,
 * which child is a button or a pane) and passes one entry per child; this draws it: per
 * child its buttons (a wrapping group when the split is a column) or its pane, never both.
 * Spacing (#5851): the grid's gap is `var(--ui-layout-gap)` (from `gridStyle`); buttons and
 * groups carry no margin or padding of their own, so a button sits one gap from its neighbours.
 */
import type { CSSProperties } from 'vue'
import type { LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import LayoutBlockButton, { type LayoutBlockButtonItem } from './LayoutBlockButton.vue'

export interface LayoutWidthSplitEntry {
  key: string
  child: LayoutNode
  /** The buttons drawn in the child's place (`[]` when it draws itself). */
  buttons: LayoutBlockButtonItem[]
  /** A column's button group style (the buttons are one wrapping row), or null. */
  groupStyle: string | null
  /** The pane's style, or null when the child is only buttons (no pane). */
  paneStyle: CSSProperties | null
}

defineProps<{
  gridStyle: CSSProperties
  entries: LayoutWidthSplitEntry[]
  /** Forwarded to the child renderers (the full-screen editor keeps them editable). */
  interactive: boolean
}>()
const emit = defineEmits<{ layoutChange: [node: LayoutSplit, sizes: number[]] }>()
</script>

<template>
  <div
    class="croutonviewgrid"
    data-crouton-width-split
    :style="gridStyle"
  >
    <template
      v-for="e in entries"
      :key="e.key"
    >
      <div
        v-if="e.groupStyle"
        data-crouton-button-group
        :style="e.groupStyle"
      >
        <LayoutBlockButton :items="e.buttons" />
      </div>
      <LayoutBlockButton
        v-else
        :items="e.buttons"
      />
      <div
        v-if="e.paneStyle"
        data-crouton-pane
        class="croutonpane min-h-0 min-w-0 overflow-hidden"
        :style="e.paneStyle"
      >
        <!-- runtime-cost-ok: one renderer per layout pane (a few per split, not a data list); each pane shows a different child node (#5689) -->
        <CroutonLayoutRenderer
          :node="e.child"
          :interactive="interactive"
          :bounded="true"
          @layout-change="(n: LayoutSplit, s: number[]) => emit('layoutChange', n, s)"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.croutonpane {
  container-type: inline-size;
  container-name: pane;
}
</style>
