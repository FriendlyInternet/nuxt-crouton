<script setup lang="ts">
/**
 * CroutonLayoutEditorButtonPane (#5735) — a leaf the page editor's shown width draws as a
 * button: the published `CroutonLayoutBlockButton`, `inert`, so a tap lands on the pane and
 * selects it. The pane is as big as its button and keeps what every editor pane has: its
 * `data-path`, the selection ring and the drop zones. No name label and no group dot — the
 * button already shows the name. Drawn by `CroutonLayoutEditorPane`.
 */
import { computed, inject } from 'vue'
import type { LayoutLeaf } from '@fyit/crouton-core/app/types/layout'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'
import LayoutBlockButton from './LayoutBlockButton.vue'

const props = defineProps<{ node: LayoutLeaf, path: number[] }>()

const editor = inject<LayoutEditApi>(LAYOUT_EDIT_KEY)!
const selected = computed(() => editor.selectedPath.value === pathKey(props.path))
const items = computed(() => [{ key: props.path.join('.'), blockId: props.node.blockId, inert: true }])
</script>

<template>
  <div
    data-testid="editor-pane"
    :data-path="path.join('.')"
    :data-block-id="node.blockId"
    data-shown-as="button"
    class="relative p-1.5"
    :class="selected ? 'ring-2 ring-primary ring-inset' : 'ring-1 ring-default/60 ring-inset'"
    @click="editor.select(path)"
  >
    <LayoutBlockButton :items="items" />
    <CroutonLayoutEditorDropZones :path="path" />
  </div>
</template>
