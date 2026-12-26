<script setup lang="ts">
// Decisions tab: the decision log (one row open at a time).
// `expanded` lives on the page so the open row survives switching tabs.
// `readAt` = when GitHub was read (ReadAt.vue); a GitHub error shows in that line, not as a box.
import type { Decision } from '~/utils/dashboard'
import type { ReadAtRecord } from '~~/shared/read-at'

const props = defineProps<{ pending: boolean, decisions: Decision[], readAt?: ReadAtRecord | null }>()
const expanded = defineModel<string | null>('expanded', { default: null })
const rowKey = (d: Decision, idx: number) => `${d.epic}-${idx}`
const toggle = (key: string) => { expanded.value = expanded.value === key ? null : key }
const empty = computed(() => !props.pending && !props.decisions.length)
</script>

<template>
  <div class="space-y-5 py-4">
    <ReadAt :read-at="readAt" />
    <DashboardLoadState :pending="pending" />

    <p v-if="empty" class="text-muted">No decisions yet.</p>

    <ul v-if="decisions.length" class="divide-y divide-default rounded-lg border border-default">
      <DashboardDecisionRow
        v-for="(d, idx) in decisions"
        :key="rowKey(d, idx)"
        :decision="d"
        :open="expanded === rowKey(d, idx)"
        @toggle="toggle(rowKey(d, idx))"
      />
    </ul>
  </div>
</template>
