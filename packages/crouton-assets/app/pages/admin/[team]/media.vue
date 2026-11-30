<script setup lang="ts">
definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'can'],
  can: 'media:manage'
})
</script>

<template>
  <!-- navbar in #header, library in #body: the default slot stays empty so the body renders and scrolls (#4571) -->
  <UDashboardPanel id="assets-library" :ui="{ body: 'p-0 sm:p-0' }">
    <template #header>
      <UDashboardNavbar :title="$t('assets.admin.media')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <CroutonAssetsLibrary />
    </template>
  </UDashboardPanel>
</template>
