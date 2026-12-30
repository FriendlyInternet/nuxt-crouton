<script setup lang="ts">
// One line saying when GitHub was last read (#5736), at the top of the map and the inbox (through
// components/GithubNotes.vue, #6028) and of every dashboard tab. `readAt` undefined = the first load is still pending → nothing shown.
// Rule: utils/read-at.ts `readAtLine`. Re-computes every 30 s while the page is visible.
import type { ReadAtRecord } from '~~/shared/read-at'
import { readAtLine } from '~/utils/read-at'

const props = defineProps<{ readAt: ReadAtRecord | null | undefined }>()

const now = ref(new Date())
const visibility = useDocumentVisibility()
useIntervalFn(() => {
  if (visibility.value === 'visible') now.value = new Date()
}, 30_000)
watch(visibility, (v) => {
  if (v === 'visible') now.value = new Date()
})

const line = computed(() => (props.readAt === undefined ? null : readAtLine(props.readAt, now.value)))
</script>

<template>
  <template v-if="line">
    <UAlert
      v-if="line.tone === 'warning'"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="line.text"
      :description="line.problems ?? undefined"
    />
    <div v-else>
      <p class="text-xs text-muted">{{ line.text }}</p>
      <p v-if="line.problems" class="text-xs text-dimmed">{{ line.problems }}</p>
    </div>
  </template>
</template>
