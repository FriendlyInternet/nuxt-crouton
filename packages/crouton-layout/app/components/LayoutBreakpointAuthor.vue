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
 *  2. Collapse a pane or drag a splitter: big to small (#5560). « Extra wide » is the
 *     base; the change counts for the size at or left of the slider (`snapTier`) and
 *     the smaller sizes that had nothing of their own, per field (`editAtSize`) —
 *     never for a bigger size. Opening a layout emits nothing. One drag is one edit:
 *     every step counts from the layout as it was when the pointer went down (#5575).
 *  3. A dot on a size button marks a size with its own setting (`sizesWithOwn`);
 *     « Reset this size » (`resetSize`) makes it follow the next bigger size again.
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
import { computed, ref, toRaw, watch } from 'vue'
import { useElementSize, useEventListener } from '@vueuse/core'
import type { LayoutTree, LayoutCollapseStyle } from '@fyit/crouton-core/app/types/layout'
import {
  resolveLayoutAtWidth,
  listBlocks,
  prepareTiers,
  snapTier,
  toFourSizes,
  LAYOUT_TIERS,
} from '../utils/layout-responsive'
import { applySizes, getNode, type NodePath } from '../utils/layout-edit'
import { editAtSize, resetSize, sizesWithOwn } from '../utils/layout-sizes'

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

// Until this editor learns exact widths (8b-4), a marked tree (`exactBreakpoints`) is
// drawn and edited as a four-size copy, mark removed (#5584). Opening emits nothing.
const tree = computed(() => toFourSizes(props.modelValue))
/** Our own last emit — so a `modelValue` that is NOT it (an outside change) ends a drag (#5575). */
let lastEmitted: LayoutTree | null = null
function update(next: LayoutTree) {
  lastEmitted = next
  emit('update:modelValue', next)
}

// One drag is one edit (#5575): every splitter step during a press counts from the
// tree as it was at pointer-down, so passing a smaller size's widths mid-drag does not
// make that size "follow" and get pulled along. Without a pointer (arrow keys on a
// handle) `dragBase` is null and each step is its own edit.
let dragBase: LayoutTree | null = null
function onFramePointerDown() {
  dragBase = tree.value
}
function endDrag() {
  dragBase = null
}
const win = typeof window !== 'undefined' ? window : null
useEventListener(win, 'pointerup', endDrag)
useEventListener(win, 'pointercancel', endDrag)
// A host's v-model hands our emit back as a reactive proxy — compare raw objects,
// or every drag would end after its first step.
watch(() => props.modelValue, (v) => {
  if (toRaw(v) !== toRaw(lastEmitted)) endDrag()
})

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

/** What the published page draws — for display only, never emitted. */
const prepared = computed(() => prepareTiers(tree.value))
/** The size at or left of the slider: the size edits and Reset go to. */
const tierHere = computed(() => snapTier(simWidth.value))
/** The frame's tree: in-place collapse styles stripped, so folds show as side tabs (as published). */
const frameTree = computed<LayoutTree>(() => ({
  ...prepared.value,
  ...(prepared.value.breakpoints
    ? { breakpoints: prepared.value.breakpoints.map(({ collapseStyle: _c, ...bp }) => bp) }
    : {}),
}))

const resolved = computed(() => resolveLayoutAtWidth(prepared.value, simWidth.value))
/** The sizes that differ from the next bigger one — each gets a dot (#5560). */
const ownSizes = computed<number[]>(() => sizesWithOwn(tree.value))
const hasOwnHere = computed(() => ownSizes.value.includes(tierHere.value))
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
  endDrag()
  if (value === foldedOpenValue.value) return
  if (value === 'page') return update({ ...tree.value, foldedOpen: 'page' })
  const { foldedOpen: _f, ...rest } = tree.value
  update(rest)
}

// Author BY DEMONSTRATION, big to small (#5560): a change at the current size counts
// for this size and the smaller sizes without their own, per field — never a bigger one.
function authorHere(patch: { collapsed?: string[], variants?: Record<string, string>, collapseStyle?: LayoutCollapseStyle }) {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
  update(editAtSize(tree.value, tierHere.value, v => ({ ...v, ...defined })))
}

function onToggleCollapse(blockId: string) {
  const current = resolved.value.collapsed
  const collapsed = current.includes(blockId) ? current.filter(id => id !== blockId) : [...current, blockId]
  endDrag()
  // The splitter reflows after a fold; that is not a drag (see suppressResizeUntil).
  suppressResizeUntil = Date.now() + RESIZE_SUPPRESS_MS
  authorHere({ collapsed })
}
/** « Reset this size »: follow the next bigger size again (#5560). */
function onResetSize() {
  endDrag()
  // The splitter reflows to the reset widths; without the window it re-authors the old ones.
  suppressResizeUntil = Date.now() + RESIZE_SUPPRESS_MS
  update(resetSize(tree.value, tierHere.value))
}
function isCollapsed(blockId: string) {
  return resolved.value.collapsed.includes(blockId)
}
function onExpand(blockId: string) {
  // Tapping a gutter tab / handle un-collapses it (authoring a checkpoint here).
  onToggleCollapse(blockId)
}

// Changing the SIMULATED WIDTH (slider / size button) reflows the reka splitter, which
// re-emits `layoutChange` for the width-driven re-proportion — NOT a user drag. Without a
// guard that authors a spurious checkpoint at every width you scrub past (the ruler fills
// with dots). So suppress the auto-breakpoint for a short window after any width change:
// sliding NAVIGATES widths; only a real change (splitter drag / collapse / variant) authors
// one. (Restores the POC shell's `suppressResize` guard, dropped in the #874 extraction.)
const RESIZE_SUPPRESS_MS = 400
// Seed the window so the FIRST splitter reflow on mount (reka emits one for the initial
// proportioning) doesn't author a checkpoint at the seed width either.
let suppressResizeUntil = (import.meta.client ? Date.now() : 0) + 600

// Author BY DEMONSTRATION, continued: dragging a splitter at the current size is *also*
// a change — the new pane widths count for this size and the smaller sizes without their
// own widths (#5560). The renderer hands us the resized split's path within the resolved
// root; the view at this size is structurally identical, so the path applies there.
function onResize(path: NodePath, sizes: number[]) {
  // Ignore reflow-induced resizes that ride a width change (see suppressResizeUntil).
  if (Date.now() < suppressResizeUntil) return
  // Sizes equal to the ones shown are a reflow, not a drag: emit nothing.
  const shown = getNode(resolved.value.root, path)
  if (shown?.type === 'split' && shown.children.length === sizes.length
    && shown.children.every((c, i) => Math.abs((c.defaultSize ?? 100 / shown.children.length) - sizes[i]!) <= 0.1)) return
  update(editAtSize(dragBase ?? tree.value, tierHere.value, v => ({ ...v, root: applySizes(v.root, path, sizes) })))
}

// Changing the simulated width opens a window in which the splitter's width-driven
// reflow does NOT author anything (see onResize / suppressResizeUntil).
watch(simWidth, () => {
  endDrag()
  suppressResizeUntil = Date.now() + RESIZE_SUPPRESS_MS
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
        <span class="flex max-w-full items-center gap-1">
          <span class="truncate">{{ m.label }}</span>
          <template v-if="ownSizes.includes(m.tier)">
            <span
              class="size-1.5 shrink-0 rounded-full bg-primary"
              data-testid="size-own-dot"
              aria-hidden="true"
            />
            <span class="sr-only">{{ t('layout.editor.sizeHasOwn') }}</span>
          </template>
        </span>
        <span class="font-mono text-[10px] text-muted">{{ m.hint }}</span>
      </UButton>
    </div>

    <!-- The ruler: the simulated container width -->
    <div class="relative h-9 select-none">
      <USlider
        v-model="simWidth"
        :min="MIN"
        :max="MAX"
        :step="1"
        :aria-label="t('layout.editor.containerWidth')"
        class="absolute inset-x-0 top-1/2 z-10 w-full -translate-y-1/2"
      />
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

    <!-- Per-block settings — a change counts for this size and smaller ones without their own -->
    <div class="rounded-xl border border-default bg-elevated/50 p-3">
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <span class="text-xs uppercase tracking-widest text-muted">{{ t('layout.editor.editingAt', { size: sizeText }) }}</span>
          <UButton
            v-if="hasOwnHere"
            icon="i-lucide-rotate-ccw"
            :label="t('layout.editor.resetSize')"
            size="xs"
            color="neutral"
            variant="ghost"
            class="ml-auto"
            @click="onResetSize"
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
