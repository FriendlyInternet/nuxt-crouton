<script setup lang="ts">
import type { RunTokensWeek } from '~/composables/useLoopData'
import { compactTokens, notMeasuredLine, runTokensView, weekLine } from '~/utils/runTokens'

const props = defineProps<{ weeks: RunTokensWeek[] }>()

const view = computed(() => runTokensView(props.weeks ?? []))
const missing = computed(() => notMeasuredLine(view.value.notMeasured))
</script>

<template>
  <p v-if="!view.week" class="text-sm text-muted">No full week yet.</p>
  <div v-else class="space-y-3">
    <p class="text-sm text-muted">{{ weekLine(view.week) }}</p>

    <ul class="divide-y divide-default text-sm">
      <li
        v-for="row in view.rows"
        :key="row.stage"
        class="grid grid-cols-[1fr_3.5em] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[13em_1fr_3.5em_5em]"
      >
        <span class="col-span-2 sm:col-span-1">{{ row.label }}</span>
        <UProgress
          :model-value="row.pct"
          :max="100"
          size="sm"
          :get-value-label="() => `${row.label}: a typical run used ${compactTokens(row.median)} tokens`"
          :get-value-text="() => `${compactTokens(row.median)} tokens, ${row.withTokens} runs`"
        />
        <span class="text-right font-semibold">{{ compactTokens(row.median) }}</span>
        <span class="text-xs text-muted sm:text-right sm:text-sm">{{ row.withTokens }} runs</span>
      </li>
    </ul>

    <p v-if="missing" class="text-sm">{{ missing }}</p>
    <p class="text-xs text-muted">
      A typical run: half used more, half used less.<template v-if="view.readAgainPct !== null"> About {{ view.readAgainPct }}% of all tokens is text the model read again at every step.</template>
    </p>
  </div>
</template>
