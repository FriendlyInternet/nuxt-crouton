<script setup lang="ts">
import type { Accountability } from '~/composables/useLoopData'
import { caughtRows } from '~/utils/reviews'

const props = defineProps<{ board: Accountability }>()

const groups = computed(() => {
  const { serious, cleanups } = caughtRows(props.board?.gates ?? [], props.board?.qualityGates ?? [])
  return [
    { title: 'PRs with a serious problem', rows: serious },
    { title: 'PRs with clean-ups', rows: cleanups }
  ]
})
</script>

<template>
  <div class="rc">
    <table class="rc__table">
      <thead>
        <tr><th>Reviewer</th><th class="num">PRs</th></tr>
      </thead>
      <tbody v-for="g in groups" :key="g.title">
        <tr class="rc__group"><th colspan="2" scope="colgroup">{{ g.title }}</th></tr>
        <tr v-for="r in g.rows" :key="r.label">
          <td class="rc__name">{{ r.label }}</td>
          <td class="num">{{ r.prs }}</td>
        </tr>
        <tr v-if="!g.rows.length"><td colspan="2" class="rc__empty">None yet.</td></tr>
      </tbody>
    </table>
    <p class="rc__note">Counted once per PR, when that PR is merged.</p>
  </div>
</template>

<style scoped>
.rc__table { width: 100%; border-collapse: collapse; }
th { text-align: left; color: #44515f; font-weight: 500; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; padding: 6px 8px; border-bottom: 1px solid #2a2a2a; }
.rc__group th { color: var(--ko-text-label); letter-spacing: .04em; text-transform: none; font-size: 11px; padding-top: 12px; }
td { padding: 7px 8px; border-bottom: 1px solid #1c1c1c; font-family: var(--mono); font-size: 12px; color: var(--ko-text-muted); }
.rc__name { font-family: var(--sans); color: var(--ko-text-light); }
.rc__empty { font-family: var(--sans); color: var(--ko-text-label); }
.num { text-align: right; }
.rc__note { margin: 10px 0 0; font-size: 10.5px; color: var(--ko-text-label); }
</style>
