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
 * the tap still selects.
 *
 * Rows with a button (#5795): a side-by-side row with at least one pane keeps its `USplitter`.
 * A leaf that is a button, or whose `minWidth` is wider than its button, is `collapsible` at its
 * button's measured width: dragging a line past halfway folds the block into its button, and
 * dragging back opens it (saved through `editor.resize(path, sizes, as)` → `resizeRow`). A
 * buttons-only sub-split is held at its measured width; its leaves are drawn side by side in that
 * panel (`editorButtonItems`), the way the page draws them (#5912). The row is drawn at `drawnRowSizes`:
 * each button its own width, every pane at least its smallest width. Only a stacked row with a
 * button, a row of only buttons, and a vertical split with a direct buttons-only child skip the
 * splitter for `CroutonLayoutEditorButtonSplit` (no handle there).
 *
 * Layout gap (#5851): the outermost editor pane (nothing « already padded » above it) wraps
 * itself in `p-(--ui-layout-gap)` (`editor-padded`) and provides `LAYOUT_PADDED_KEY`; the inner
 * pane then draws as before. A stacked column has the gap between its panes; a row's handle is
 * one gap wide, the line in its middle (step 11b).
 */
import { computed, inject, provide, ref, shallowRef } from 'vue'
import { useElementSize, useResizeObserver } from '@vueuse/core'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { hasButtonAt, isLeafButton, isLeafCollapsed, isSubtreeButtons } from '../utils/layout-responsive'
import LayoutEditorButtonPane from './LayoutEditorButtonPane.vue'
import LayoutEditorButtonSplit from './LayoutEditorButtonSplit.vue'
import LayoutEditorPaneItems from './LayoutEditorPaneItems.vue'
import { deriveSizing, minWidthResolver, panelMinSizePct, splitStacks } from '../utils/layout-viability'
import { drawnRowSizes, editorButtonItems, editorHandleClass, editorRowItems, editorSplitterItems } from '../utils/layout-splitter-items'
import { LAYOUT_EDIT_KEY, pathKey, type LayoutEditApi } from '../composables/useCroutonLayoutEdit'
import { LAYOUT_GROUPS_KEY, groupColor } from '../utils/layout-groups'
import { useSplitterFollow, splitterSameSizes } from '../composables/useSplitterFollow'
import type { RowChildAs } from '../utils/layout-sizes'
import { LAYOUT_GAP_FALLBACK, LAYOUT_GAP_PX_KEY, LAYOUT_PADDED_KEY } from '../utils/layout-gap'

const props = defineProps<{ node: LayoutNode, path: number[] }>()

// The layout gap (#5851): the outermost editor pane draws the layout's edge space once.
const padSelf = !inject(LAYOUT_PADDED_KEY, false)
if (padSelf) provide(LAYOUT_PADDED_KEY, true)
// The gap in px (step 11b): each line is one gap wide, so the sums below count one gap per line.
const gapPx = inject(LAYOUT_GAP_PX_KEY, ref(LAYOUT_GAP_FALLBACK))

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
/** The selection ring: strong when selected, faint otherwise. */
const ringClass = computed(() => (selected.value ? 'ring-2 ring-primary ring-inset' : 'ring-1 ring-default/60 ring-inset'))

// What the shown width folds / draws as a button (#5628, #5735): pane id or block id.
const cSet = computed(() => new Set(editor.folded?.value ?? []))
const bSet = computed(() => new Set(editor.buttons?.value ?? []))
const isFolded = computed(() => props.node.type === 'leaf' && isLeafCollapsed(props.node, cSet.value))
/** The leaf, when the shown width draws it as a button (`CroutonLayoutEditorButtonPane`). */
const buttonLeaf = computed(() =>
  props.node.type === 'leaf' && isLeafButton(props.node, bSet.value, cSet.value) ? props.node : null,
)
/** Per child: is every leaf under it a button here (it takes its button's size)? */
const childButtons = computed<boolean[]>(() =>
  props.node.type === 'split' ? props.node.children.map(c => isSubtreeButtons(c, cSet.value, bSet.value)) : [],
)
/** A side-by-side split (the only kind whose children fold into a button by dragging). */
const horizontal = computed(() => props.node.type === 'split' && props.node.direction === 'horizontal')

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
  return panelMinSizePct(props.node.direction, child, groupWidth.value, minWidthFor.value, gapPx.value, props.node.children.length)
}
// Stack a horizontal split that doesn't fit side by side, at the page's own threshold (#5504).
// Display only: `direction` and sizes in the tree stay as saved, and there is no handle.
const stacked = computed(() => splitStacks(props.node, groupWidth.value, minWidthFor.value))
/**
 * A split drawn without a splitter, as `CroutonLayoutEditorButtonSplit` (#5735, #5795): stacked
 * with a button, a row of only buttons, or a vertical split with a direct buttons-only child.
 * Every other split is the `USplitter` — a row with one pane keeps its lines.
 */
const buttonSplitHere = computed(() => {
  if (props.node.type !== 'split') return false
  if (stacked.value) return hasButtonAt(props.node, { collapsed: [...cSet.value], buttons: [...bSet.value] })
  if (horizontal.value) return childButtons.value.length > 0 && childButtons.value.every(Boolean)
  return childButtons.value.some(Boolean)
})
// A Fit pane is as tall as what it shows; Fill panes and sub-splits keep the 288px floor (#5099).
const stackedHug = computed<boolean[]>(() =>
  props.node.type === 'split' ? props.node.children.map(c => deriveSizing(c, blocks.value).height === 'hug') : [],
)

/** A stacked child: full width; the 288px floor unless it is Fit. */
function stackCellClass(i: number): string {
  return stackedHug.value[i] ? 'w-full shrink-0' : 'w-full shrink-0 min-h-72'
}

// ---- Buttons in a row (#5795) ----------------------------------------------
/** Before a button is measured, it is taken as this wide (px). */
const BUTTON_START_PX = 100
/** Per child index: the drawn width (px, padding included) of that child shown as buttons. */
const buttonPx = ref<Record<number, number>>({})
const buttonPxAt = (i: number) => buttonPx.value[i] ?? BUTTON_START_PX
// One observer over the measure wrappers of the children shown as buttons. A 0 (a target
// that is being swapped) is never kept (#3771).
const measureEls = shallowRef<HTMLElement[]>([])
const measureAt = new Map<number, HTMLElement>()
function setMeasure(i: number, el: unknown) {
  const next = el instanceof HTMLElement && childButtons.value[i] ? el : null
  if ((measureAt.get(i) ?? null) === next) return
  if (next) measureAt.set(i, next)
  else measureAt.delete(i)
  measureEls.value = [...measureAt.values()]
}
useResizeObserver(measureEls, (entries) => {
  for (const entry of entries) {
    const i = Number((entry.target as HTMLElement).dataset.index)
    const w = entry.borderBoxSize?.[0]?.inlineSize ?? (entry.target as HTMLElement).getBoundingClientRect().width
    if (Number.isInteger(i) && w > 0 && Math.abs((buttonPx.value[i] ?? 0) - w) > 0.5) buttonPx.value = { ...buttonPx.value, [i]: w }
  }
})

/** The pane slot's wrapper: a child shown as buttons is measured at its own width (`w-max`). */
function measureAttrs(i: number): Record<string, string | number> {
  if (!childButtons.value[i]) return { 'data-index': i, 'class': 'h-full w-full' }
  // A buttons-only sub-split's leaves sit side by side in it (#5912), so it measures a + gap + b.
  const cls = fixed.value[i] ? 'flex h-full w-max gap-(--ui-layout-gap)' : 'h-full w-max'
  return { 'data-index': i, 'data-testid': 'editor-button-measure', 'class': cls }
}

/** What a splitter panel draws (#5912): a buttons-only sub-split's leaves, else the child itself. */
function paneItems(i: number): { node: LayoutNode, path: number[] }[] {
  if (props.node.type !== 'split') return []
  const child = props.node.children[i]!
  return fixed.value[i] ? editorButtonItems(child, [...props.path, i]) : [{ node: child, path: [...props.path, i] }]
}

/** Per child: its button width in percent of the row (what the panels share). */
const buttonPct = computed<number[]>(() => {
  if (props.node.type !== 'split') return []
  // Each line is one gap wide (`editorHandleClass`): the panels share the rest.
  const panels = groupWidth.value - gapPx.value * (props.node.children.length - 1)
  return props.node.children.map((_c, i) => (panels > 0 ? Math.min(90, (buttonPxAt(i) / panels) * 100) : 0))
})
/** Per child: a leaf that folds into its button by dragging (a button now, or wider than its button). */
const foldable = computed<boolean[]>(() => {
  if (props.node.type !== 'split' || !horizontal.value || editor.canFold === false) return []
  return props.node.children.map((c, i) => c.type === 'leaf' && !isLeafCollapsed(c, cSet.value)
    && (isLeafButton(c, bSet.value, cSet.value) || minWidthFor.value(c.blockId) > buttonPxAt(i)))
})
/** Per child: a buttons-only sub-split, drawn at its own width and never dragged. */
const fixed = computed<boolean[]>(() => {
  if (props.node.type !== 'split' || !horizontal.value) return []
  return props.node.children.map((c, i) => c.type !== 'leaf' && !!childButtons.value[i])
})
/** The sizes the splitter draws: each button its own width, every pane at least its smallest width. */
const drawn = computed<number[]>(() => {
  if (props.node.type !== 'split') return []
  const n = props.node.children.length
  const mins = editorSplitterItems(props.node, panelMin).map(item => item.minSize ?? 0)
  return drawnRowSizes({
    shares: props.node.children.map(c => c.defaultSize ?? 100 / n),
    button: horizontal.value ? childButtons.value : [],
    buttonPct: buttonPct.value,
    minPct: mins,
  })
})
const rowItems = computed(() =>
  props.node.type === 'split'
    ? editorRowItems(props.node, panelMin, { foldable: foldable.value, fixed: fixed.value, buttonPct: buttonPct.value, drawn: drawn.value })
    : [],
)

// Follow the drawn sizes (#5627): a new `node` moves the splitter without an edit; so does a
// new constraint (a measured button, another width), #5795.
const follow = useSplitterFollow({
  shown: () => (props.node.type === 'split' ? drawn.value : null),
  enabled: () => !stacked.value && !buttonSplitHere.value,
  constraints: () => rowItems.value.map(it => [it.minSize, it.maxSize, it.collapsible, it.collapsedSize]),
})
const PaneResize = follow.PaneResize

/** How a child ends after a drag: a button at its folded size, else a block; none for a sub-split, a nested box or a folded block. */
function childAs(c: LayoutNode, i: number, size: number | undefined): RowChildAs {
  if (c.type !== 'leaf' || isLeafCollapsed(c, cSet.value)) return undefined
  return foldable.value[i] && size != null && Math.abs(size - buttonPct.value[i]!) <= 0.5 ? 'button' : 'block'
}

/** The splitter's layout: written only when it is not the follow pass and not the sizes already drawn. */
function onLayout(sizes: number[]) {
  if (follow.onLayout(sizes)) return
  if (props.node.type !== 'split') return
  if (splitterSameSizes(sizes, drawn.value)) return
  if (!horizontal.value) {
    editor.resize(props.path, sizes)
    return
  }
  const node = props.node
  editor.resize(props.path, sizes, node.children.map((c, i) => childAs(c, i, sizes[i])))
}
</script>

<template>
  <!-- The outermost pane (#5851): the layout's edge space, then the pane itself -->
  <div
    v-if="padSelf"
    data-testid="editor-padded"
    class="h-full w-full p-(--ui-layout-gap)"
  >
    <LayoutEditorPane
      :node="node"
      :path="path"
    />
  </div>

  <!-- A leaf drawn as a button at the shown width (#5735): as big as its button, tap selects -->
  <LayoutEditorButtonPane
    v-else-if="buttonLeaf"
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
    :class="ringClass"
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
    <!-- Stacked with a button, only buttons, or a vertical split with a direct buttons-only
         child (#5735, #5795): no splitter, so no handle here -->
    <LayoutEditorButtonSplit
      v-if="buttonSplitHere"
      :node="node"
      :path="path"
      :stacked="stacked"
      :child-buttons="childButtons"
      :stacked-hug="stackedHug"
    />
    <div
      v-else-if="stacked"
      data-testid="editor-stack"
      class="flex h-full w-full flex-col gap-(--ui-layout-gap) overflow-y-auto"
    >
      <div
        v-for="(child, i) in node.children"
        :key="i"
        :class="stackCellClass(i)"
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
      :items="rowItems"
      class="h-full w-full"
      :ui="{ handle: editorHandleClass(node.direction, '1') }"
      @layout="onLayout"
    >
      <template #pane="{ index, resize }">
        <PaneResize
          :index="index"
          :resize="resize"
        />
        <!-- A child shown as buttons is measured at its own width (`w-max`, #5795) -->
        <div
          :ref="el => setMeasure(index, el)"
          v-bind="measureAttrs(index)"
        >
          <!-- A buttons-only sub-split (#5912): its leaves side by side in this panel, as on the page -->
          <LayoutEditorPaneItems :items="paneItems(index)" />
        </div>
      </template>
    </USplitter>
  </div>
</template>
