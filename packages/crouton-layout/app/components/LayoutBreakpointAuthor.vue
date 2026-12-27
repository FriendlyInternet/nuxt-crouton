<script setup lang="ts">
/**
 * CroutonLayoutBreakpointAuthor — the Breakpoints zoom level (L3) of the Crouton
 * Builder (WS5, #874). Author responsiveness *by demonstration*, at exact widths (#5602):
 *
 *  1. Drag the width slider (320–1600) — or tap one of the four shortcut buttons above it
 *     (Narrow 479 · Medium 719 · Wide 959 · Extra wide 960, the widest width of each
 *     size) — and the scaled frame previews the layout at exactly that container width,
 *     drawn the way the published page draws it (`prepareTiers(toEditorBands(tree))`).
 *     Pages hand it a tree whose folds are already buttons (`foldsToButtons`, #5832); a
 *     tree that still has folds (the Builder) shows them as side tabs.
 *  2. Choose « Bloc / Bouton » per block (one row per leaf, nested included, by plan path:
 *     `setShownAs`, #5832) or drag a splitter (`editAtWidth` at the slider's width): below 960
 *     the change makes a breakpoint point at that width and counts from there down to the
 *     next smaller point; what a smaller point set itself stays, per field. At 960 and
 *     wider it changes the base. Opening a layout emits nothing. One drag is one edit:
 *     every step counts from the layout as it was when the pointer went down (#5575).
 *  3. Each point (`pointsOf`) is a dot on the slider with its number. Tap it to go there;
 *     at a point a number field moves it (`movePoint`) and « Remove this breakpoint »
 *     removes it (`removePoint`). While the slider is dragged with a pointer below 960 it
 *     sticks to a point within 8 px.
 *
 * The frame's blocks are inert (#5468): a tap on block content does nothing; the shortcut
 * buttons, slider, dots, splitter handles, fold tabs and the per-block list stay live.
 *
 * The widget-variant and collapse-motion pickers are hidden until 1b; saved values stay
 * in the data and are copied through on every edit.
 *
 * All edits are pure `layout-sizes` transforms over a `v-model`'d `LayoutTree`;
 * this component is just the surface. The width rules live in `useLayoutWidthEdit`, the
 * ruler in `LayoutWidthSlider` and the point's controls in `LayoutPointControls` (#5642),
 * shared with the page editor. Its own texts come from `i18n/locales` under
 * `layout.editor`; block rows show the registry `name` (not translated), not the id.
 */
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, isLeafCollapsed } from '../utils/layout-responsive'
import { setShownAs } from '../utils/layout-sizes'
import { clampWidth, useLayoutWidthEdit } from '../composables/useLayoutWidthEdit'
import LayoutWidthSlider from './LayoutWidthSlider.vue'
import LayoutPointControls from './LayoutPointControls.vue'

const props = defineProps<{
  modelValue: LayoutTree
  /**
   * Seed the ruler at a specific width instead of the viewport default — so a host that opens the
   * author FROM a card of a known width (the builder's focus-edit / per-element-resize, #983) starts
   * on that card's width, not 479/1280. Clamped to the ruler range. One-time seed (the author mounts
   * fresh per edit); omit for the mobile-first-on-phone / desktop-first-on-wide default.
   */
  initialWidth?: number
}>()
const emit = defineEmits<{ 'update:modelValue': [tree: LayoutTree] }>()

const { t } = useT()
const { getBlock } = useCroutonLayoutBlocks()

const tree = computed(() => props.modelValue)
/** Our own last emit — so a `modelValue` that is NOT it (an outside change) ends a drag (#5575). */
let lastEmitted: LayoutTree | null = null
function update(next: LayoutTree) {
  lastEmitted = next
  emit('update:modelValue', next)
}

// Start at `initialWidth` (a host opening from a known card width) if given, else the viewport's own
// size: 479 on a phone (the widest phone width, so an edit there counts for every phone) and 1280 on
// a wide screen. Clamped to the ruler range.
const win = typeof window !== 'undefined' ? window : null
const simWidth = ref(
  props.initialWidth != null
    ? clampWidth(props.initialWidth)
    : (win ? clampWidth(win.innerWidth < 560 ? 479 : 1280) : 1280),
)

// The width-editing rules (#5642): points, green range, panel text, editAtWidth, one drag
// = one edit (#5575), and the 600/400 ms windows in which the splitter's reflow authors nothing.
const {
  points,
  pointHere,
  range,
  panelText,
  prepared,
  resolved,
  editHere,
  onResize,
  movePointTo,
  removePointHere,
  startDrag,
  endDrag,
  ignoreReflow,
} = useLayoutWidthEdit({
  tree: () => props.modelValue,
  shownWidth: () => simWidth.value,
  editWidth: () => simWidth.value,
  modelValue: () => props.modelValue,
  lastEmitted: () => lastEmitted,
  update,
})

/** The frame's tree: in-place collapse styles stripped, so folds (a Builder tree) show as side tabs. */
const frameTree = computed<LayoutTree>(() => ({
  ...prepared.value,
  ...(prepared.value.breakpoints
    ? { breakpoints: prepared.value.breakpoints.map(({ collapseStyle: _c, ...bp }) => bp) }
    : {}),
}))

/** One row per leaf of the shown layout (#5832), nested leaves included, with its plan path. */
interface LeafRow { leaf: LayoutLeaf, path: number[], key: string, label?: string }
function leafRows(n: LayoutNode, path: number[] = [], label?: string): LeafRow[] {
  if (n.type === 'leaf') return [leafRow(n, path, label)]
  if (n.type === 'nested') return leafRows(n.layout.root, [...path, 0], n.label ?? label)
  return n.children.flatMap((c, i) => leafRows(c, [...path, i], label))
}
function leafRow(leaf: LayoutLeaf, path: number[], label?: string): LeafRow {
  return { leaf, path, key: path.join('.'), ...(label ? { label } : {}) }
}
const leaves = computed(() => leafRows(resolved.value.root))

// « Bloc / Bouton » per leaf at the slider's width (#5832, as in `Layout.vue`, #5735).
const shownItems = computed(() => [
  { label: t('layout.block.shownBlock'), value: 'block' },
  { label: t('layout.block.shownButton'), value: 'button' },
])
/** How a leaf is shown at this width: a folded leaf (only in a Builder tree) has neither choice. */
function shownAs(leaf: LayoutLeaf): 'block' | 'button' | undefined {
  const c = new Set(resolved.value.collapsed)
  if (isLeafCollapsed(leaf, c)) return undefined
  return isLeafButton(leaf, new Set(resolved.value.buttons), c) ? 'button' : 'block'
}
function setShown(path: number[], v: string | number) {
  if (v !== 'block' && v !== 'button') return
  endDrag()
  const next = setShownAs(tree.value, path, simWidth.value, v)
  if (next === tree.value) return
  // The splitter reflows after the change; that is not a drag.
  ignoreReflow()
  update(next)
}
function blockName(leaf: LayoutLeaf) {
  return getBlock(leaf.blockId)?.name ?? leaf.blockId
}

function onExpand(blockId: string) {
  // Tapping a fold tab (a Builder tree) takes that block out of the fold at this width.
  endDrag()
  ignoreReflow()
  editHere({ collapsed: resolved.value.collapsed.filter(id => id !== blockId) })
}

/** The number field moved the point: the slider follows it. */
function onMovePoint(value: number) {
  const p = movePointTo(value)
  if (p != null) simWidth.value = p
}

// --- the scaled device frame ----------------------------------------------
const stageRef = ref<HTMLElement | null>(null)
const { width: stageW } = useElementSize(stageRef)
const FRAME_H = 520
const frameScale = computed(() => {
  const avail = Math.max(stageW.value - 32, 240)
  return Math.min(1, avail / simWidth.value)
})
// The stage keeps the frame's full scaled height (a transform does not change the layout
// box); 32 = the stage's p-4 top + bottom. The author root scrolls instead (#5575).
const stageHeight = computed(() => Math.round(FRAME_H * frameScale.value) + 32)
</script>

<template>
  <div class="flex h-full w-full flex-col gap-3 overflow-y-auto p-4 [scrollbar-gutter:stable]">
    <!-- Width readout -->
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-xs uppercase tracking-widest text-muted">{{ t('layout.editor.responsive') }}</span>
      <span
        class="ml-auto font-mono text-xs text-muted"
        data-testid="bp-width"
      >{{ simWidth }}px</span>
    </div>

    <!-- Shortcuts + the ruler (#5642: LayoutWidthSlider) -->
    <LayoutWidthSlider
      v-model:width="simWidth"
      :points="points"
      :point-here="pointHere"
      :range="range"
    />

    <!-- The scaled device preview -->
    <div
      ref="stageRef"
      data-testid="bp-stage"
      class="grid shrink-0 place-items-start justify-center overflow-hidden rounded-xl border border-dashed border-default bg-muted/30 p-4"
      :style="{ height: stageHeight + 'px' }"
    >
      <div
        class="overflow-hidden rounded-2xl border border-default bg-default shadow-xl transition-all"
        :style="{ width: simWidth + 'px', height: FRAME_H + 'px', transform: `scale(${frameScale})`, transformOrigin: 'top center' }"
        @pointerdown.capture="startDrag"
      >
        <CroutonLayoutResponsiveRenderer
          :tree="frameTree"
          :width="simWidth"
          inert-blocks
          @expand="onExpand"
          @layout-change="onResize"
        />
      </div>
    </div>

    <!-- What a change does here, the point's controls, and the per-block settings -->
    <div class="rounded-xl border border-default bg-elevated/50 p-3">
      <div class="flex flex-col gap-2">
        <LayoutPointControls
          :text="panelText"
          :point="pointHere"
          @move="onMovePoint"
          @remove="removePointHere"
        />

        <div
          v-for="row in leaves"
          :key="row.key"
          class="flex flex-wrap items-center gap-2 rounded-lg border border-default bg-default px-3 py-2"
          data-testid="bp-leaf-row"
        >
          <UIcon
            name="i-lucide-box"
            class="size-3.5 text-muted"
          />
          <span class="text-sm font-medium">{{ blockName(row.leaf) }}</span>
          <span
            v-if="row.label"
            class="text-[10px] text-muted"
          >{{ row.label }}</span>
          <div
            role="group"
            :aria-label="blockName(row.leaf)"
            class="ml-auto flex items-center gap-2"
          >
            <UTabs
              :items="shownItems"
              :model-value="shownAs(row.leaf)"
              :content="false"
              size="xs"
              @update:model-value="(v: string | number) => setShown(row.path, v)"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
