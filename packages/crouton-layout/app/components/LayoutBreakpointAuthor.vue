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
 * this component is just the surface. Its own texts come from `i18n/locales` under
 * `layout.editor`; block rows show the registry `name` (not translated), not the id.
 */
import { computed, ref, toRaw, watch } from 'vue'
import { useElementSize, useEventListener } from '@vueuse/core'
import type { LayoutTree, LayoutCollapseStyle } from '@fyit/crouton-core/app/types/layout'
import {
  resolveLayoutAtWidth,
  listBlocks,
  prepareTiers,
  snapTier,
  toEditorBands,
} from '../utils/layout-responsive'
import { applySizes, getNode, type NodePath } from '../utils/layout-edit'
import { editAtWidth, movePoint, pointsOf, removePoint } from '../utils/layout-sizes'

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

// One drag is one edit (#5575): every splitter step during a press counts from the
// tree as it was at pointer-down, so passing a smaller band's widths mid-drag does not
// make that band "follow" and get pulled along. Without a pointer (arrow keys on a
// handle) `dragBase` is null and each step is its own edit.
let dragBase: LayoutTree | null = null
function onFramePointerDown() {
  dragBase = tree.value
}
function endDrag() {
  dragBase = null
}
/** The slider is being dragged with a finger or mouse — the only time it sticks to a point. */
let sliderPointer = false
function onSliderPointerDown() {
  sliderPointer = true
}
function endPointer() {
  endDrag()
  sliderPointer = false
}
const win = typeof window !== 'undefined' ? window : null
useEventListener(win, 'pointerup', endPointer)
useEventListener(win, 'pointercancel', endPointer)
// A host's v-model hands our emit back as a reactive proxy — compare raw objects,
// or every drag would end after its first step.
watch(() => props.modelValue, (v) => {
  if (toRaw(v) !== toRaw(lastEmitted)) endDrag()
})

// --- the ruler -------------------------------------------------------------
const MIN = 320
const MAX = 1600
/** From this width up an edit changes the base (no point). */
const BASE = 960
/** Within this many px of a point a pointer drag of the slider lands on the point. */
const STICK = 8
/** Narrower than this (in screen px) two point numbers overlap. */
const LABEL_PX = 30
// Start at `initialWidth` (a host opening from a known card width) if given, else the viewport's own
// size: 479 on a phone (the widest phone width, so an edit there counts for every phone) and 1280 on
// a wide screen. Clamped to the ruler range.
const clampW = (w: number) => Math.min(MAX, Math.max(MIN, Math.round(w)))
const simWidth = ref(
  props.initialWidth != null
    ? clampW(props.initialWidth)
    : (win ? clampW(win.innerWidth < 560 ? 479 : 1280) : 1280),
)

/** The breakpoint points, ascending. */
const points = computed(() => pointsOf(tree.value))
/** The point the slider is on, or null. */
const pointHere = computed(() => (simWidth.value < BASE && points.value.includes(simWidth.value) ? simWidth.value : null))
/** The widest point below `w`, or null. */
const pointBelow = (w: number) => points.value.filter(p => p < w).pop() ?? null

/** The slider, from the slider itself: below 960 a pointer drag sticks to a point within 8 px. */
function onSlider(value: number | number[] | undefined) {
  const v = Array.isArray(value) ? value[0] : value
  if (v == null) return
  let w = clampW(v)
  if (sliderPointer && w < BASE) {
    const near = points.value
      .filter(p => Math.abs(p - w) <= STICK)
      .sort((a, b) => Math.abs(a - w) - Math.abs(b - w))[0]
    if (near != null) w = near
  }
  simWidth.value = w
}

// The four shortcut buttons: each puts the slider at the widest width of its size, so a
// change there counts for the whole size. No dots, no hints — they show their width.
const SHORTCUTS = computed(() => [
  { tier: 0, width: 479, label: t('layout.editor.sizes.narrow') },
  { tier: 480, width: 719, label: t('layout.editor.sizes.medium') },
  { tier: 720, width: 959, label: t('layout.editor.sizes.wide') },
  { tier: 960, width: 960, label: t('layout.editor.sizes.extraWide') },
])
const tierHere = computed(() => snapTier(simWidth.value))

/** Where a width sits on the slider, in percent. */
const pct = (w: number) => ((Math.min(MAX, Math.max(MIN, w)) - MIN) / (MAX - MIN)) * 100
const rulerRef = ref<HTMLElement | null>(null)
const { width: rulerW } = useElementSize(rulerRef)
/** One dot per point; its number shows unless it would overlap a neighbour's (the active one always shows). */
const dots = computed(() => points.value.map((p, i, all) => {
  const gap = (q: number | undefined) => (q == null ? Infinity : (Math.abs(p - q) / (MAX - MIN)) * rulerW.value)
  const roomy = Math.min(gap(all[i - 1]), gap(all[i + 1])) >= LABEL_PX
  const active = p === pointHere.value
  return { p, left: pct(p), active, showLabel: active || roomy }
}))
/** The part of the slider where a change counts now (green). */
const range = computed(() => {
  if (simWidth.value >= BASE) {
    const top = points.value[points.value.length - 1]
    return { from: top != null ? top + 1 : MIN, to: MAX }
  }
  const below = pointBelow(simWidth.value)
  return { from: below != null ? below + 1 : MIN, to: simWidth.value }
})
/** USlider draws no track or fill of its own: the green shows only where a change counts (`range`). */
const SLIDER_UI = { track: 'bg-transparent', range: 'bg-transparent' }
const rangeStyle = computed(() => ({ left: `${pct(range.value.from)}%`, width: `${Math.max(0, pct(range.value.to) - pct(range.value.from))}%` }))

/** The one line under the preview: what a change does here. */
const panelText = computed(() => {
  const w = simWidth.value
  if (w >= BASE) {
    const top = points.value[points.value.length - 1]
    return top != null ? t('layout.editor.baseAbove', { width: top }) : t('layout.editor.baseEverywhere')
  }
  if (pointHere.value != null) {
    const below = pointBelow(w)
    return below != null
      ? t('layout.editor.countsFromTo', { from: below + 1, width: w })
      : t('layout.editor.countsTo', { width: w })
  }
  return t('layout.editor.makePoint', { width: w })
})

/** What the published page draws — for display only, never emitted. */
const prepared = computed(() => prepareTiers(toEditorBands(tree.value)))
/** The frame's tree: in-place collapse styles stripped, so folds show as side tabs (as published). */
const frameTree = computed<LayoutTree>(() => ({
  ...prepared.value,
  ...(prepared.value.breakpoints
    ? { breakpoints: prepared.value.breakpoints.map(({ collapseStyle: _c, ...bp }) => bp) }
    : {}),
}))

const resolved = computed(() => resolveLayoutAtWidth(prepared.value, simWidth.value))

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

// Author BY DEMONSTRATION (#5602): a change at the slider's width counts from that width
// down to the next smaller point, per field — never wider. Below 960 it makes a point.
function authorHere(patch: { collapsed?: string[], variants?: Record<string, string>, collapseStyle?: LayoutCollapseStyle }) {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
  update(editAtWidth(tree.value, simWidth.value, v => ({ ...v, ...defined })))
}

/** Open the window in which the splitter's reflow authors nothing (see suppressResizeUntil). */
function suppressResize() {
  suppressResizeUntil = Date.now() + RESIZE_SUPPRESS_MS
}

function onToggleCollapse(blockId: string) {
  const current = resolved.value.collapsed
  const collapsed = current.includes(blockId) ? current.filter(id => id !== blockId) : [...current, blockId]
  endDrag()
  // The splitter reflows after a fold; that is not a drag.
  suppressResize()
  authorHere({ collapsed })
}
function isCollapsed(blockId: string) {
  return resolved.value.collapsed.includes(blockId)
}
function onExpand(blockId: string) {
  // Tapping a gutter tab / handle un-collapses it (an edit at this width).
  onToggleCollapse(blockId)
}

/** Tap a dot: go to that point. Emits nothing. */
function goToPoint(p: number) {
  simWidth.value = p
}
/** Re-mounts the number field when a typed value did not move the point, so it shows the point again. */
const inputKey = ref(0)
/** The number field: move the point here (on Enter / blur / − / +). An unchanged value emits nothing. */
function onMovePoint(value: number | null | undefined) {
  const from = pointHere.value
  if (from == null || value == null || Number.isNaN(value)) return
  const { tree: next, point } = movePoint(tree.value, from, value)
  if (next === tree.value) {
    inputKey.value++
    return
  }
  endDrag()
  // The splitter reflows when the slider follows the point; that is not a drag.
  suppressResize()
  update(next)
  simWidth.value = point
}
/** « Remove this breakpoint »: the band below takes this one's settings. */
function onRemovePoint() {
  const p = pointHere.value
  if (p == null) return
  endDrag()
  // The splitter reflows to the widths of the band above; without the window it re-authors the old ones.
  suppressResize()
  update(removePoint(tree.value, p))
}

// Changing the SIMULATED WIDTH (slider / shortcut / dot) reflows the reka splitter, which
// re-emits `layoutChange` for the width-driven re-proportion — NOT a user drag. Without a
// guard that authors a spurious point at every width you scrub past. So suppress authoring
// for a short window after any width change: sliding NAVIGATES widths; only a real change
// (splitter drag / collapse) authors.
const RESIZE_SUPPRESS_MS = 400
// Seed the window so the FIRST splitter reflow on mount (reka emits one for the initial
// proportioning) doesn't author a point at the seed width either.
let suppressResizeUntil = (import.meta.client ? Date.now() : 0) + 600

// A splitter drag at the slider's width is *also* a change — the new pane widths count
// from this width down to the next smaller point (#5602). The renderer hands us the
// resized split's path within the resolved root; the view at this width is structurally
// identical, so the path applies there.
function onResize(path: NodePath, sizes: number[]) {
  // Ignore reflow-induced resizes that ride a width change (see suppressResizeUntil).
  if (Date.now() < suppressResizeUntil) return
  // Sizes equal to the ones shown are a reflow, not a drag: emit nothing.
  const shown = getNode(resolved.value.root, path)
  if (shown?.type === 'split' && shown.children.length === sizes.length
    && shown.children.every((c, i) => Math.abs((c.defaultSize ?? 100 / shown.children.length) - sizes[i]!) <= 0.1)) return
  update(editAtWidth(dragBase ?? tree.value, simWidth.value, v => ({ ...v, root: applySizes(v.root, path, sizes) })))
}

watch(simWidth, () => {
  endDrag()
  suppressResize()
})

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

    <!-- Shortcuts: each puts the slider at the widest width of its size -->
    <div class="grid grid-cols-4 gap-1 select-none">
      <UButton
        v-for="s in SHORTCUTS"
        :key="s.width"
        size="xs"
        :variant="s.tier === tierHere ? 'soft' : 'ghost'"
        :color="s.tier === tierHere ? 'primary' : 'neutral'"
        block
        class="min-w-0 flex-col gap-0 leading-tight"
        :title="s.label"
        data-testid="bp-shortcut"
        @click="simWidth = s.width"
      >
        <span class="max-w-full truncate">{{ s.label }}</span>
        <span class="font-mono text-[10px] text-muted">{{ s.width }}</span>
      </UButton>
    </div>

    <!-- The ruler: the simulated container width, with a dot per breakpoint point -->
    <div
      ref="rulerRef"
      class="relative select-none"
    >
      <div class="relative h-10">
        <UButton
          v-for="d in dots"
          :key="d.p"
          variant="link"
          :color="d.active ? 'primary' : 'neutral'"
          class="absolute bottom-0 z-20 flex size-8 min-h-8 min-w-8 -translate-x-1/2 flex-col items-center justify-end gap-0.5 p-0"
          :style="{ left: d.left + '%' }"
          :aria-current="d.active ? 'true' : undefined"
          data-testid="bp-point"
          :data-point="d.p"
          @click="goToPoint(d.p)"
        >
          <span
            v-if="d.showLabel"
            class="font-mono text-[10px] leading-none"
            :class="d.active ? 'text-primary' : 'text-muted'"
            aria-hidden="true"
            data-testid="bp-point-label"
          >{{ d.p }}</span>
          <span
            class="size-2.5 rounded-full"
            :class="d.active ? 'bg-primary ring-2 ring-primary/30' : 'bg-inverted/60'"
            aria-hidden="true"
          />
          <span class="sr-only">{{ t('layout.editor.pointAt', { width: d.p }) }}</span>
        </UButton>
      </div>
      <div
        class="relative h-9"
        @pointerdown.capture="onSliderPointerDown"
      >
        <!-- The slider's track, drawn here so the green part sits on it, behind the handle.
             USlider's own track and fill are transparent (SLIDER_UI); same height (md: 8px) and centre. -->
        <div
          class="pointer-events-none absolute inset-x-0 top-1/2 h-[8px] -translate-y-1/2 overflow-hidden rounded-full bg-accented"
          aria-hidden="true"
        >
          <div
            class="absolute inset-y-0 rounded-full bg-primary"
            :style="rangeStyle"
            data-testid="bp-range"
          />
        </div>
        <USlider
          :model-value="simWidth"
          :min="MIN"
          :max="MAX"
          :step="1"
          :ui="SLIDER_UI"
          :aria-label="t('layout.editor.containerWidth')"
          class="absolute inset-x-0 top-1/2 z-10 w-full -translate-y-1/2"
          @update:model-value="onSlider"
        />
      </div>
    </div>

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
        @pointerdown.capture="onFramePointerDown"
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
        <div class="flex flex-wrap items-center gap-2">
          <span
            class="text-xs text-muted"
            data-testid="bp-panel-text"
          >{{ panelText }}</span>
          <div
            v-if="pointHere != null"
            class="ml-auto flex items-center gap-2"
          >
            <!-- runtime-cost-ok: inputKey bumps only when a typed value did not move the point; the field must remount to show the point again -->
            <UInputNumber
              :key="inputKey"
              :model-value="pointHere"
              :min="320"
              :max="959"
              :step="1"
              size="xs"
              class="w-28"
              :aria-label="t('layout.editor.pointWidth')"
              data-testid="bp-point-width"
              @update:model-value="onMovePoint"
            />
            <UButton
              icon="i-lucide-trash-2"
              :label="t('layout.editor.removePoint')"
              size="xs"
              color="neutral"
              variant="ghost"
              data-testid="bp-remove-point"
              @click="onRemovePoint"
            />
          </div>
        </div>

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
