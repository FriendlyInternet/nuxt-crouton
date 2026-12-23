<script setup lang="ts">
import type { WeeklyFirstReview } from '~/composables/useLoopData'
import { firstReviewView, weekLabel } from '~/utils/reviews'

const props = defineProps<{ weeks: WeeklyFirstReview[] }>()

const view = computed(() => firstReviewView(props.weeks ?? []))
</script>

<template>
  <p v-if="!view.latest" class="text-sm text-muted">No full week yet.</p>
  <div v-else class="space-y-4">
    <p class="flex flex-col gap-1">
      <template v-if="view.latest.pct !== null">
        <span class="text-3xl font-semibold">{{ view.latest.pct }}%</span>
        <span class="text-sm text-muted">{{ view.latest.approved }} of {{ view.latest.reviewed }} PRs · {{ weekLabel(view.latest.from) }}</span>
      </template>
      <template v-else>
        <span class="text-lg font-semibold">no PRs reviewed</span>
        <span class="text-sm text-muted">{{ weekLabel(view.latest.from) }}</span>
      </template>
    </p>

    <ul class="divide-y divide-default text-sm">
      <li v-for="r in view.rows" :key="r.from" class="grid grid-cols-[8.5em_1fr_3em] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[8.5em_1fr_3em_6em]">
        <span class="whitespace-nowrap">{{ weekLabel(r.from) }}</span>
        <template v-if="r.pct !== null">
          <UProgress
            :model-value="r.pct"
            :max="100"
            size="sm"
            :get-value-label="() => `${weekLabel(r.from)}: ${r.pct}% approved at the first build review`"
            :get-value-text="() => `${r.approved} of ${r.reviewed} PRs`"
          />
          <span class="text-right">{{ r.pct }}%</span>
          <span class="col-start-2 text-xs text-muted sm:col-start-auto sm:text-right sm:text-sm">{{ r.approved }} of {{ r.reviewed }}</span>
        </template>
        <span v-else class="col-span-2 text-muted sm:col-span-3">no PRs reviewed</span>
      </li>
    </ul>
  </div>
</template>
