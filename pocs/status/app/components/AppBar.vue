<script setup lang="ts">
// The bar at the bottom of every signed-in screen (#5961): Map, More (#6028). It lives only in
// layouts/with-bar.vue. It has no stacking order of its own on purpose: coming after the page, it draws
// over page content, while pop-up panels and the feedback glasses (bottom right) still sit on top of it.
// The right 4rem stay free so the glasses cover no entry.
import { BAR_ENTRIES, barEntryFor } from '~/utils/app-bar'

const route = useRoute()
const current = computed(() => barEntryFor(route.path))
</script>

<template>
  <nav aria-label="Main" class="fixed inset-x-0 bottom-0 border-t border-default bg-default pb-[env(safe-area-inset-bottom)]">
    <div class="mx-auto flex max-w-xl gap-1 px-2 py-1 pe-16">
      <UButton
        v-for="e in BAR_ENTRIES"
        :key="e.key"
        :to="e.to"
        :icon="e.icon"
        :label="e.label"
        :active="current === e.key"
        :aria-current="current === e.key ? 'page' : undefined"
        color="neutral"
        variant="ghost"
        active-color="primary"
        active-variant="soft"
        size="sm"
        class="flex-1 flex-col justify-center gap-0.5 text-xs"
      />
    </div>
  </nav>
</template>
