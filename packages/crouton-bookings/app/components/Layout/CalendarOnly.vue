<script setup lang="ts">
/**
 * CroutonBookingsLayoutCalendarOnly — JUST the calendar as an atomic layout
 * block (#924), distinct from `bookings-calendar` (which wraps the whole Panel).
 *
 * Props in, events out (#3652): it loads nothing itself. The `bookings` layout
 * store feeds it the bookings, locations, filters and shared day state, and
 * handles its events. Without props it draws an empty calendar.
 *
 * Its own settings: `dateTap` (what a day tap does: `list` scrolls the list,
 * `create` opens the new-booking form, `none` nothing; the store resolves `auto`
 * to `list` when a list reads the same copy, else to `create`), `view` (Start in week | month) and
 * `allowViewSwitch` (shows the fold handle). The week/month view is this block's
 * own state, not the store's `calendarView` (owner, 2 Dec, #3652), so two
 * calendars on one copy can show week and month side by side.
 *
 * Each calendar has its own `useId()`, sent with every tap. When no New booking
 * block or list on the copy shows the form, the store names the tapping
 * calendar in `createPopupFor` and only that calendar opens it as a pop-up (#2562).
 */
import { computed, ref, useId, watch } from 'vue'
import type { Booking, LocationData, SettingsData } from '../../types/booking'
import type { BookingsFilterState } from '../../composables/useBookingsStore'

type DateTap = 'auto' | 'list' | 'none' | 'create'

const props = withDefaults(defineProps<{
  bookings?: Booking[]
  locations?: LocationData[]
  settings?: SettingsData | null
  filters?: BookingsFilterState
  selectedDate?: Date | null
  creatingAtDate?: Date | null
  /** The period shown (the store's `shownDate`). */
  date?: Date | null
  isDateUnavailable?: ((date: Date) => boolean) | null
  getBlockedReason?: ((date: Date) => string | null) | null
  /** Setting: what a day tap does. */
  dateTap?: DateTap | string
  /** Setting: the view it starts in. */
  view?: 'week' | 'month' | string
  /** Setting: show the week/month switch. */
  allowViewSwitch?: boolean
  /** Id of the calendar that shows the new-booking pop-up, or null. */
  createPopupFor?: string | null
  activeLocationFilter?: string[]
  /** Natural height with no scroll of its own (inside the « Calendar » arrangement, #5256); placed alone it fills and scrolls its box. */
  natural?: boolean
  /** The store is still loading: skeleton dots in the day cells, not empty days (#5256). */
  loading?: boolean
}>(), {
  bookings: () => [],
  locations: () => [],
  settings: null,
  filters: () => ({ statuses: [], locations: [], showCancelled: false }),
  selectedDate: null,
  creatingAtDate: null,
  date: null,
  isDateUnavailable: null,
  getBlockedReason: null,
  dateTap: 'auto',
  view: 'month',
  allowViewSwitch: true,
  createPopupFor: null,
  activeLocationFilter: () => [],
  natural: false,
  loading: false,
})

const emit = defineEmits<{
  'select': [date: Date, dateTap: string, id: string]
  'dayClick': [date: Date, dateTap: string, id: string]
  'created': []
  'cancel': []
  'update:filters': [filters: BookingsFilterState]
  'hoverBooking': [bookingId: string | null]
  'today': []
  'update:date': [date: Date]
}>()

// A saved `view` is not checked against its options, so anything else is month.
const toView = (v: unknown): 'week' | 'month' => (v === 'week' ? 'week' : 'month')
const currentView = ref<'week' | 'month'>(toView(props.view))
// A change to "Start in" made in the Builder applies.
watch(() => props.view, (v) => { currentView.value = toView(v) })
// Read (not emitted) by the « Calendar » block, which sticks its calendar row only in week view (#5256).
defineExpose({ view: currentView })
/**
 * Natural + month view (the « Calendar » block, #5256 phone round 16 Dec): this block and
 * the calendar render as `contents`, so the month's title row can stick under the block's
 * tabs row while the month grid scrolls away with the list.
 */
const flat = computed(() => props.natural && currentView.value === 'month')

const id = useId()
const { t } = useT()

function onSelect(date: Date | null) {
  if (date) emit('select', date, props.dateTap, id)
}

const popupOpen = computed({
  get: () => !!props.createPopupFor && props.createPopupFor === id && !!props.creatingAtDate,
  set: (v: boolean) => { if (!v) emit('cancel') },
})
</script>

<template>
  <div :class="flat ? 'contents' : ['@container [&_:focus-visible]:-outline-offset-3', natural ? '' : 'h-full overflow-auto']" data-calendar-only>
    <CroutonBookingsCalendar
      :bookings="bookings"
      :locations="locations"
      :settings="settings"
      :filters="filters"
      :selected-date="selectedDate"
      :creating-at-date="creatingAtDate"
      :is-date-unavailable="isDateUnavailable"
      :get-blocked-reason="getBlockedReason"
      :view="currentView"
      :flat-month="flat"
      :loading="loading"
      :date="date ?? undefined"
      @select="onSelect"
      @day-click="emit('dayClick', $event, dateTap, id)"
      @update:filters="emit('update:filters', $event as BookingsFilterState)"
      @hover-booking="emit('hoverBooking', $event)"
      @today="emit('today')"
      @update:date="emit('update:date', $event)"
    >
      <template #header-start>
        <CroutonBookingsCalendarFoldHandle v-if="allowViewSwitch" v-model="currentView" />
      </template>
    </CroutonBookingsCalendar>
    <UModal v-model:open="popupOpen" :title="t('bookings.calendar.newBooking')">
      <template #content>
        <CroutonBookingsBookingCreateCard
          v-if="creatingAtDate"
          :date="creatingAtDate"
          :active-location-filter="activeLocationFilter"
          @created="emit('created')"
          @cancel="emit('cancel')"
        />
      </template>
    </UModal>
  </div>
</template>
