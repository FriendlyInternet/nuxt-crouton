<script setup lang="ts">
/**
 * CroutonBookingsLayoutList — the bookings LIST as a placeable, atomic layout
 * block (#924), fed by the `bookings` layout store (#3651).
 *
 * Props in, events out: it loads nothing itself. The store hands it the filtered
 * bookings plus the shared interaction state (selected day, hovered booking,
 * scroll target, the new-booking date) and handles its events. Without props it
 * renders an empty list.
 *
 * It emits `attach` on mount and `detach` on unmount (#3652), so a calendar's
 * Automatic date tap knows a list reads the same store copy.
 *
 * Setting `variant` (#6112): `full` (default; any unknown value too) draws the
 * list exactly as before; `widget` draws `CroutonBookingsLayoutListWidget` — the
 * next three bookings and a count — and emits only `updated` (a booking tapped
 * in the widget was saved or cancelled, #6138), still no `attach`/`detach`: a
 * widget is not a list a calendar can scroll to or hold the new-booking form in. Switching while mounted emits `detach` (to widget) / `attach` (back).
 *
 * Inside the « Calendar » block (#5256) its shared Map + List area scrolls and is
 * passed in as `scrollRoot`; placed alone the block scrolls its own box. In a box
 * that grows with its content the « Calendar » block passes `'page'`: no scroll of
 * its own, the page scroll is the list's scroll root.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Booking } from '../../types/booking'

const props = withDefaults(defineProps<{
  bookings?: Booking[]
  loading?: boolean
  error?: unknown
  highlightedBookingId?: string | null
  selectedDate?: Date | null
  scrollTarget?: Date | null
  hasActiveFilters?: boolean
  activeLocationFilter?: string[]
  creatingAt?: Date | null
  isDayFullyBooked?: (date: Date) => boolean
  /** Scroll container the list lives in; `'page'` = no scroll of its own, the page scrolls; when unset the block scrolls its own box */
  scrollRoot?: HTMLElement | 'page' | null
  /** Form (#6112): `full` = the list, `widget` = next three + a count */
  variant?: string
}>(), {
  bookings: () => [],
  loading: false,
  error: undefined,
  highlightedBookingId: null,
  selectedDate: null,
  scrollTarget: null,
  hasActiveFilters: false,
  activeLocationFilter: () => [],
  creatingAt: null,
  isDayFullyBooked: undefined,
  scrollRoot: null,
  variant: 'full',
})

const emit = defineEmits<{
  dateClick: [date: Date]
  newBooking: [date: Date]
  created: []
  cancel: []
  // a booking was edited or cancelled: the list can't refresh data it was
  // handed, so the store refreshes the shared fetch (#4562)
  updated: []
  // mounted / unmounted: lets the store count lists on this copy (#3652)
  attach: []
  detach: []
}>()

const scrollEl = ref<HTMLElement | null>(null)
/** The inner list's scroll root: the given element, the page (null), or this block's own box. */
const listScrollRoot = computed(() => (props.scrollRoot === 'page' ? null : props.scrollRoot ?? scrollEl.value))

const isWidget = computed(() => props.variant === 'widget')

// A widget never counts as a list (#6112): only the full form attaches.
onMounted(() => {
  if (!isWidget.value) emit('attach')
})
onBeforeUnmount(() => {
  if (!isWidget.value) emit('detach')
})
watch(isWidget, (widget) => {
  if (widget) emit('detach')
  else emit('attach')
})
</script>

<template>
  <CroutonBookingsLayoutListWidget
    v-if="isWidget"
    :bookings="bookings"
    :loading="loading"
    :error="error"
    :active-location-filter="activeLocationFilter"
    @updated="emit('updated')"
  />
  <div v-else ref="scrollEl" class="@container [&_:focus-visible]:-outline-offset-3" :class="scrollRoot ? '' : 'h-full overflow-auto'">
    <CroutonBookingsList
      :bookings="bookings"
      :loading="loading"
      :error="(error as Error | null | undefined)"
      :has-active-filters="hasActiveFilters"
      :active-location-filter="activeLocationFilter"
      :selected-date="selectedDate"
      :highlighted-booking-id="highlightedBookingId"
      :scroll-target="scrollTarget"
      :creating-at-date="creatingAt"
      :is-day-fully-booked="isDayFullyBooked"
      :scroll-root="listScrollRoot"
      @date-click="emit('dateClick', $event)"
      @new-booking="emit('newBooking', $event)"
      @created="emit('created')"
      @cancel-create="emit('cancel')"
      @updated="emit('updated')"
    />
  </div>
</template>
