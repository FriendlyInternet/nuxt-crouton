<script setup lang="ts">
// Apps tab: one card per app, the apps with the most waiting to be tested first.
// `readAt` = the apps + to test reads joined (utils/read-at.ts `olderReadAt`); `error` = the inbox database's only.
import type { AppCardRow } from '~/utils/dashboard'
import type { ReadAtRecord } from '~~/shared/read-at'

defineProps<{ error?: string | null, pending: boolean, cards: AppCardRow[], readAt?: ReadAtRecord | null }>()
</script>

<template>
  <div class="space-y-4 py-4">
    <ReadAt :read-at="readAt" />
    <DashboardLoadState :error="error" :pending="pending" :empty="cards.length ? null : 'No apps found.'" />
    <DashboardAppCard v-for="a in cards" :key="a.app" :row="a" />
  </div>
</template>
