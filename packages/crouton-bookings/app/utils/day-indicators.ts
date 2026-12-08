/**
 * Per-day booking indicators (#4948) — pure, no Vue. Moved out of `Calendar.vue`
 * so the big calendar and the New booking card's day picker draw the same dots
 * from the same rule and the same filters.
 *
 * - `filterCalendarBookings`: hide cancelled unless `showCancelled`, then the
 *   (legacy) statuses filter, then the locations filter.
 * - `createDayIndicators`: builds the by-date map once and returns, per day, one
 *   indicator per visible location (capacity-aware slot marks, #4111).
 */
import { toDateKey } from '@fyit/crouton-core/shared/utils/date'
import { slotMarks } from './slot-marks'
import { parseLocationSlots, parseSlotIds } from '../composables/useBookingSlots'
import type { Booking, LocationData, SlotItem } from '../types/booking'

export interface DayIndicatorFilters {
  statuses: string[]
  locations: string[]
  showCancelled?: boolean
}

/** Per-slot status for capacity-aware indicators. */
export interface DayIndicatorSlotStatus {
  id: string
  label: string
  bookedCount: number
  cancelledCount: number
  capacity: number
  isFull: boolean
}

export interface DayIndicator {
  locationId: string
  locationTitle: string
  color: string
  slots: SlotItem[]
  bookedSlotIds: string[]
  partialSlotIds: string[]
  cancelledSlotIds: string[]
  bookings: Booking[]
  slotStatuses: DayIndicatorSlotStatus[]
}

export function filterCalendarBookings(bookings: Booking[], filters: DayIndicatorFilters): Booking[] {
  let result = bookings

  // By default (showCancelled = false), hide cancelled bookings
  if (!filters.showCancelled) {
    result = result.filter(booking => booking.status !== 'cancelled')
  }

  // Legacy: filter by specific statuses if provided (backward compatibility)
  if (filters.statuses.length > 0) {
    result = result.filter(booking => filters.statuses.includes(booking.status))
  }

  if (filters.locations.length > 0) {
    result = result.filter(booking => filters.locations.includes(booking.location))
  }

  return result
}

export interface DayIndicatorsInput {
  bookings: Booking[]
  locations: LocationData[]
  filters: DayIndicatorFilters
  /** Label of the one slot a location without named slots gets. */
  allDayLabel: string
  titleOf: (location: LocationData) => string
}

export interface DayIndicators {
  filtered: Booking[]
  visibleLocations: LocationData[]
  hasBookings: (date: Date) => boolean
  forDate: (date: Date) => DayIndicator[]
}

/** Bookings grouped by a key (date key, location id). */
function groupBy(bookings: Booking[], keyOf: (b: Booking) => string): Map<string, Booking[]> {
  const map = new Map<string, Booking[]>()
  for (const booking of bookings) {
    const key = keyOf(booking)
    map.set(key, [...(map.get(key) ?? []), booking])
  }
  return map
}

/** No named slots = slotless, like the server (#4111, #4172). */
function effectiveSlotsOf(locationSlots: SlotItem[], allDayLabel: string): SlotItem[] {
  return locationSlots.length > 0 ? locationSlots : [{ id: 'all-day', label: allDayLabel }]
}

/** One location's indicator for one day's bookings at it. */
function indicatorFor(
  location: LocationData,
  locationBookings: Booking[],
  input: Pick<DayIndicatorsInput, 'allDayLabel' | 'titleOf'>,
): DayIndicator {
  const locationSlots = parseLocationSlots(location)
  const effectiveSlots = effectiveSlotsOf(locationSlots, input.allDayLabel)

  // Per-slot marks by the product rule: booked / summed stock, full only when
  // every listed product is at 0 in that slot (#4111)
  const marks = slotMarks(
    { slots: locationSlots, products: location.products },
    locationBookings.map(b => ({
      product: b.product,
      quantity: b.quantity,
      slotIds: parseSlotIds(b.slot),
      cancelled: b.status === 'cancelled',
    })),
  )
  const slotStatuses: DayIndicatorSlotStatus[] = marks.statuses.map((s, i) => ({
    ...s,
    label: effectiveSlots[i]?.label || s.id,
  }))

  return {
    locationId: location.id,
    locationTitle: input.titleOf(location),
    color: location.color || '#3b82f6',
    slots: effectiveSlots,
    bookedSlotIds: marks.bookedSlotIds,
    partialSlotIds: marks.partialSlotIds,
    cancelledSlotIds: marks.cancelledSlotIds,
    bookings: locationBookings,
    slotStatuses,
  }
}

/** Locations to show (respect the location filter). */
function visibleLocationsOf(locations: LocationData[], filters: DayIndicatorFilters): LocationData[] {
  return filters.locations.length > 0
    ? locations.filter(l => filters.locations.includes(l.id))
    : locations
}

export function createDayIndicators(input: DayIndicatorsInput): DayIndicators {
  const filtered = filterCalendarBookings(input.bookings, input.filters)
  const byDate = groupBy(filtered, b => toDateKey(new Date(b.date)))
  const visibleLocations = visibleLocationsOf(input.locations, input.filters)

  function forDate(date: Date): DayIndicator[] {
    const byLocation = groupBy(byDate.get(toDateKey(date)) ?? [], b => b.location)
    return visibleLocations.map(location => indicatorFor(location, byLocation.get(location.id) ?? [], input))
  }

  return {
    filtered,
    visibleLocations,
    hasBookings: (date: Date) => byDate.has(toDateKey(date)),
    forDate,
  }
}
