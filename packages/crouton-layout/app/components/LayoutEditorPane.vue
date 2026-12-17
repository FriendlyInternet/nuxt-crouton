<script setup lang="ts">
/**
 * CroutonLayoutEditorPane — the recursive *editable* counterpart to
 * CroutonLayoutRenderer (Sprint 3, #706). Same Splitter structure, plus edit
 * chrome: drop zones (drag a palette block onto an edge to split, or center to
 * swap), a per-pane toolbar (configure / remove), and selection highlight. It
 * never resolves an arbitrary component — leaves go through the same allowlisted
 * registry as the read-only renderer.
 *
 * Edits are delegated to the `LayoutEditApi` provided by CroutonLayout (keyed by
 * this pane's `path`), so the tree stays the single source of truth.
 */
import { computed, inject, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import type { DropEdge } from '../utils/layout-edit'
import { minWidthResolver, panelMinSizePct } from '../utils/layout-viability'
import { editorSplitterItems, splitterHandleClass } from '../utils/layout-splitter-items'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'
import { LAYOUT_GROUPS_KEY, groupColor } from '../utils/layout-groups'

const props = defineProps<{ node: LayoutNode, path: number[] }>()

const editor = inject<LayoutEditApi>(LAYOUT_EDIT_KEY)!
const { blocks, resolveComponentName, sanitizeConfig, getBlock } = useCroutonLayoutBlocks()
const { t } = useT()

const componentName = computed<string | null>(() =>
  props.node.type === 'leaf' ? resolveComponentName(props.node.blockId) : null,
)
const safeConfig = computed<Record<string, unknown>>(() =>
  props.node.type === 'leaf' ? sanitizeConfig(props.node.blockId, props.node.config) : {},
)
const def = computed(() => (props.node.type === 'leaf' ? getBlock(props.node.blockId) : undefined))
const selected = computed(() => editor.selectedPath.value === pathKey(props.path))
// Hidden toolbar must not take taps (#5431): opacity-0 alone stays tappable on touch.
const TOOLBAR_SHOWN = 'opacity-100 pointer-events-auto'
const TOOLBAR_HIDDEN = 'opacity-0 pointer-events-none group-hover/pane:opacity-100 group-hover/pane:pointer-events-auto'
const toolbarClass = computed(() => (selected.value ? TOOLBAR_SHOWN : TOOLBAR_HIDDEN))

// Group dot (#5264): editor only — the published renderer never provides the key.
const groups = inject(LAYOUT_GROUPS_KEY, null)
const groupIndex = computed<number | null>(() => {
  if (props.node.type !== 'leaf' || !groups?.value.size) return null
  const source = props.node.source ?? def.value?.source
  if (!source) return null
  return groups.value.get(source) ?? null
})

// Min-width enforcement, same as the read-only renderer.
// USplitter's root element IS reka's SplitterGroup, so `$el` is what we measured before.
const groupRef = ref<{ $el: HTMLElement } | null>(null)
const { width: groupWidth } = useElementSize(computed(() => groupRef.value?.$el ?? null))
const minWidthFor = computed(() => minWidthResolver(blocks.value))
function panelMin(child: LayoutNode): number {
  if (props.node.type !== 'split') return 0
  return panelMinSizePct(props.node.direction, child, groupWidth.value, minWidthFor.value)
}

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

// Edge drop zones laid out on a 3×3 grid (top/bottom span the row; left/center/
// right fill the middle). Each is a labelled, highlight-on-hover target.
const zones: { edge: DropEdge, area: string, label: string }[] = [
  { edge: 'top', area: 'top', label: '↑' },
  { edge: 'left', area: 'left', label: '←' },
  { edge: 'center', area: 'mid', label: 'replace' },
  { edge: 'right', area: 'right', label: '→' },
  { edge: 'bottom', area: 'bottom', label: '↓' },
]
</script>

<template>
  <!-- Leaf: block preview + edit chrome -->
  <div
    v-if="node.type === 'leaf'"
    data-testid="editor-pane"
    :data-path="path.join('.')"
    :data-block-id="node.blockId"
    class="group/pane relative h-full w-full"
    :class="selected ? 'ring-2 ring-primary ring-inset' : 'ring-1 ring-default/60 ring-inset'"
    @click="editor.select(path)"
  >
    <!-- Preview (non-interactive so drops/toolbar win) -->
    <div class="h-full w-full overflow-auto pointer-events-none select-none">
      <component
        :is="componentName"
        v-if="componentName"
        v-bind="safeConfig"
        class="h-full w-full"
      />
      <div
        v-else
        class="h-full w-full flex items-center justify-center p-4 text-sm text-error text-center"
      >
        {{ t('layout.block.unknownBlock') }}&nbsp;<code>{{ node.blockId }}</code>
      </div>
    </div>

    <!-- Group dot (#5264): always visible, unlike the hover toolbar -->
    <span
      v-if="groupIndex !== null"
      data-testid="group-dot"
      :data-group="groupIndex"
      role="img"
      :aria-label="t('layout.block.groupName', { n: groupIndex + 1 })"
      class="absolute top-2 left-2 z-20 size-2.5 rounded-full ring-2 ring-default"
      :class="groupColor(groupIndex)"
    />

    <!-- Pane toolbar — opacity-0 alone stays tappable on touch (#5431): hidden ⇒ pointer-events-none -->
    <div
      data-testid="pane-toolbar"
      class="absolute top-1 right-1 z-20 flex items-center gap-1 transition-opacity"
      :class="toolbarClass"
    >
      <span class="px-1.5 py-0.5 rounded bg-elevated/90 text-[10px] font-medium text-muted">
        {{ def?.name || node.blockId }}
      </span>
      <UButton
        size="xs"
        color="neutral"
        variant="solid"
        icon="i-lucide-settings-2"
        :aria-label="t('layout.block.configure', { name: def?.name || node.blockId })"
        @click.stop="editor.select(path)"
      />
      <UButton
        size="xs"
        color="error"
        variant="solid"
        icon="i-lucide-trash-2"
        :aria-label="t('layout.block.remove', { name: def?.name || node.blockId })"
        @click.stop="editor.remove(path)"
      />
    </div>

    <!-- Drop zones (only while dragging from the palette) -->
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
  </div>

  <!-- Nested sub-layout (an app that is itself a layout, WS2 #871). Shown as a
       read-only preview for now; editing INTO a nested app (drop-in, zoom) is the
       authoring UX in WS1/WS4 (UI sign-off, #307). -->
  <div
    v-else-if="node.type === 'nested'"
    data-testid="editor-pane-nested"
    :data-path="path.join('.')"
    class="relative h-full w-full ring-1 ring-default/60 ring-inset"
  >
    <div
      v-if="node.label"
      class="absolute top-1 left-1 z-20 px-1.5 py-0.5 rounded bg-elevated/90 text-[10px] font-medium text-muted pointer-events-none"
    >
      {{ node.label }}
    </div>
    <div class="h-full w-full overflow-auto pointer-events-none select-none">
      <CroutonLayoutRenderer :node="node.layout.root" />
    </div>
  </div>

  <!-- Split: USplitter group, recursing -->
  <USplitter
    v-else-if="node.type === 'split'"
    ref="groupRef"
    :orientation="node.direction"
    :items="editorSplitterItems(node, panelMin)"
    class="h-full w-full"
    :ui="{ handle: `bg-border hover:bg-primary transition-colors ${splitterHandleClass(node.direction, '1')}` }"
    @layout="(sizes: number[]) => editor.resize(path, sizes)"
  >
    <template #pane="{ index }">
      <CroutonLayoutEditorPane
        :node="node.children[index]!"
        :path="[...path, index]"
      />
    </template>
  </USplitter>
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
