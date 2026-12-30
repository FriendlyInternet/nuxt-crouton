<script setup lang="ts">
// More (#5961): the screens that are not in the bar, one line each (#6040). The Inbox list first (#6028: the map
// took its place in the bar); the Apps page's tabs each get a line that opens that tab (`/apps?tab=<slot>`).
import { MORE_LINES } from '~/utils/more-lines'

definePageMeta({ middleware: 'auth', layout: 'with-bar' })
</script>

<template>
  <UContainer class="py-4 sm:py-6">
    <h1 class="mb-4 text-xl font-semibold">More</h1>
    <UPageList divide>
      <UPageFeature
        v-for="line in MORE_LINES"
        :key="line.to"
        :to="line.to"
        :icon="line.icon"
        :title="line.label"
        :description="line.description"
        class="p-3 hover:bg-elevated/50"
      />
    </UPageList>
  </UContainer>
</template>
