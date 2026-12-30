<script setup lang="ts">
// More (#5961): the screens that are not in the bar. The Inbox list first (#6028: the map took its place in the bar).
definePageMeta({ middleware: 'auth', layout: 'with-bar' })
</script>

<template>
  <UContainer class="py-4 sm:py-6">
    <h1 class="mb-4 text-xl font-semibold">More</h1>
    <ul class="divide-y divide-default rounded-lg border border-default">
      <li>
        <ULink to="/inbox" class="block p-3 text-sm">Inbox: the full list of what waits on you</ULink>
      </li>
      <li>
        <ULink to="/apps" class="block p-3 text-sm">Apps, decisions, what was built, clock and pipeline</ULink>
      </li>
      <li>
        <ULink to="/connections" class="block p-3 text-sm">Claude connections</ULink>
      </li>
    </ul>
  </UContainer>
</template>
