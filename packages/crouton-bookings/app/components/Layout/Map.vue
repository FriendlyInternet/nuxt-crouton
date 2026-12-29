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
 *
 * « Carte » (#5256): while an Options block is mounted on the same store copy
 * (`followShowMap`), it follows the store's `showMap` and renders nothing when it
 * is off, so its pane hugs to 0. Placed alone it shows as before.
 *
 * `cooperativeGestures` (#5256, set by the « Calendar » block only): the map takes no
 * one-finger drags — two fingers pan (MapLibre shows its hint), so the page still scrolls.
 *
 * `loading` (#5256): while the store still loads the locations, a skeleton box at the
 * map's height instead of the no-coordinates hint.
 */
import { computed } from 'vue'
import type { LocationData } from '../../types/booking'
import { canShowLocationMap } from '../../utils/location-coordinates'

const props = withDefaults(defineProps<{
  locations?: LocationData[]
  selectedLocations?: string[]
  /** An Options block is on this copy: follow `showMap`. */
  followShowMap?: boolean
  /** « Carte »: the store's shared map switch. */
  showMap?: boolean
  /** MapLibre cooperative gestures: one finger scrolls the page, two pan the map. */
  cooperativeGestures?: boolean
  /** The store is still loading: a skeleton box instead of the hint. */
  loading?: boolean
}>(), {
  locations: () => [],
  selectedLocations: () => [],
  followShowMap: false,
  showMap: false,
  cooperativeGestures: false,
  loading: false,
})

const emit = defineEmits<{
  'toggle-location': [id: string]
}>()

const { t } = useT()

const mapsInstalled = !!(useAppConfig() as { croutonApps?: Record<string, unknown> }).croutonApps?.maps
const canShow = computed(() => canShowLocationMap(props.locations, mapsInstalled))
const hidden = computed(() => props.followShowMap && !props.showMap)
</script>

<template>
  <div v-if="!hidden" class="@container [&_:focus-visible]:-outline-offset-3">
    <p v-if="!mapsInstalled" class="text-sm text-muted text-center p-4">
      {{ t('bookings.map.needsMaps') }}
    </p>
    <USkeleton v-else-if="loading && !locations.length" class="h-[180px] md:h-[250px] w-full rounded-lg" data-loading />
    <p v-else-if="!canShow" class="text-sm text-muted text-center p-4">
      {{ t('bookings.map.noCoordinates') }}
    </p>
    <CroutonBookingsPanelMap
      v-else
      fit-all
      :cooperative-gestures="cooperativeGestures"
      :locations="locations"
      :selected-locations="selectedLocations"
      @toggle-location="(id: string) => emit('toggle-location', id)"
    />
  </div>
</template>
