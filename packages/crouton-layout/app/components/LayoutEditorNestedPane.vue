<script setup lang="ts">
/**
 * CroutonLayoutEditorNestedPane (#5338) — the editor chrome of a `nested` node
 * (a sub-layout, WS2 #871; a saved block). Its inside is a read-only preview; the
 * node itself acts as one block: click to select it, remove it, drop beside it
 * (top/left/right/bottom — no centre « replace »). No settings button.
 * Rendered by `CroutonLayoutEditorPane` for a nested node; edits go through the
 * `LayoutEditApi` CroutonLayout provides.
 */
import { computed, inject } from 'vue'
import type { LayoutNested } from '@fyit/crouton-core/app/types/layout'
import type { DropEdge } from '../utils/layout-edit'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'

const props = defineProps<{ node: LayoutNested, path: number[] }>()

const editor = inject<LayoutEditApi>(LAYOUT_EDIT_KEY)!
const { t } = useT()

const selected = computed(() => editor.selectedPath.value === pathKey(props.path))
const name = computed(() => props.node.label || t('layout.block.savedBlock'))
const ringClass = computed(() => (selected.value ? 'ring-2 ring-primary ring-inset' : 'ring-1 ring-default/60 ring-inset'))

const DROP_MIME = 'application/x-crouton-block'
function allowDrop(e: DragEvent) {
  if (e.dataTransfer?.types.includes(DROP_MIME)) e.preventDefault()
}
function onDrop(e: DragEvent, edge: DropEdge) {
  e.preventDefault()
  e.stopPropagation()
  const blockId = e.dataTransfer?.getData(DROP_MIME)
  if (blockId) editor.drop(props.path, blockId, edge)
}

// The four edges of the same 3×3 grid the leaf pane uses; the centre cell stays empty.
const edgeZones: { edge: DropEdge, area: string, label: string }[] = [
  { edge: 'top', area: 'top', label: '↑' },
  { edge: 'left', area: 'left', label: '←' },
  { edge: 'right', area: 'right', label: '→' },
  { edge: 'bottom', area: 'bottom', label: '↓' },
]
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

    <!-- Edge drop zones (only while dragging) -->
    <div
      v-show="editor.dragging.value"
      class="layout-dropzones absolute inset-0 z-10 grid gap-0.5 p-0.5"
    >
      <div
        v-for="z in edgeZones"
        :key="z.edge"
        data-testid="drop-zone"
        :data-drop-edge="z.edge"
        :data-pane-path="path.join('.')"
        class="flex items-center justify-center rounded border border-dashed border-primary/40 bg-primary/5 text-[10px] uppercase tracking-wide text-primary/70 hover:bg-primary/25 hover:border-primary transition-colors"
        :style="{ gridArea: z.area }"
        @dragover="allowDrop"
        @drop="onDrop($event, z.edge)"
      >
        {{ z.label }}
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Same 3×3 grid as the leaf pane's drop zones; the middle cell is left empty. */
.layout-dropzones {
  grid-template-columns: 1fr 1fr 1fr;
  grid-template-rows: 1fr 1fr 1fr;
  grid-template-areas:
    'top top top'
    'left mid right'
    'bottom bottom bottom';
}
</style>
