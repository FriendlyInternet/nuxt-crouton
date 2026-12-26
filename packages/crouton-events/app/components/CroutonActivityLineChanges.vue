<script setup lang="ts">
/**
 * One timeline line's changes (#5798): the labels on one row, separated by « · », each
 * with its language badge, and each change's `detail` on its own line under the row.
 * Used by `CroutonActivityTimeline` when its `line-changes` prop gives changes for a line.
 *
 * @example
 * <CroutonActivityLineChanges :changes="[{ label: 'Titre', locale: 'fr', detail: '« a » → « b »' }]" />
 */
import type { ActivityLineChange } from '../types/events'

const props = defineProps<{
  /** The changes to name, in display order */
  changes: ActivityLineChange[]
}>()

const rows = computed(() => props.changes.map((change, i) => ({
  key: i,
  label: change.label,
  badge: change.locale?.toUpperCase(),
  separated: i > 0
})))
const details = computed(() => props.changes.map(change => change.detail).filter(Boolean))
</script>

<template>
  <span class="block" data-line-changes>
    <span class="inline-flex flex-wrap items-center gap-1">
      <template v-for="row in rows" :key="row.key">
        <span v-if="row.separated" aria-hidden="true">·</span>
        <span data-change-label>{{ row.label }}</span>
        <UBadge
          v-if="row.badge"
          :label="row.badge"
          size="xs"
          variant="subtle"
          color="neutral"
          data-locale-badge
        />
      </template>
    </span>
    <span
      v-for="(detail, i) in details"
      :key="i"
      class="block text-xs text-muted break-all"
      data-change-detail
    >{{ detail }}</span>
  </span>
</template>
