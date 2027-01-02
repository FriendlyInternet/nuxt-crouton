<script setup lang="ts">
/**
 * CroutonBookingsLayoutListWidget — the Bookings list block's widget form (#6112):
 * the next three bookings (date, location, who) and one line "N upcoming".
 *
 * Which day is "today" depends on the visitor's clock, so `now` is set only after
 * mount: the server (UTC) and the first client render both draw the skeleton, and
 * a booking made for today never shows as yesterday's.
 *
 * A tap on a row opens that booking in place with `BookingCreateCard` (the pencil
 * in the full list). While it is open a reload does not close or reset it: the
 * rows stay as they were at the tap and the card keeps the same booking object.
 * Save or cancel closes it and emits `updated`; closing it emits nothing (#6138).
 */
import { computed, onMounted, ref } from 'vue'
import type { Booking } from '../../types/booking'
import { upcomingBookings } from '../../utils/upcoming-bookings'

type UpcomingSummary = ReturnType<typeof upcomingBookings>

const props = withDefaults(defineProps<{
  bookings?: Booking[]
  loading?: boolean
  error?: unknown
  /** Passed to the edit card: only these locations are selectable */
  activeLocationFilter?: string[]
}>(), {
  bookings: () => [],
  loading: false,
  error: undefined,
  activeLocationFilter: () => [],
})

const emit = defineEmits<{
  // a booking tapped here was saved or cancelled: the store reloads (#6138)
  updated: []
}>()

const { t, locale } = useT()

const now = ref<Date | null>(null)
onMounted(() => {
  now.value = new Date()
})

const summary = computed(() => (now.value ? upcomingBookings(props.bookings, now.value) : null))

// The booking open in place, and the rows as they were when it was opened.
const editing = ref<Booking | null>(null)
const kept = ref<UpcomingSummary | null>(null)
const shown = computed(() => (editing.value ? kept.value : summary.value))

// Which state to draw; an open form always keeps the rows (a reload never unmounts it).
const view = computed<'skeleton' | 'error' | 'empty' | 'rows'>(() => {
  if (editing.value) return 'rows'
  if (props.loading || !summary.value) return 'skeleton'
  if (props.error) return 'error'
  return summary.value.total === 0 ? 'empty' : 'rows'
})

// The error and the empty state are one short line each.
const message = computed(() => {
  if (view.value === 'error') return { part: 'error', text: t('bookings.list.failedToLoad'), class: 'text-sm text-error' }
  if (view.value === 'empty') return { part: 'empty', text: t('bookings.list.noUpcoming'), class: 'flex h-full items-center justify-center text-sm text-muted' }
  return null
})

// The open booking's day, for the edit card.
const editingDate = computed(() => (editing.value ? new Date(editing.value.date) : new Date()))

// Each shown row with its display text worked out once.
const rows = computed(() => (shown.value?.rows ?? []).map(booking => ({
  booking,
  title: locationTitle(booking.locationData),
  booker: bookerName(booking),
  isOpen: editing.value?.id === booking.id,
})))

function open(booking: Booking) {
  if (!editing.value) kept.value = summary.value
  editing.value = booking
}
function close() {
  editing.value = null
  kept.value = null
}
function onUpdated() {
  close()
  emit('updated')
}

// Same fallbacks as BookingCard's location title.
function locationTitle(locationData: Booking['locationData']): string {
  if (!locationData) return t('bookings.unknownLocation')
  const translations = locationData.translations as Record<string, { title?: string }> | undefined
  return translations?.[locale?.value]?.title
    || translations?.en?.title
    || locationData.title
    || t('bookings.unknownLocation')
}

// Same rule as BookingCard's booker: owner first, then creator (a leftJoin can give `{ name: null }`).
function bookerName(booking: Booking): string {
  const owner = booking.ownerUser?.name?.trim()
  if (owner) return owner
  return booking.createdByUser?.name?.trim() || ''
}
</script>

<template>
  <div class="@container h-full [&_:focus-visible]:-outline-offset-3">
    <div v-if="view === 'skeleton'" class="flex flex-col gap-3" data-part="skeleton">
      <USkeleton v-for="n in 3" :key="n" class="h-12 w-full" />
    </div>

    <p v-else-if="message" :class="message.class" :data-part="message.part">
      {{ message.text }}
    </p>

    <div v-else class="flex flex-col">
      <ul class="divide-y divide-default">
        <li
          v-for="row in rows"
          :key="row.booking.id"
          data-part="row"
        >
          <CroutonBookingsBookingCreateCard
            v-if="row.isOpen"
            :date="editingDate"
            :booking="editing ?? undefined"
            :active-location-filter="activeLocationFilter"
            @updated="onUpdated"
            @cancelled="onUpdated"
            @cancel="close"
          />
          <UButton
            v-else
            color="neutral"
            variant="ghost"
            block
            class="flex min-w-0 items-center justify-start text-start px-0 py-2 gap-3"
            @click="open(row.booking)"
          >
            <span class="sr-only">{{ t('bookings.card.editBooking') }}</span>
            <CroutonBookingsDateBadge :date="row.booking.date" size="sm" />
            <div class="flex min-w-0 flex-col">
              <span class="truncate text-sm font-medium text-highlighted">{{ row.title }}</span>
              <span class="truncate text-xs text-muted empty:hidden">{{ row.booker }}</span>
            </div>
          </UButton>
        </li>
      </ul>
      <p class="pt-3 text-sm text-default" data-part="count">
        {{ t('bookings.list.upcomingCount', { count: shown?.total ?? 0 }) }}
      </p>
    </div>
  </div>
</template>
