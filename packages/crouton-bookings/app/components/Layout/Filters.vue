<script setup lang="ts">
/**
 * CroutonBookingsLayoutFilters — the « Options » layout block (`bookings-filters`,
 * #924 → #5256; the id stays so blocks already placed keep working), fed by the
 * `bookings` layout store (#3651).
 *
 * Props in, events out: Show cancelled (`update:filters` with `showCancelled`
 * flipped) and « Carte » (`update:showMap`, only when a location can be mapped).
 * From a 16rem-wide box (`@3xs`) it shows them as the ListToggles buttons; narrower
 * it folds into one ⚙︎ button opening a popover with the same two switches. Its own
 * container query decides — never the screen, never JS width reading.
 *
 * It emits `attach` on mount and `detach` on unmount, so the store knows an Options
 * block is on the copy and the Map block follows « Carte » (#5256).
 *
 * The location tabs, their ⋯ menu and the no-locations prompt moved to the
 * Locations block's `look: 'tabs'` (#5256).
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { LocationData } from '../../types/booking'
import type { BookingsFilterState } from '../../composables/useBookingsStore'
import { canShowLocationMap } from '../../utils/location-coordinates'

const props = withDefaults(defineProps<{
  filters?: BookingsFilterState
  locations?: LocationData[]
  /** « Carte »: the store's shared map switch. */
  showMap?: boolean
}>(), {
  filters: () => ({ statuses: [], locations: [], showCancelled: false }),
  locations: () => [],
  showMap: false,
})

const emit = defineEmits<{
  'update:filters': [filters: BookingsFilterState]
  'update:showMap': [value: boolean]
  // mounted / unmounted: lets the store count Options blocks on this copy (#5256)
  attach: []
  detach: []
}>()

const { t } = useT()

const mapsInstalled = !!(useAppConfig() as { croutonApps?: Record<string, unknown> }).croutonApps?.maps
const canShowMap = computed(() => canShowLocationMap(props.locations, mapsInstalled))

function onShowCancelled(showCancelled: boolean) {
  emit('update:filters', { ...props.filters, showCancelled })
}
function onShowMap(value: boolean) {
  emit('update:showMap', value)
}

onMounted(() => emit('attach'))
onBeforeUnmount(() => emit('detach'))
</script>

<template>
  <div class="@container w-full min-w-0 [&_:focus-visible]:-outline-offset-3">
    <!-- Wide box: the buttons, like the Panel's list header -->
    <div class="hidden @3xs:flex justify-end" data-options="wide">
      <CroutonBookingsListToggles
        :show-cancelled="filters.showCancelled"
        :show-map="showMap"
        :can-show-map="canShowMap"
        @update:show-cancelled="onShowCancelled"
        @update:show-map="onShowMap"
      />
    </div>
    <!-- Narrow box: one ⚙︎ button opening the same two switches -->
    <div class="flex justify-end @3xs:hidden" data-options="narrow">
      <UPopover>
        <UButton
          icon="i-lucide-settings"
          size="xs"
          color="neutral"
          variant="ghost"
          :aria-label="t('bookings.filters.options')"
        />
        <template #content>
          <div class="flex flex-col gap-2 p-3">
            <USwitch
              :model-value="filters.showCancelled"
              :label="t('bookings.filters.cancelled')"
              size="sm"
              @update:model-value="onShowCancelled(!!$event)"
            />
            <USwitch
              v-if="canShowMap"
              :model-value="showMap"
              :label="t('bookings.filters.map')"
              size="sm"
              @update:model-value="onShowMap(!!$event)"
            />
          </div>
        </template>
      </UPopover>
    </div>
  </div>
</template>
