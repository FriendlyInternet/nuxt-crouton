<script setup lang="ts">
/**
 * CroutonLayoutBreakpointAuthor — the Breakpoints zoom level (L3) of the Crouton
 * Builder (WS5, #874). Author responsiveness *by demonstration*, at exact widths (#5602):
 *
 *  1. Drag the width slider (320–1600) — or tap one of the four shortcut buttons above it
 *     (Narrow 479 · Medium 719 · Wide 959 · Extra wide 960, the widest width of each
 *     size) — and the scaled frame previews the layout at exactly that container width,
 *     drawn the way the published page draws it (`prepareTiers(toEditorBands(tree))`,
 *     folds as side tabs).
 *  2. Collapse a pane or drag a splitter (`editAtWidth` at the slider's width): below 960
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
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { listBlocks } from '../utils/layout-responsive'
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

/** The frame's tree: in-place collapse styles stripped, so folds show as side tabs (as published). */
const frameTree = computed<LayoutTree>(() => ({
  ...prepared.value,
  ...(prepared.value.breakpoints
    ? { breakpoints: prepared.value.breakpoints.map(({ collapseStyle: _c, ...bp }) => bp) }
    : {}),
}))

const blocks = computed(() => listBlocks(resolved.value.root))

// Where folded blocks open (#5015) — one setting for the whole layout, at every size.
// "Inside" removes the key, so a round trip with no change emits the original tree.
const foldedOpenItems = computed(() => [
  { label: t('layout.editor.foldedOpenLayout'), value: 'layout' },
  { label: t('layout.editor.foldedOpenPage'), value: 'page' },
])
const foldedOpenValue = computed(() => (tree.value.foldedOpen === 'page' ? 'page' : 'layout'))
function setFoldedOpen(value: string | number) {
  endDrag()
  if (value === foldedOpenValue.value) return
  if (value === 'page') return update({ ...tree.value, foldedOpen: 'page' })
  const { foldedOpen: _f, ...rest } = tree.value
  update(rest)
}

function onToggleCollapse(blockId: string) {
  const current = resolved.value.collapsed
  const collapsed = current.includes(blockId) ? current.filter(id => id !== blockId) : [...current, blockId]
  endDrag()
  // The splitter reflows after a fold; that is not a drag.
  ignoreReflow()
  editHere({ collapsed })
}
function isCollapsed(blockId: string) {
  return resolved.value.collapsed.includes(blockId)
}
function onExpand(blockId: string) {
  // Tapping a gutter tab / handle un-collapses it (an edit at this width).
  onToggleCollapse(blockId)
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

    <!-- Where folded blocks open (#5015): inside the layout, or over the whole page -->
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-xs uppercase tracking-widest text-muted">{{ t('layout.editor.foldedOpen') }}</span>
      <UTabs
        :items="foldedOpenItems"
        :model-value="foldedOpenValue"
        :content="false"
        size="xs"
        @update:model-value="setFoldedOpen"
      />
      <span class="text-xs text-muted">{{ t('layout.editor.foldedOpenHint') }}</span>
    </div>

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
          v-for="b in blocks"
          :key="b.blockId"
          class="flex flex-wrap items-center gap-2 rounded-lg border border-default bg-default px-3 py-2"
        >
          <UIcon
            name="i-lucide-box"
            class="size-3.5 text-muted"
          />
          <span class="text-sm font-medium">{{ getBlock(b.blockId)?.name ?? b.blockId }}</span>
          <span
            v-if="b.label"
            class="text-[10px] text-muted"
          >{{ b.label }}</span>
          <div class="ml-auto flex items-center gap-2">
            <UButton
              :icon="isCollapsed(b.blockId) ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left'"
              :label="isCollapsed(b.blockId) ? t('layout.editor.collapsed') : t('layout.editor.collapse')"
              size="xs"
              :color="isCollapsed(b.blockId) ? 'primary' : 'neutral'"
              :variant="isCollapsed(b.blockId) ? 'soft' : 'ghost'"
              @click="onToggleCollapse(b.blockId)"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
