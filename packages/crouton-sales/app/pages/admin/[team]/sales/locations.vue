<script setup lang="ts">
/** @route /admin/[team]/sales/locations */
// The viewer's own bar is the page's bar, so the section bar steps aside (#5026)
definePageMeta({ middleware: ['auth'], pageHeader: true })
</script>

<template>
  <div class="h-full">
    <CroutonCollectionViewer collection-name="salesLocations" />
  </div>
</template>
