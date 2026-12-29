<script setup lang="ts">
/**
 * CroutonLayoutEditorPaneItems (#5912) — one `CroutonLayoutEditorPane` per item, each at its own
 * full path, with no wrapper of its own: the parent lays them out. `CroutonLayoutEditorPane` uses
 * it in a row's splitter panel, where a buttons-only sub-split draws its leaves
 * (`editorButtonItems`) side by side, as the page does; any other child is one item.
 */
import type { EditorButtonItem } from '../utils/layout-splitter-items'

defineProps<{ items: EditorButtonItem[] }>()
</script>

<template>
  <CroutonLayoutEditorPane
    v-for="item in items"
    :key="item.path.join('.')"
    :node="item.node"
    :path="item.path"
  />
</template>
