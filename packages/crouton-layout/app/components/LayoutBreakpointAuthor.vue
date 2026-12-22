<script setup lang="ts">
/**
 * CroutonLayoutBreakpointAuthor — the Breakpoints zoom level (L3) of the Crouton
 * Builder (WS5, #874). Author responsiveness *by demonstration*, in the four layout
 * sizes (#4853):
 *
 *  1. Drag the width slider (320–1600) — or click one of the four size buttons in the
 *     even row above it (Narrow <480 · Medium ≥480 · Wide ≥720 · Extra wide ≥960) —
 *     and the scaled frame previews the
 *     layout at exactly that container width, drawn the way the published page draws
 *     it (`prepareTiers(tree)`, folds as side tabs).
 *  2. Collapse a pane or drag a splitter: the change lands on the checkpoint at the
 *     mark at or left of the slider (`snapTier`), written onto `snapBreakpoints(tree)`
 *     — one checkpoint per mark, so an old free-width checkpoint snaps on first edit.
 *     Opening a layout emits nothing.
 *  3. Remove checkpoint drops the checkpoint at that same mark.
 *
 * The frame's blocks are inert (#5468): a tap on block content does nothing; the size
 * buttons, slider, splitter handles, fold tabs and the per-block list stay live.
 *
 * The widget-variant and collapse-motion pickers are hidden until 1b; saved values stay
 * in the data and are copied through on every edit.
 *
 * All edits are pure `layout-responsive` transforms over a `v-model`'d `LayoutTree`;
 * this component is just the surface. Its own texts come from `i18n/locales` under
 * `layout.editor`; block rows show the registry `name` (not translated), not the id.
 */
import { computed, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { LayoutTree, LayoutCollapseStyle } from '@fyit/crouton-core/app/types/layout'
import {
  resolveLayoutAtWidth,
  listBlocks,
  patchBreakpoint,
  removeBreakpoint,
  snapBreakpoints,
  prepareTiers,
  snapTier,
  LAYOUT_TIERS,
} from '../utils/layout-responsive'
import { applySizes, type NodePath } from '../utils/layout-edit'

const props = defineProps<{
  modelValue: LayoutTree
  /**
   * Seed the ruler at a specific width instead of the viewport default — so a host that opens the
   * author FROM a card of a known width (the builder's focus-edit / per-element-resize, #983) starts
   * on that card's width, not 390/1280. Clamped to the ruler range. One-time seed (the author mounts
   * fresh per edit); omit for the mobile-first-on-phone / desktop-first-on-wide default.
   */
  initialWidth?: number
}>()
const emit = defineEmits<{ 'update:modelValue': [tree: LayoutTree] }>()

const { t } = useT()
const { getBlock } = useCroutonLayoutBlocks()

const tree = computed(() => props.modelValue)
function update(next: LayoutTree) {
  emit('update:modelValue', next)
}

// --- the ruler -------------------------------------------------------------
const MIN = 320
const MAX = 1600
// Start at `initialWidth` (a host opening from a known card width) if given, else the viewport's own
// size so authoring is mobile-first on a phone (you land on the phone checkpoint) and desktop-first on
// a wide screen. Clamped to the ruler range.
const clampW = (w: number) => Math.min(MAX, Math.max(MIN, Math.round(w)))
const simWidth = ref(
  props.initialWidth != null
    ? clampW(props.initialWidth)
    : (import.meta.client ? clampW(window.innerWidth < 560 ? 390 : 1280) : 1280),
)

// The four layout sizes (#4853): an even row of buttons above the slider. Narrow's
// checkpoint is `minWidth: 0`, below the slider's MIN, so clicking it jumps to MIN.
const TIER_NAMES = computed<Record<number, string>>(() => ({
  0: t('layout.editor.sizes.narrow'),
  480: t('layout.editor.sizes.medium'),
  720: t('layout.editor.sizes.wide'),
  960: t('layout.editor.sizes.extraWide'),
}))
const TIER_MARKS = computed(() => [0, ...LAYOUT_TIERS].map(tier => ({
  tier,
  label: TIER_NAMES.value[tier]!,
  hint: tier === 0 ? '<480' : `≥${tier}`,
})))

const pct = (w: number) => ((w - MIN) / (MAX - MIN)) * 100

/** One checkpoint per mark — every write and lookup goes through this (#4853). */
const snapped = computed(() => snapBreakpoints(tree.value))
/** What the published page draws — for display only, never emitted. */
const prepared = computed(() => prepareTiers(tree.value))
/** The mark at or left of the slider: the checkpoint edits and Remove go to. */
const tierHere = computed(() => snapTier(simWidth.value))
/** The frame's tree: in-place collapse styles stripped, so folds show as side tabs (as published). */
const frameTree = computed<LayoutTree>(() => ({
  ...prepared.value,
  ...(prepared.value.breakpoints
    ? { breakpoints: prepared.value.breakpoints.map(({ collapseStyle: _c, ...bp }) => bp) }
    : {}),
}))

const breakpoints = computed(() => (snapped.value.breakpoints ?? []).slice().sort((a, b) => a.minWidth - b.minWidth))

const resolved = computed(() => resolveLayoutAtWidth(prepared.value, simWidth.value))
/** The checkpoint we're editing = the largest one active at the current width. */
const activeMin = computed(() => resolved.value.activeBreakpoint)
const hasCheckpointHere = computed(() => breakpoints.value.some(b => b.minWidth === tierHere.value))
const tierLabel = computed(() => TIER_NAMES.value[tierHere.value]!)
/** The `{size}` in the overrides heading: "Wide ≥720px" (Narrow has no lower bound). */
const sizeText = computed(() => tierHere.value === 0 ? tierLabel.value : `${tierLabel.value} ≥${tierHere.value}px`)

const blocks = computed(() => listBlocks(resolved.value.root))

// Where folded blocks open (#5015) — one setting for the whole layout, at every size.
// "Inside" removes the key, so a round trip with no change emits the original tree.
const foldedOpenItems = computed(() => [
  { label: t('layout.editor.foldedOpenLayout'), value: 'layout' },
  { label: t('layout.editor.foldedOpenPage'), value: 'page' },
])
const foldedOpenValue = computed(() => (tree.value.foldedOpen === 'page' ? 'page' : 'layout'))
function setFoldedOpen(value: string | number) {
  if (value === foldedOpenValue.value) return
  if (value === 'page') return update({ ...tree.value, foldedOpen: 'page' })
  const { foldedOpen: _f, ...rest } = tree.value
  update(rest)
}

function dropCheckpoint(minWidth: number) {
  armedDelete.value = null
  update(removeBreakpoint(snapped.value, minWidth))
}

// Author BY DEMONSTRATION: changing anything at the current width auto-creates (or
// updates) the checkpoint at the mark at or left of the slider (#4853), snapshotting the
// resolved state with the change applied — no separate "Add breakpoint" step. The snapshot preserves whatever is already
// resolved at this width (inherited collapses / variants) so a single toggle doesn't
// silently drop the others.
function authorHere(patch: { collapsed?: string[], variants?: Record<string, string>, collapseStyle?: LayoutCollapseStyle }) {
  const collapseStyle = patch.collapseStyle ?? resolved.value.collapseStyle
  update(patchBreakpoint(snapped.value, tierHere.value, {
    collapsed: patch.collapsed ?? [...resolved.value.collapsed],
    variants: patch.variants ?? { ...resolved.value.variants },
    ...(collapseStyle !== undefined ? { collapseStyle } : {}),
  }))
}

function onToggleCollapse(blockId: string) {
  const current = resolved.value.collapsed
  const collapsed = current.includes(blockId) ? current.filter(id => id !== blockId) : [...current, blockId]
  authorHere({ collapsed })
}
function isCollapsed(blockId: string) {
  return resolved.value.collapsed.includes(blockId)
}
function onExpand(blockId: string) {
  // Tapping a gutter tab / handle un-collapses it (authoring a checkpoint here).
  onToggleCollapse(blockId)
}

// Changing the SIMULATED WIDTH (slider / size mark / checkpoint marker) reflows the reka splitter, which
// re-emits `layoutChange` for the width-driven re-proportion — NOT a user drag. Without a
// guard that authors a spurious checkpoint at every width you scrub past (the ruler fills
// with dots). So suppress the auto-breakpoint for a short window after any width change:
// sliding NAVIGATES widths; only a real change (splitter drag / collapse / variant) authors
// one. (Restores the POC shell's `suppressResize` guard, dropped in the #874 extraction.)
const RESIZE_SUPPRESS_MS = 400
// Seed the window so the FIRST splitter reflow on mount (reka emits one for the initial
// proportioning) doesn't author a checkpoint at the seed width either.
let suppressResizeUntil = (import.meta.client ? Date.now() : 0) + 600

// Author BY DEMONSTRATION, continued: dragging a splitter at the current width is *also*
// a change — it authors a breakpoint here whose `root` override locks the new pane sizes
// in from this width up (#874 follow-up). The renderer hands us the resized split's path
// within the resolved root; we apply the sizes onto our own (structurally identical)
// resolve and snapshot the whole resolved state, exactly like authorHere().
function onResize(path: NodePath, sizes: number[]) {
  // Ignore reflow-induced resizes that ride a width change (see suppressResizeUntil).
  if (Date.now() < suppressResizeUntil) return
  update(patchBreakpoint(snapped.value, tierHere.value, {
    root: applySizes(resolved.value.root, path, sizes),
    collapsed: [...resolved.value.collapsed],
    variants: { ...resolved.value.variants },
    ...(resolved.value.collapseStyle !== undefined ? { collapseStyle: resolved.value.collapseStyle } : {}),
  }))
}

// --- click-to-delete a checkpoint marker (arm → red ✕ → confirm) ------------
const armedDelete = ref<number | null>(null)
function onMarkerClick(minWidth: number) {
  if (armedDelete.value === minWidth) {
    dropCheckpoint(minWidth) // second click on the armed ✕ removes it
    return
  }
  simWidth.value = Math.max(minWidth, MIN) // jump to it (Narrow's 0 → the slider's left edge)…
  armedDelete.value = minWidth // …and arm it (shows a red ✕)
}
// Dragging the ruler away from an armed marker disarms it; and open a window in which the
// splitter's width-driven reflow does NOT author a checkpoint (see onResize / suppressResizeUntil).
watch(simWidth, () => {
  if (armedDelete.value !== null && armedDelete.value !== tierHere.value) armedDelete.value = null
  suppressResizeUntil = Date.now() + RESIZE_SUPPRESS_MS
})

// --- the scaled device frame ----------------------------------------------
const stageRef = ref<HTMLElement | null>(null)
const { width: stageW } = useElementSize(stageRef)
const frameScale = computed(() => {
  const avail = Math.max(stageW.value - 32, 240)
  return Math.min(1, avail / simWidth.value)
})
</script>

<template>
  <div class="flex h-full w-full flex-col gap-3 p-4">
    <!-- Width readout -->
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-xs uppercase tracking-widest text-muted">{{ t('layout.editor.responsive') }}</span>
      <span class="ml-auto font-mono text-xs text-muted">{{ simWidth }}px</span>
    </div>

    <!-- The four layout sizes: static marks; a click jumps the slider there -->
    <div class="grid grid-cols-4 gap-1 select-none">
      <UButton
        v-for="m in TIER_MARKS"
        :key="m.tier"
        size="xs"
        :variant="m.tier === tierHere ? 'soft' : 'ghost'"
        :color="m.tier === tierHere ? 'primary' : 'neutral'"
        block
        class="min-w-0 flex-col gap-0 leading-tight"
        :title="m.label"
        @click="simWidth = Math.max(m.tier, MIN)"
      >
        <span class="max-w-full truncate">{{ m.label }}</span>
        <span class="font-mono text-[10px] text-muted">{{ m.hint }}</span>
      </UButton>
    </div>

    <!-- The ruler: a min-width track with authored checkpoints (each locks upward) -->
    <div class="relative h-9 select-none">
      <USlider
        v-model="simWidth"
        :min="MIN"
        :max="MAX"
        :step="1"
        :aria-label="t('layout.editor.containerWidth')"
        class="absolute inset-x-0 top-1/2 z-10 w-full -translate-y-1/2"
      />
      <!-- "locks upward" fill from the active checkpoint to the handle -->
      <div
        v-if="activeMin !== null"
        class="pointer-events-none absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary/30"
        :style="{ left: pct(Math.max(activeMin, MIN)) + '%', width: Math.max(0, pct(simWidth) - pct(Math.max(activeMin, MIN))) + '%' }"
      />
      <button
        v-for="bp in breakpoints"
        :key="bp.minWidth"
        type="button"
        class="absolute top-0 z-20 flex -translate-x-1/2 flex-col items-center"
        :style="{ left: pct(Math.max(bp.minWidth, MIN)) + '%' }"
        :title="armedDelete === bp.minWidth ? t('layout.editor.confirmDelete', { px: bp.minWidth }) : t('layout.editor.jumpTo', { px: bp.minWidth })"
        @click="onMarkerClick(bp.minWidth)"
      >
        <UIcon
          v-if="armedDelete === bp.minWidth"
          name="i-lucide-circle-x"
          class="size-3.5 text-error"
        />
        <span
          v-else
          class="size-2.5 rounded-full border-2 border-elevated transition-transform hover:scale-125"
          :class="bp.minWidth === activeMin ? 'bg-primary' : 'bg-muted'"
        />
        <span
          class="mt-0.5 font-mono text-[9px]"
          :class="armedDelete === bp.minWidth ? 'text-error' : 'text-muted'"
        >{{ bp.minWidth }}</span>
      </button>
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
      class="grid min-h-0 flex-1 place-items-start justify-center overflow-hidden rounded-xl border border-dashed border-default bg-muted/30 p-4"
    >
      <div
        class="overflow-hidden rounded-2xl border border-default bg-default shadow-xl transition-all"
        :style="{ width: simWidth + 'px', height: '520px', transform: `scale(${frameScale})`, transformOrigin: 'top center' }"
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

    <!-- Per-block overrides — changing anything authors a breakpoint at the current width -->
    <div class="rounded-xl border border-default bg-elevated/50 p-3">
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <span class="text-xs uppercase tracking-widest text-muted">
            <template v-if="hasCheckpointHere">{{ t('layout.editor.overridesAt', { size: sizeText }) }}</template>
            <template v-else>{{ t('layout.editor.editingAt', { size: sizeText }) }}</template>
          </span>
          <UButton
            v-if="hasCheckpointHere"
            icon="i-lucide-trash-2"
            :label="t('layout.editor.removeCheckpoint')"
            size="xs"
            color="error"
            variant="ghost"
            class="ml-auto"
            @click="dropCheckpoint(tierHere)"
          />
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
