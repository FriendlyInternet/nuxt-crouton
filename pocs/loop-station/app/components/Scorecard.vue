<script setup lang="ts">
import type { HistoryRecord } from '~/composables/useLoopData'

const props = defineProps<{ record: HistoryRecord }>()

// Map a deterministic band to a Nuxt UI badge colour.
const bandColor = (band: string) => (band === 'green' ? 'success' : band === 'amber' ? 'warning' : 'error')
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const rows = computed(() => {
  const c = props.record.scorecard
  return [
    { key: 'length', label: 'Length', band: c.length.score, detail: `${(c.length.alwaysOnTokens / 1000).toFixed(1)}k always-on tok` },
    { key: 'redundancy', label: 'Redundancy', band: c.redundancy.score, detail: `${c.redundancy.pct}% restated` },
    { key: 'drift', label: 'Drift-risk', band: c.driftRisk.score, detail: `${c.driftRisk.pairs} kept-in-sync pair${c.driftRisk.pairs === 1 ? '' : 's'}` }
  ]
})
</script>

<template>
  <ul class="divide-y divide-default text-sm">
    <li class="flex items-center gap-2 pb-2">
      <UBadge :color="bandColor(record.scorecard.overall)" variant="subtle" size="lg" :label="capitalize(record.scorecard.overall)" />
      <span class="ms-auto text-xs text-muted">{{ record.tokenizer }}</span>
    </li>
    <li v-for="r in rows" :key="r.key" class="flex items-center gap-2 py-2">
      <span>{{ r.label }}</span>
      <span class="text-muted">{{ r.detail }}</span>
      <UBadge class="ms-auto" :color="bandColor(r.band)" variant="subtle" :label="r.band" />
    </li>
  </ul>
</template>
