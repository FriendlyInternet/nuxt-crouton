<script setup lang="ts">
/**
 * SalesLayoutOffline — the till's offline banner as an atomic layout block (#2599).
 * No props: the banner reads `useOnline()` itself and shows only while offline.
 * The `sales` store registers an empty feed for it so the leaf binding doesn't warn.
 */
</script>

<template>
  <div class="@container w-full">
    <SalesClientOfflineBanner />
  </div>
</template>
