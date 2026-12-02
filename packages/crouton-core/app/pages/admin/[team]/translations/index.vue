<script setup lang="ts">
/**
 * Admin Translations Page
 *
 * Dedicated page for managing UI translations with team overrides.
 *
 * @route /admin/[team]/translations
 */
definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'can'],
  can: 'translations:manage'
})

const { t } = useT()
</script>

<template>
  <!-- Fixed-height body: only the list's rows scroll, its pager stays at the bottom (#4641) -->
  <UDashboardPanel
    id="admin-translations"
    :ui="{ body: 'p-0 sm:p-0 overflow-hidden min-h-0' }"
  >
    <template #header>
      <UDashboardNavbar :title="t('navigation.translations') || 'Translations'">
        <template #leading>
          <UDashboardSidebarCollapse class="hidden lg:flex" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <!-- ~12px around the list on a phone, as before from sm up -->
      <TranslationsUiList class="p-3 sm:p-6" />
    </template>
  </UDashboardPanel>
</template>
