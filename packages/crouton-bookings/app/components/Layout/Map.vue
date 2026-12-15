<script setup lang="ts">
/**
 * CroutonBookingsLayoutMap — the locations map as an atomic layout block
 * (`bookings-map`, #4948), fed by the `bookings` layout store.
 *
 * A thin wrapper around `CroutonBookingsPanelMap` (`fitAll`, at the Panel's own map
 * height — #5154), so there is
 * one map component. Props in, events out, like Locations.vue: a pin tap emits
 * `toggle-location` → the store's one-location filter the list and calendar follow.
 * Without the crouton-maps layer, or without coordinates, it shows a hint instead.
 */
import { computed } from 'vue'
import type { LocationData } from '../../types/booking'
import { canShowLocationMap } from '../../utils/location-coordinates'

const props = withDefaults(defineProps<{
  locations?: LocationData[]
  selectedLocations?: string[]
}>(), {
  locations: () => [],
  selectedLocations: () => [],
})

const emit = defineEmits<{
  'toggle-location': [id: string]
}>()

const { t } = useT()

const mapsInstalled = !!(useAppConfig() as { croutonApps?: Record<string, unknown> }).croutonApps?.maps
const canShow = computed(() => canShowLocationMap(props.locations, mapsInstalled))
</script>

<template>
  <div class="@container p-2">
    <p v-if="!mapsInstalled" class="text-sm text-muted text-center p-4">
      {{ t('bookings.map.needsMaps') }}
    </p>
    <p v-else-if="!canShow" class="text-sm text-muted text-center p-4">
      {{ t('bookings.map.noCoordinates') }}
    </p>
    <CroutonBookingsPanelMap
      v-else
      fit-all
      :locations="locations"
      :selected-locations="selectedLocations"
      @toggle-location="(id: string) => emit('toggle-location', id)"
    />
  </div>
</template>
