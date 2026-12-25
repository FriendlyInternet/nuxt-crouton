<script setup lang="ts">
/**
 * CroutonLayoutEditorPane — the recursive *editable* counterpart to
 * CroutonLayoutRenderer (Sprint 3, #706). Same Splitter structure — stacked under
 * each other when a split doesn't fit, by the page's rule (`splitStacks`, #5504) — plus edit
 * chrome: drop zones (drag a palette block onto an edge to split, or center to
 * swap), a name label (group dot + block name, top left; never tappable), and
 * selection highlight — removing a block happens in CroutonLayout's settings
 * panel (#5454). It never resolves an arbitrary component — leaves go through
 * the same allowlisted registry as the read-only renderer.
 *
 * Edits are delegated to the `LayoutEditApi` provided by CroutonLayout (keyed by
 * this pane's `path`), so the tree stays the single source of truth.
 *
 * Block or button (#5735): a leaf the shown width draws as a button (`editor.buttons`,
 * `isLeafButton`) draws an inert `CroutonLayoutBlockButton` in its pane — no label, no dot,
 * the tap still selects. A split with a button skips `USplitter` (no handle there): a button
 * child takes its own size, the others share the rest; stacked, runs of buttons share a row.
 */
import { computed, inject, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { hasButtonAt, isLeafButton, isLeafCollapsed, isSubtreeButtons } from '../utils/layout-responsive'
import LayoutEditorButtonPane from './LayoutEditorButtonPane.vue'
import LayoutEditorButtonSplit from './LayoutEditorButtonSplit.vue'
import { deriveSizing, minWidthResolver, panelMinSizePct, splitStacks } from '../utils/layout-viability'
import { editorSplitterItems, splitterHandleClass } from '../utils/layout-splitter-items'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'
import { LAYOUT_GROUPS_KEY, groupColor } from '../utils/layout-groups'
import { useSplitterFollow, splitterSameSizes, splitterShownSizes } from '../composables/useSplitterFollow'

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

// What the shown width folds / draws as a button (#5628, #5735): pane id or block id.
const cSet = computed(() => new Set(editor.folded?.value ?? []))
const bSet = computed(() => new Set(editor.buttons?.value ?? []))
const isFolded = computed(() => props.node.type === 'leaf' && isLeafCollapsed(props.node, cSet.value))
/** The leaf, when the shown width draws it as a button (`CroutonLayoutEditorButtonPane`). */
const buttonLeaf = computed(() =>
  props.node.type === 'leaf' && isLeafButton(props.node, bSet.value, cSet.value) ? props.node : null,
)
/** A split that draws a button at this width: no splitter, no handle (#5735). */
const buttonsHere = computed(() =>
  props.node.type === 'split' && hasButtonAt(props.node, { collapsed: [...cSet.value], buttons: [...bSet.value] }),
)
/** Per child: is every leaf under it a button here (it takes its button's size)? */
const childButtons = computed<boolean[]>(() =>
  props.node.type === 'split' ? props.node.children.map(c => isSubtreeButtons(c, cSet.value, bSet.value)) : [],
)

// Group dot (#5264): editor only — the published renderer never provides the key.
const groups = inject(LAYOUT_GROUPS_KEY, null)
const groupIndex = computed<number | null>(() => {
  if (props.node.type !== 'leaf' || !groups?.value.size) return null
  const source = props.node.source ?? def.value?.source
  if (!source) return null
  return groups.value.get(source) ?? null
})

// Min-width enforcement, same as the read-only renderer.
// Measured on ONE wrapper `<div>` around the stacked / USplitter branches, so switching between
// them never changes the measured element (VueUse resets the width to 0 when its target changes,
// which looped stack ↔ splitter forever, #3753/#3771).
const measureRef = ref<HTMLElement | null>(null)
const { width: groupWidth } = useElementSize(measureRef)
const minWidthFor = computed(() => minWidthResolver(blocks.value))
function panelMin(child: LayoutNode): number {
  if (props.node.type !== 'split') return 0
  return panelMinSizePct(props.node.direction, child, groupWidth.value, minWidthFor.value)
}
// Stack a horizontal split that doesn't fit side by side, at the page's own threshold (#5504).
// Display only: `direction` and sizes in the tree stay as saved, and there is no handle.
const stacked = computed(() => splitStacks(props.node, groupWidth.value, minWidthFor.value))
// A Fit pane is as tall as what it shows; Fill panes and sub-splits keep the 288px floor (#5099).
const stackedHug = computed<boolean[]>(() =>
  props.node.type === 'split' ? props.node.children.map(c => deriveSizing(c, blocks.value).height === 'hug') : [],
)

// Follow the shown sizes (#5627): a new `node` moves the splitter without an edit.
const follow = useSplitterFollow({
  shown: () => (props.node.type === 'split' ? splitterShownSizes(props.node.children) : null),
  enabled: () => !stacked.value && !buttonsHere.value,
})
const PaneResize = follow.PaneResize
/** The splitter's layout: written only when it is not the follow pass and not the sizes already shown. */
function onLayout(sizes: number[]) {
  if (follow.onLayout(sizes)) return
  if (props.node.type !== 'split') return
  const n = props.node.children.length
  if (splitterSameSizes(sizes, props.node.children.map(c => c.defaultSize ?? 100 / n))) return
  editor.resize(props.path, sizes)
}
</script>

<template>
  <!-- A leaf drawn as a button at the shown width (#5735): as big as its button, tap selects -->
  <LayoutEditorButtonPane
    v-if="buttonLeaf"
    :node="buttonLeaf"
    :path="path"
  />

  <!-- Leaf: block preview + edit chrome -->
  <div
    v-else-if="node.type === 'leaf'"
    data-testid="editor-pane"
    :data-path="path.join('.')"
    :data-block-id="node.blockId"
    class="group/pane relative h-full w-full"
    :class="selected ? 'ring-2 ring-primary ring-inset' : 'ring-1 ring-default/60 ring-inset'"
    @click="editor.select(path)"
  >
    <!-- Preview (non-interactive so taps select the pane and drops win) -->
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

    <!-- Name label, top left (#5454): group dot (#5264) + block name. Never takes a
         tap — a tap anywhere selects the pane; removing lives in the settings panel. -->
    <div class="absolute top-1.5 left-2 z-20 flex items-center gap-1 pointer-events-none">
      <span
        v-if="groupIndex !== null"
        data-testid="group-dot"
        :data-group="groupIndex"
        role="img"
        :aria-label="t('layout.block.groupName', { n: groupIndex + 1 })"
        class="size-2.5 rounded-full ring-2 ring-default"
        :class="groupColor(groupIndex)"
      />
      <UBadge size="sm" variant="subtle" color="neutral" data-testid="pane-label">{{ def?.name || node.blockId }}</UBadge>
      <!-- Folded at the shown width (#5628): the pane stays drawn, with a badge (pane id or block id) -->
      <UBadge
        v-if="isFolded"
        size="sm"
        variant="subtle"
        color="warning"
        data-testid="pane-folded"
      >
        {{ t('layout.block.folded') }}
      </UBadge>
    </div>

    <!-- Drop zones (only while dragging from the palette; shared with the nested pane) -->
    <CroutonLayoutEditorDropZones :path="path" />
  </div>

  <!-- Nested sub-layout (an app that is itself a layout, WS2 #871; a saved block,
       #5338). Its inside is a read-only preview; the node itself acts as one block:
       select it, remove it, drop beside it (no centre "replace"). Editing INTO a
       nested app is the authoring UX in WS1/WS4 (UI sign-off, #307). -->
  <CroutonLayoutEditorNestedPane
    v-else-if="node.type === 'nested'"
    :node="node"
    :path="path"
  />

  <!-- Split: one measured wrapper; stacked column when it doesn't fit, else USplitter -->
  <div
    v-else-if="node.type === 'split'"
    ref="measureRef"
    class="h-full w-full"
  >
    <!-- A split with a button at this width (#5735): no splitter, so no handle here -->
    <LayoutEditorButtonSplit
      v-if="buttonsHere"
      :node="node"
      :path="path"
      :stacked="stacked"
      :child-buttons="childButtons"
      :stacked-hug="stackedHug"
    />
    <div
      v-else-if="stacked"
      data-testid="editor-stack"
      class="flex h-full w-full flex-col gap-px overflow-y-auto"
    >
      <div
        v-for="(child, i) in node.children"
        :key="i"
        class="w-full shrink-0"
        :class="{ 'min-h-72': !stackedHug[i] }"
      >
        <CroutonLayoutEditorPane
          :node="child"
          :path="[...path, i]"
        />
      </div>
    </div>
    <USplitter
      v-else
      :orientation="node.direction"
      :items="editorSplitterItems(node, panelMin)"
      class="h-full w-full"
      :ui="{ handle: `bg-border hover:bg-primary transition-colors ${splitterHandleClass(node.direction, '1')}` }"
      @layout="onLayout"
    >
      <template #pane="{ index, resize }">
        <PaneResize
          :index="index"
          :resize="resize"
        />
        <CroutonLayoutEditorPane
          :node="node.children[index]!"
          :path="[...path, index]"
        />
      </template>
    </USplitter>
  </div>
</template>
