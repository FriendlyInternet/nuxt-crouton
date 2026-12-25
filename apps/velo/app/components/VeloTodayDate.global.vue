<script setup lang="ts">
// Layout block 'today-date' (#5724): today's date in large type, sized to its
// pane with container queries. The date is set on the client only — the server
// runs on UTC, so a server-side date could be yesterday for a Belgian visitor
// and would cause a hydration mismatch.
import { formatTodayDate } from '../utils/todayDate'

const { t, locale } = useI18n()
const now = ref<Date | null>(null)

onMounted(() => {
  now.value = new Date()
})

const text = computed(() => now.value ? formatTodayDate(now.value, locale.value) : '')
</script>

<template>
  <div class="@container h-full w-full overflow-auto flex flex-col items-center justify-center gap-2 p-4 text-center">
    <p class="text-sm text-muted">
      {{ t('todayDate.label') }}
    </p>
    <USkeleton
      v-if="!now"
      class="h-12 w-3/4"
    />
    <p
      v-else
      class="font-bold leading-tight text-highlighted text-[clamp(1.5rem,10cqi,6rem)]"
    >
      {{ text }}
    </p>
  </div>
</template>
