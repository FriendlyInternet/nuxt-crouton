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
  Object.fromEntries(tokenizers.value.map(t => [t, { name: t === 'heuristic' ? 'heuristic tokenizer (dashed)' : `${t} tokenizer`, color: TOKENIZER_COLORS[t] }]))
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
  if (d == null) return `first ${head.value?.tokenizer} point — no comparable previous`
  return d === 0 ? 'no change' : `${k(Math.abs(d))} vs previous ${head.value!.tokenizer} point`
})
const deltaClass = computed(() => (head.value?.delta == null || head.value.delta === 0 ? 'text-muted' : head.value.delta > 0 ? 'text-error' : 'text-success'))
const gaps = computed(() => idleStretches(rows.value, tokenizers.value))
const description = computed(() => describeTrend(props.history))
</script>

<template>
  <div class="min-w-0 space-y-2">
    <div class="flex flex-wrap items-baseline gap-3">
      <p class="text-2xl font-semibold">
        {{ head ? k(head.tokens) : '—' }} <span class="text-sm font-normal text-muted">tok</span>
      </p>
      <p
        v-if="head"
        class="flex flex-wrap items-baseline gap-2 text-sm"
      >
        <span :style="{ color: TOKENIZER_COLORS[head.tokenizer] }">{{ head.tokenizer }}</span>
        <span :class="deltaClass"><span aria-hidden="true">{{ deltaGlyph }}</span> {{ deltaText }}</span>
      </p>
    </div>
    <ClientOnly>
      <div
        v-if="rows.length >= 2"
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
        />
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
      >no records {{ shortDate(g.from) }} → {{ shortDate(g.to) }} ({{ g.weeks }} weeks, no merges)</span>
    </p>
    <p class="text-xs text-muted">
      x axis = calendar weeks · one point per week (latest merge that week) · one line per tokenizer
    </p>
  </div>
</template>
