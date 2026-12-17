<script setup lang="ts">
/**
 * CroutonLayoutEditorDropZones (#5338) — the palette drop zones shared by the
 * editor panes: a 3×3 grid (top/bottom span the row; left/centre/right fill the
 * middle), shown only while dragging. A leaf pane shows all five; a nested node
 * passes `:center="false"` (no centre « replace »), leaving the middle cell empty.
 * Drops go through the `LayoutEditApi` CroutonLayout provides, keyed by `path`.
 */
import { computed, inject } from 'vue'
import type { DropEdge } from '../utils/layout-edit'
import { LAYOUT_EDIT_KEY, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'

const props = withDefaults(defineProps<{ path: number[], center?: boolean }>(), { center: true })

const editor = inject<LayoutEditApi>(LAYOUT_EDIT_KEY)!
const { t } = useT()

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

const ALL_ZONES: { edge: DropEdge, area: string, label: string }[] = [
  { edge: 'top', area: 'top', label: '↑' },
  { edge: 'left', area: 'left', label: '←' },
  { edge: 'center', area: 'mid', label: 'replace' },
  { edge: 'right', area: 'right', label: '→' },
  { edge: 'bottom', area: 'bottom', label: '↓' }
]
const zones = computed(() => (props.center ? ALL_ZONES : ALL_ZONES.filter(z => z.edge !== 'center')))
</script>

<template>
  <div
    v-show="editor.dragging.value"
    class="layout-dropzones absolute inset-0 z-10 grid gap-0.5 p-0.5"
  >
    <div
      v-for="z in zones"
      :key="z.edge"
      data-testid="drop-zone"
      :data-drop-edge="z.edge"
      :data-pane-path="path.join('.')"
      class="flex items-center justify-center rounded border border-dashed border-primary/40 bg-primary/5 text-[10px] uppercase tracking-wide text-primary/70 hover:bg-primary/25 hover:border-primary transition-colors"
      :style="{ gridArea: z.area }"
      @dragover="allowDrop"
      @drop="onDrop($event, z.edge)"
    >
      {{ z.edge === 'center' ? t('layout.block.replace') : z.label }}
    </div>
  </div>
</template>

<style scoped>
/* 3×3 drop-zone grid: top & bottom span the full row; left/replace/right fill
   the middle. Keeps edges large enough to hit without a cursor-position calc. */
.layout-dropzones {
  grid-template-columns: 1fr 1fr 1fr;
  grid-template-rows: 1fr 1fr 1fr;
  grid-template-areas:
    'top top top'
    'left mid right'
    'bottom bottom bottom';
}
</style>
