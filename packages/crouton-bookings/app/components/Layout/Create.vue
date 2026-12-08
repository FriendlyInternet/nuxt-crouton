<script setup lang="ts">
/**
 * CroutonBookingsLayoutCreate — the New booking card as an atomic layout block
 * (`bookings-create`, #2562), fed by the `bookings` layout store.
 *
 * Props in, events out: a day picker (core `CroutonCalendar` picker) until a day
 * is chosen, then `BookingCreateCard` for that day. In preview mode it shows only
 * a note. `attach`/`detach` let the store count it. One form per copy: it shows
 * where it was opened (list or card); a calendar `create` tap: card, else list,
 * else pop-up (#4879).
 *
 * The picker shows one dot per location that has bookings that day, in the
 * location's colour, from the same rule and filters as the big calendar
 * (`utils/day-indicators.ts`, #4948).
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { Booking, LocationData } from '../../types/booking'
import type { BookingsFilterState } from '../../composables/useBookingsStore'
import { createDayIndicators, type DayIndicator } from '../../utils/day-indicators'

const props = withDefaults(defineProps<{
  creatingAt?: Date | null
  activeLocationFilter?: string[]
  isDateUnavailable?: ((date: Date) => boolean) | null
  readOnly?: boolean
  bookings?: Booking[]
  locations?: LocationData[]
  filters?: BookingsFilterState
}>(), {
  creatingAt: null,
  activeLocationFilter: () => [],
  isDateUnavailable: null,
  readOnly: false,
  bookings: () => [],
  locations: () => [],
  filters: () => ({ statuses: [], locations: [], showCancelled: false }),
})

const emit = defineEmits<{
  newBooking: [date: Date]
  created: []
  cancel: []
  attach: []
  detach: []
}>()

const { t } = useT()

const days = computed(() => createDayIndicators({
  bookings: props.bookings,
  locations: props.locations,
  filters: props.filters,
  allDayLabel: t('bookings.allDay'),
  titleOf: l => l.title || '',
}))

/** One dot per location with bookings that day (full slot bars don't fit a picker cell). */
function dotsFor(date: Date | null | undefined): DayIndicator[] {
  if (!date) return []
  return days.value.forDate(date).filter(i => i.bookings.length > 0)
}

function onPick(d: Date | null | undefined) {
  if (d) emit('newBooking', d)
}

onMounted(() => emit('attach'))
onBeforeUnmount(() => emit('detach'))
</script>

<template>
  <div class="@container h-full overflow-auto p-2 @md:p-3">
    <p v-if="readOnly" class="text-sm text-muted">
      {{ t('bookings.createCard.readOnly') }}
    </p>
    <CroutonBookingsBookingCreateCard
      v-else-if="creatingAt"
      :date="creatingAt"
      :active-location-filter="activeLocationFilter"
      @created="emit('created')"
      @cancel="emit('cancel')"
    />
    <div v-else class="flex flex-col gap-2">
      <h3 class="text-sm font-medium text-highlighted">
        {{ t('bookings.calendar.newBooking') }}
      </h3>
      <CroutonCalendar
        picker
        :date="null"
        :is-date-disabled="isDateUnavailable ?? undefined"
        :placeholder="t('bookings.createCard.pickDay')"
        @update:date="onPick"
      >
        <template #day="{ day, date }">
          <span class="flex flex-col items-center leading-none">
            <span>{{ day.day }}</span>
            <span class="mt-0.5 flex h-1 gap-0.5">
              <span
                v-for="i in dotsFor(date)"
                :key="i.locationId"
                data-dot
                class="size-1 rounded-full"
                :style="{ backgroundColor: i.color }"
              />
            </span>
          </span>
        </template>
      </CroutonCalendar>
    </div>
  </div>
</template>
