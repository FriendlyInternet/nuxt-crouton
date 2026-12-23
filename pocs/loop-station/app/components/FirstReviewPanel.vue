<script setup lang="ts">
import type { WeeklyFirstReview } from '~/composables/useLoopData'
import { firstReviewView, weekLabel } from '~/utils/reviews'

const props = defineProps<{ weeks: WeeklyFirstReview[] }>()

const view = computed(() => firstReviewView(props.weeks ?? []))
</script>

<template>
  <div class="frp">
    <p v-if="!view.latest" class="frp__empty">No full week yet.</p>
    <template v-else>
      <div class="frp__big">
        <template v-if="view.latest.pct !== null">
          <span class="frp__pct">{{ view.latest.pct }}%</span>
          <span class="frp__sub">{{ view.latest.approved }} of {{ view.latest.reviewed }} PRs · {{ weekLabel(view.latest.from) }}</span>
        </template>
        <template v-else>
          <span class="frp__none">no PRs reviewed</span>
          <span class="frp__sub">{{ weekLabel(view.latest.from) }}</span>
        </template>
      </div>

      <ul class="frp__rows">
        <li v-for="r in view.rows" :key="r.from" class="frp__row">
          <span class="frp__lbl">{{ weekLabel(r.from) }}</span>
          <template v-if="r.pct !== null">
            <span
              class="frp__track"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="r.pct"
              :aria-label="`${weekLabel(r.from)}: ${r.pct}% approved at the first build review`"
              :aria-valuetext="`${r.approved} of ${r.reviewed} PRs`"
            ><span class="frp__bar" :style="{ width: `${r.pct}%` }" /></span>
            <span class="frp__val">{{ r.pct }}%</span>
            <span class="frp__count">{{ r.approved }} of {{ r.reviewed }}</span>
          </template>
          <span v-else class="frp__nopr">no PRs reviewed</span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.frp { container-type: inline-size; }
.frp__empty { color: var(--ko-text-label); font-size: 12px; margin: 0; }
.frp__big { display: flex; flex-direction: column; gap: 4px; margin-bottom: 14px; }
.frp__pct { font-family: var(--mono); font-size: 40px; font-weight: 600; line-height: 1; color: var(--ko-text-light); }
.frp__none { font-family: var(--mono); font-size: 18px; color: var(--ko-text-light); }
.frp__sub { font-size: 11.5px; color: var(--ko-text-label); }
.frp__rows { list-style: none; margin: 0; padding: 0; }
.frp__row {
  display: grid;
  grid-template-columns: 8.5em 1fr 3em 6em;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid #1c1c1c;
  font-size: 12px;
}
.frp__lbl { color: var(--ko-text-light); white-space: nowrap; }
.frp__track { height: 6px; border-radius: 3px; background: #1c1c1c; overflow: hidden; }
.frp__bar { display: block; height: 100%; background: var(--ko-accent-orange); border-radius: 3px; }
.frp__val { font-family: var(--mono); color: var(--ko-text-light); text-align: right; }
.frp__count { font-family: var(--mono); color: var(--ko-text-muted); text-align: right; white-space: nowrap; }
.frp__nopr { grid-column: 2 / -1; color: var(--ko-text-label); }
@container (max-width: 340px) {
  .frp__row { grid-template-columns: 7.5em 1fr 3em; }
  .frp__count { grid-column: 2 / -1; text-align: left; font-size: 11px; }
}
</style>
