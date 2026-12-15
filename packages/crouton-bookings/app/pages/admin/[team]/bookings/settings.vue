<script setup lang="ts">
/**
 * Booking Settings Management Page
 *
 * Admin page for managing booking settings (statuses, groups, etc.).
 * Uses the generic CroutonCollectionViewer with bookingsSettings collection.
 *
 * @route /admin/[team]/bookings/settings
 */
// The viewer's own bar is the page's bar, so the section bar steps aside (#5003)
definePageMeta({ pageHeader: true })

const { t } = useI18n()
</script>

<template>
  <div class="h-full">
    <CroutonCollectionViewer
      collection-name="bookingsSettings"
      :empty-text="t('bookings.settings.empty')"
    />
  </div>
</template>