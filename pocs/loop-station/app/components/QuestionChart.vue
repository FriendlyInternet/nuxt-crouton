<script setup lang="ts">
import { compactTokens, type ChartPoint } from '~/utils/questions'

// One point per saved period, oldest left, y axis from 0 (#5683). Same chart component
// as "The text every run starts with". The library popup of vue-chrts 2.2.3 shows the
// previously tapped point, so it is replaced by an empty slot; the tapped point's text
// shows as one line above the chart instead, starting with the newest point.
const props = defineProps<{ points: ChartPoint[]; pct: boolean; label: string }>()

const categories = computed(() => ({ value: { name: props.label, color: 'var(--ui-primary)' } }))
const xFormatter = (i: number) => props.points[i]?.label ?? ''
// Rounded on the axis (the saved share is unrounded); big numbers short.
const yFormatter = (v: number) => (props.pct ? String(Math.round(v)) : compactTokens(v))
const yDomain = computed<[number, number]>(() => {
  if (props.pct) return [0, 100]
  const max = Math.max(0, ...props.points.map(p => p.value))
  if (max <= 0) return [0, 1]
  const step = 10 ** Math.floor(Math.log10(max * 1.1))
  return [0, Math.ceil((max * 1.1) / step) * step]
})
const description = computed(() => `${props.label}: ${props.points.map(p => p.tooltip).join('; ')}`)

const picked = ref<number | null>(null)
watch(() => props.points, () => { picked.value = null })
const crosshairConfig = {
  color: 'var(--ui-primary)',
  skipRangeCheck: true,
  hideWhenFarFromPointer: false,
  onCrosshairMove: (_x: unknown, _d: unknown, i: number | undefined) => {
    if (i !== undefined) picked.value = i
  }
}
const pickedText = computed(() => props.points[picked.value ?? props.points.length - 1]?.tooltip ?? '')
</script>

<template>
  <ClientOnly v-if="points.length >= 2">
    <div class="w-full min-w-0 space-y-1">
      <p
        class="text-sm"
        aria-live="polite"
      >
        {{ pickedText }}
      </p>
      <div
        class="w-full min-w-0 overflow-hidden"
        role="img"
        :aria-label="description"
      >
        <LineChart
          :data="points"
          :height="120"
          :categories="categories"
          :x-formatter="xFormatter"
          :x-num-ticks="Math.min(points.length, 4)"
          :y-domain="yDomain"
          :y-num-ticks="3"
          :y-formatter="yFormatter"
          :crosshair-config="crosshairConfig"
          hide-legend
        >
          <template #tooltip />
        </LineChart>
      </div>
    </div>
  </ClientOnly>
</template>
