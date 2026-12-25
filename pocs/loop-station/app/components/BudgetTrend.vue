<script setup lang="ts">
import type { HistoryRecord } from '../composables/useLoopData'
import { weeklyRows, latestDelta, idleStretches, describeTrend, shortDate, TOKENIZER_COLORS, type WeeklyRow } from '../utils/trend'

const props = defineProps<{ history: HistoryRecord[] }>()

// One row per ISO week (x axis ∝ time, so an idle stretch is an empty stretch) and
// one series per tokenizer (the Anthropic count and the heuristic are ~25% apart —
// one line put a fake ±4k step wherever the ruler changed) — #2389. Series differ
// by dash pattern as well as colour, so they can be told apart without colour.
const rows = computed<WeeklyRow[]>(() => weeklyRows(props.history))
const tokenizers = computed(() => Object.keys(TOKENIZER_COLORS).filter(t => rows.value.some(r => r[t] !== undefined)))
const categories = computed(() =>
  Object.fromEntries(tokenizers.value.map(t => [t, { name: t === 'heuristic' ? 'estimated (dashed)' : t === 'anthropic' ? 'counted' : t, color: TOKENIZER_COLORS[t] }]))
)
const dashes = computed(() => tokenizers.value.map(t => (t === 'heuristic' ? [6, 4] : [])))
const xFormatter = (i: number) => (rows.value[i] ? shortDate(rows.value[i]!.week) : '')
// Explicit y range over BOTH series — with gaps the library sizes the axis from the
// first series and clips the other.
const yDomain = computed<[number, number]>(() => {
  const vals = rows.value.flatMap(r => tokenizers.value.map(t => r[t]).filter((v): v is number => typeof v === 'number'))
  return [0, Math.ceil((Math.max(1000, ...vals) * 1.1) / 5000) * 5000]
})

// Headline: newest record vs the previous SAME-tokenizer record (the advisor's rule).
const head = computed(() => latestDelta(props.history))
const k = (n: number) => `${(n / 1000).toFixed(1)}k`
const deltaGlyph = computed(() => (head.value?.delta == null ? '' : head.value.delta > 0 ? '▲' : head.value.delta < 0 ? '▼' : '■'))
const deltaText = computed(() => {
  const d = head.value?.delta
  if (d == null) return 'first point — no comparable previous'
  return d === 0 ? 'no change' : `${k(Math.abs(d))} vs previous point`
})
const deltaClass = computed(() => (head.value?.delta == null || head.value.delta === 0 ? 'text-muted' : head.value.delta > 0 ? 'text-error' : 'text-success'))
const gaps = computed(() => idleStretches(rows.value, tokenizers.value))
const description = computed(() => describeTrend(props.history))

// The library popup of vue-chrts 2.2.3 shows the previously tapped point, so it is
// replaced by an empty slot; the tapped week shows as one line above the chart,
// starting with the newest week.
const picked = ref<number | null>(null)
watch(rows, () => { picked.value = null })
const crosshairConfig = {
  color: 'var(--ui-primary)',
  skipRangeCheck: true,
  hideWhenFarFromPointer: false,
  onCrosshairMove: (_x: unknown, _d: unknown, i: number | undefined) => {
    if (i !== undefined) picked.value = i
  }
}
const pickedText = computed(() => {
  const r = rows.value[picked.value ?? rows.value.length - 1]
  if (!r) return ''
  const counted = r.anthropic
  const estimated = r.heuristic
  const value = typeof counted === 'number'
    ? `${k(counted)} tokens`
    : typeof estimated === 'number' ? `${k(estimated)} tokens (estimated)` : 'no data'
  return `${shortDate(r.week)}: ${value}`
})
</script>

<template>
  <div class="min-w-0 space-y-2">
    <div class="flex flex-wrap items-baseline gap-3">
      <p class="text-2xl font-semibold">
        {{ head ? k(head.tokens) : '—' }} <span class="text-sm font-normal text-muted">tokens</span>
      </p>
      <p
        v-if="head"
        class="flex flex-wrap items-baseline gap-2 text-sm"
      >
        <span :class="deltaClass"><span aria-hidden="true">{{ deltaGlyph }}</span> {{ deltaText }}</span>
      </p>
    </div>
    <ClientOnly>
      <div
        v-if="rows.length >= 2"
        class="w-full min-w-0 space-y-1"
      >
        <p
          class="text-sm"
          aria-live="polite"
        >
          {{ pickedText }}
        </p>
        <div
          class="w-full min-w-0 overflow-hidden [--vis-legend-item-spacing:8px]"
          role="img"
          :aria-label="description"
        >
          <LineChart
            :data="rows"
            :height="160"
            :categories="categories"
            :x-formatter="xFormatter"
            :x-num-ticks="Math.min(rows.length, 6)"
            :y-domain="yDomain"
            :y-num-ticks="4"
            :line-dash-array="dashes"
            :crosshair-config="crosshairConfig"
          >
            <template #tooltip />
          </LineChart>
        </div>
      </div>
      <p
        v-else
        class="text-sm text-muted"
      >
        Only {{ rows.length }} data point{{ rows.length === 1 ? '' : 's' }} so far — the trend grows one
        point per merge that touches <code>CLAUDE.md</code> (or a file it imports) / skills / agents.
      </p>
    </ClientOnly>
    <p
      v-if="gaps.length"
      class="flex flex-wrap gap-3 text-sm text-warning"
    >
      <span
        v-for="g in gaps"
        :key="g.from"
      >No data from {{ shortDate(g.from) }} to {{ shortDate(g.to) }}</span>
    </p>
    <p class="text-xs text-muted">
      One point per week.
    </p>
  </div>
</template>
