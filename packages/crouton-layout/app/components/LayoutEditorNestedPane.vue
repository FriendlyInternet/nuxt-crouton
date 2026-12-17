<script setup lang="ts">
/**
 * CroutonLayoutEditorNestedPane (#5338) — the editor chrome of a `nested` node
 * (a sub-layout, WS2 #871; a saved block). Its inside is a read-only preview; the
 * node itself acts as one block: click to select it, remove it, drop beside it
 * (top/left/right/bottom — no centre « replace », via the shared
 * `CroutonLayoutEditorDropZones`). No settings button.
 * Rendered by `CroutonLayoutEditorPane` for a nested node; edits go through the
 * `LayoutEditApi` CroutonLayout provides.
 */
import { computed, inject } from 'vue'
import type { LayoutNested } from '@fyit/crouton-core/app/types/layout'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'

const props = defineProps<{ node: LayoutNested, path: number[] }>()

const editor = inject<LayoutEditApi>(LAYOUT_EDIT_KEY)!
const { t } = useT()

const selected = computed(() => editor.selectedPath.value === pathKey(props.path))
const name = computed(() => props.node.label || t('layout.block.savedBlock'))
const ringClass = computed(() => (selected.value ? 'ring-2 ring-primary ring-inset' : 'ring-1 ring-default/60 ring-inset'))
</script>

<template>
  <div
    data-testid="editor-pane-nested"
    :data-path="path.join('.')"
    class="group/pane relative h-full w-full"
    :class="ringClass"
    @click="editor.select(path)"
  >
    <div class="h-full w-full overflow-auto pointer-events-none select-none">
      <CroutonLayoutRenderer :node="node.layout.root" />
    </div>

    <!-- Pane toolbar: its name + remove (no settings) -->
    <div
      class="absolute top-1 right-1 z-20 flex items-center gap-1 opacity-0 group-hover/pane:opacity-100 pointer-coarse:opacity-100 transition-opacity"
      :class="{ 'opacity-100': selected }"
    >
      <span
        data-testid="nested-label"
        class="px-1.5 py-0.5 rounded bg-elevated/90 text-[10px] font-medium text-muted"
      >
        {{ name }}
      </span>
      <UButton
        size="xs"
        color="error"
        variant="solid"
        icon="i-lucide-trash-2"
        data-testid="nested-remove"
        :aria-label="t('layout.block.remove', { name })"
        @click.stop="editor.remove(path)"
      />
    </div>

    <!-- Edge drop zones (only while dragging; no centre « replace ») -->
    <CroutonLayoutEditorDropZones
      :path="path"
      :center="false"
    />
  </div>
</template>
