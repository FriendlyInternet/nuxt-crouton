<script setup lang="ts">
/**
 * CroutonBookingsSlotDayRows — one day's slot grid: one `SlotIndicator` row per
 * location (booked / partial / cancelled slots), as drawn in a calendar day cell.
 *
 * Shared by the big calendar (`Calendar.vue`) and the New booking day picker
 * (`Layout/Create.vue`, #4948) so both draw the same grid. The location with the
 * most slots renders as dots (fixed width); the others as bars stretched to match.
 */
import { computed } from 'vue'
import type { DayIndicator } from '../../utils/day-indicators'

const props = withDefaults(defineProps<{
  indicators: DayIndicator[]
  size?: '2xs' | 'xs' | 'sm' | 'md' | 'lg'
}>(), {
  size: '2xs',
})

const emit = defineEmits<{
  hoverBooking: [bookingId: string | null]
}>()

// Every day lists the same visible locations, so the max per day is the max overall
const maxSlotCount = computed(() => Math.max(0, ...props.indicators.map(i => i.slots.length)))
</script>

<template>
  <div class="flex flex-col gap-0.5 w-fit mx-auto">
    <CroutonBookingsSlotIndicator
      v-for="indicator in indicators"
      :key="indicator.locationId"
      :slots="indicator.slots"
      :booked-slot-ids="indicator.bookedSlotIds"
      :partial-slot-ids="indicator.partialSlotIds"
      :cancelled-slot-ids="indicator.cancelledSlotIds"
      :bookings="indicator.bookings"
      :color="indicator.color"
      :size="size"
      :variant="indicator.slots.length >= maxSlotCount ? 'dots' : 'bars'"
      @hover-booking="(id: string | null) => emit('hoverBooking', id)"
    />
  </div>
</template>
