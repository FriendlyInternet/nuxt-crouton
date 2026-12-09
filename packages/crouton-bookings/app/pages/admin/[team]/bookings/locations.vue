<script setup lang="ts">
/**
 * Booking Locations Management Page
 *
 * Admin page for managing booking locations (courts, rooms, resources).
 * Uses the generic CroutonCollectionViewer with bookingsLocations collection.
 *
 * @route /admin/[team]/bookings/locations
 */
// The viewer's own bar is the page's bar, so the section bar steps aside (#5003)
definePageMeta({ pageHeader: true })

const { t } = useI18n()
</script>

<template>
  <div class="h-full">
    <CroutonCollectionViewer
      collection-name="bookingsLocations"
      :empty-text="t('bookings.locations.empty')"
    />
  </div>
</template>