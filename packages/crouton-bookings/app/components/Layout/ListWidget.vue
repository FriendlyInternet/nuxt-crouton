<script setup lang="ts">
/**
 * CroutonBookingsLayoutListWidget — the Bookings list block's widget form (#6112):
 * the next three bookings (date, location, who) and one line "N upcoming".
 *
 * Which day is "today" depends on the visitor's clock, so `now` is set only after
 * mount: the server (UTC) and the first client render both draw the skeleton, and
 * a booking made for today never shows as yesterday's. It opens nothing when
 * tapped: no click handler, no links.
 */
import { computed, onMounted, ref } from 'vue'
import type { Booking } from '../../types/booking'
import { upcomingBookings } from '../../utils/upcoming-bookings'

const props = withDefaults(defineProps<{
  bookings?: Booking[]
  loading?: boolean
  error?: unknown
}>(), {
  bookings: () => [],
  loading: false,
  error: undefined,
})

const { t, locale } = useT()

const now = ref<Date | null>(null)
onMounted(() => {
  now.value = new Date()
})

const summary = computed(() => (now.value ? upcomingBookings(props.bookings, now.value) : null))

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

function dayParts(value: Booking['date']) {
  const date = new Date(value)
  return {
    day: date.getDate(),
    month: date.toLocaleDateString(locale?.value, { month: 'short' }),
  }
}
</script>

<template>
  <div class="@container h-full [&_:focus-visible]:-outline-offset-3">
    <div v-if="loading || !summary" class="flex flex-col gap-3" data-part="skeleton">
      <USkeleton v-for="n in 3" :key="n" class="h-12 w-full" />
    </div>

    <p v-else-if="error" class="text-sm text-error" data-part="error">
      {{ t('bookings.list.failedToLoad') }}
    </p>

    <div v-else-if="summary.total === 0" class="flex h-full items-center justify-center" data-part="empty">
      <p class="text-sm text-muted">
        {{ t('bookings.list.noUpcoming') }}
      </p>
    </div>

    <div v-else class="flex flex-col">
      <ul class="divide-y divide-default">
        <li
          v-for="booking in summary.rows"
          :key="booking.id"
          class="flex min-w-0 items-center gap-3 py-2"
          data-part="row"
        >
          <div class="flex w-10 shrink-0 flex-col items-center rounded-md bg-primary/10 py-1 text-primary">
            <span class="text-base font-bold leading-tight">{{ dayParts(booking.date).day }}</span>
            <span class="text-[10px] font-medium uppercase">{{ dayParts(booking.date).month }}</span>
          </div>
          <div class="flex min-w-0 flex-col">
            <span class="truncate text-sm font-medium text-highlighted">{{ locationTitle(booking.locationData) }}</span>
            <span v-if="bookerName(booking)" class="truncate text-xs text-muted">{{ bookerName(booking) }}</span>
          </div>
        </li>
      </ul>
      <p class="pt-3 text-sm text-default" data-part="count">
        {{ t('bookings.list.upcomingCount', { count: summary.total }) }}
      </p>
    </div>
  </div>
</template>
