<script setup lang="ts">
/**
 * CroutonLayoutWidthSlider (#5642) — the layout editor's width ruler: an even row of four
 * shortcut buttons (Narrow 479 · Medium 719 · Wide 959 · Extra wide 960, the widest width
 * of each size), a dot per breakpoint point with its number (tap = go there), and the
 * slider (320–1600) with the green part where a change counts (`range`). While the slider
 * is dragged with a pointer below 960 it sticks to a point within 8 px.
 *
 * `v-model:width`; the points, the point here and the range come from `useLayoutWidthEdit`.
 * Two root elements (the shortcut row and the ruler), so the host's own gap spaces them.
 */
import { computed, ref } from 'vue'
import { useElementSize, useEventListener } from '@vueuse/core'
import { snapTier } from '../utils/layout-responsive'
import { WIDTH_BASE as BASE, WIDTH_MAX as MAX, WIDTH_MIN as MIN, clampWidth } from '../composables/useLayoutWidthEdit'

const props = defineProps<{
  width: number
  /** The breakpoint points, ascending. */
  points: number[]
  /** The point the slider is on, or null. */
  pointHere: number | null
  /** The part of the slider where a change counts now (green). */
  range: { from: number, to: number }
}>()
const emit = defineEmits<{ 'update:width': [width: number] }>()

const { t } = useT()

/** Within this many px of a point a pointer drag of the slider lands on the point. */
const STICK = 8
/** Narrower than this (in screen px) two point numbers overlap. */
const LABEL_PX = 30

/** The slider is being dragged with a finger or mouse — the only time it sticks to a point. */
let sliderPointer = false
function onSliderPointerDown() {
  sliderPointer = true
}
function endPointer() {
  sliderPointer = false
}
const win = typeof window !== 'undefined' ? window : null
useEventListener(win, 'pointerup', endPointer)
useEventListener(win, 'pointercancel', endPointer)

/** The slider, from the slider itself: below 960 a pointer drag sticks to a point within 8 px. */
function onSlider(value: number | number[] | undefined) {
  const v = Array.isArray(value) ? value[0] : value
  if (v == null) return
  let w = clampWidth(v)
  if (sliderPointer && w < BASE) {
    const near = props.points
      .filter(p => Math.abs(p - w) <= STICK)
      .sort((a, b) => Math.abs(a - w) - Math.abs(b - w))[0]
    if (near != null) w = near
  }
  emit('update:width', w)
}

// The four shortcut buttons: each puts the slider at the widest width of its size, so a
// change there counts for the whole size. No dots, no hints — they show their width.
const SHORTCUTS = computed(() => [
  { tier: 0, width: 479, label: t('layout.editor.sizes.narrow') },
  { tier: 480, width: 719, label: t('layout.editor.sizes.medium') },
  { tier: 720, width: 959, label: t('layout.editor.sizes.wide') },
  { tier: 960, width: 960, label: t('layout.editor.sizes.extraWide') },
])
const tierHere = computed(() => snapTier(props.width))

/** Where a width sits on the slider, in percent. */
const pct = (w: number) => ((Math.min(MAX, Math.max(MIN, w)) - MIN) / (MAX - MIN)) * 100
const rulerRef = ref<HTMLElement | null>(null)
const { width: rulerW } = useElementSize(rulerRef)
/** One dot per point; its number shows unless it would overlap a neighbour's (the active one always shows). */
const dots = computed(() => props.points.map((p, i, all) => {
  const gap = (q: number | undefined) => (q == null ? Infinity : (Math.abs(p - q) / (MAX - MIN)) * rulerW.value)
  const roomy = Math.min(gap(all[i - 1]), gap(all[i + 1])) >= LABEL_PX
  const active = p === props.pointHere
  return { p, left: pct(p), active, showLabel: active || roomy }
}))
/** USlider draws no track or fill of its own: the green shows only where a change counts (`range`). */
const SLIDER_UI = { track: 'bg-transparent', range: 'bg-transparent' }
const rangeStyle = computed(() => ({ left: `${pct(props.range.from)}%`, width: `${Math.max(0, pct(props.range.to) - pct(props.range.from))}%` }))

/** Tap a dot or a shortcut: go to that width. */
function goTo(w: number) {
  emit('update:width', w)
}
</script>

<template>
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
      @click="goTo(s.width)"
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
        @click="goTo(d.p)"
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
        :model-value="width"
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
</template>
