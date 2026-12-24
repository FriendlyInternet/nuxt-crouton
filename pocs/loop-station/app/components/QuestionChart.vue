<script setup lang="ts">
import { compactTokens, type ChartPoint } from '~/utils/questions'

// One point per saved period, oldest left, y axis from 0 (#5683). Same chart component
// as "The text every run starts with"; tapping a point shows its dates and numbers.
const props = defineProps<{ points: ChartPoint[]; pct: boolean; label: string }>()

const categories = computed(() => ({ value: { name: props.label, color: 'var(--ui-primary)' } }))
const xFormatter = (i: number) => props.points[i]?.label ?? ''
const tooltipTitle = (d: ChartPoint) => d.tooltip
// Rounded on the axis and in the tooltip (the saved share is unrounded); big numbers short.
const yFormatter = (v: number) => (props.pct ? String(Math.round(v)) : compactTokens(v))
const yDomain = computed<[number, number]>(() => {
  if (props.pct) return [0, 100]
  const max = Math.max(0, ...props.points.map(p => p.value))
  if (max <= 0) return [0, 1]
  const step = 10 ** Math.floor(Math.log10(max * 1.1))
  return [0, Math.ceil((max * 1.1) / step) * step]
})
const description = computed(() => `${props.label}: ${props.points.map(p => p.tooltip).join('; ')}`)
</script>

<template>
  <ClientOnly v-if="points.length >= 2">
    <div
      class="w-full min-w-0 overflow-hidden [--vis-tooltip-title-text-transform:none]"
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
        :tooltip-title-formatter="tooltipTitle"
        hide-legend
      />
    </div>
  </ClientOnly>
</template>
