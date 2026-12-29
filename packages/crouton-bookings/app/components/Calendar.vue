<script setup lang="ts">
import { isSameDay } from '@fyit/crouton-core/shared/utils/date'
import { isDayFullyBooked as isDayFull } from '../utils/day-availability'
import { createHoverCard } from '../utils/hover-card'
import { createDayIndicators, type DayIndicator } from '../utils/day-indicators'
import type { Booking, LocationData, SettingsData } from '../types/booking'

interface FilterState {
  statuses: string[]
  locations: string[]
  showCancelled?: boolean
}

interface Props {
  bookings?: Booking[]
  locations?: LocationData[]
  settings?: SettingsData | null
  /** Current view mode, controlled by parent */
  view?: 'week' | 'month'
  /** Filter state for status and location filters */
  filters?: FilterState
  /** The selected day (from a calendar click) */
  selectedDate?: Date | null
  /** Date currently being used for booking creation */
  creatingAtDate?: Date | null
  /** Function to check if a date is unavailable by schedule rules */
  isDateUnavailable?: ((date: Date) => boolean) | null
  /** Function to get blocked reason for tooltip */
  getBlockedReason?: ((date: Date) => string | null) | null
  /**
   * Month view as loose rows (#5256): this root and the month render as `contents`, the
   * month's title row sticks at `--bookings-sticky-top` (with the background) and the
   * weekday row + grid flow on, so a parent scroll area scrolls the grid away while the
   * title stays. Only the « Calendar » block sets it.
   */
  flatMonth?: boolean
  /** Bookings still loading (#5256): each day cell shows a skeleton dot instead of no indicators. */
  loading?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  bookings: () => [],
  locations: () => [],
  settings: null,
  view: 'week',
  filters: () => ({ statuses: [], locations: [], showCancelled: false }),
  selectedDate: null,
  creatingAtDate: null,
  isDateUnavailable: null,
  getBlockedReason: null,
  flatMonth: false,
  loading: false,
})

/** The month's rows (title, weekdays, grid) as the parent's own rows; the title row sticks. No outer
 * padding (#5907): the layout's gap gives it; the grid's margin-bottom is the space before the list. */
const FLAT_MONTH = 'contents [&>*]:shrink-0 [&>:last-child]:mb-[var(--ui-layout-gap,calc(var(--spacing,0.25rem)*3))] [&>:first-child]:sticky [&>:first-child]:top-[var(--bookings-sticky-top,0px)] [&>:first-child]:z-10 [&>:first-child]:bg-default'


const emit = defineEmits<{
  'select': [value: Date | null]
  'dayClick': [value: Date]
  'update:filters': [value: FilterState]
  'update:view': [value: 'week' | 'month']
  'hoverBooking': [bookingId: string | null]
  /** The month/week label was tapped (#4516) */
  'today': []
}>()

// The period being shown (owned by the parent; standalone use keeps its own)
const date = defineModel<Date>('date', { default: () => new Date() })

const { t } = useT()
const { locale } = useI18n()

const { parseLocationSlots } = useBookingSlots()

// Get localized location title with fallbacks
function getLocationTitle(location: LocationData): string {
  const translations = location.translations as Record<string, { title?: string }> | undefined

  return translations?.[locale.value]?.title
    || translations?.en?.title
    || location.title
    || t('bookings.untitled')
}

// View is controlled by parent via v-model:view
const currentView = computed(() => props.view)

// Every available day is selectable in the month grid
function onMonthSelect(date: Date) {
  if (props.isDateUnavailable && isDayUnavailable(date)) return
  emit('select', date)
}

// Parse statuses from settings
const parsedStatuses = computed(() => {
  const raw = props.settings?.statuses
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    }
    catch {
      return []
    }
  }
  return []
})

// Toggle status filter (kept for backward compatibility)
function toggleStatus(statusValue: string) {
  const current = [...props.filters.statuses]
  const index = current.indexOf(statusValue)
  if (index === -1) {
    current.push(statusValue)
  }
  else {
    current.splice(index, 1)
  }
  emit('update:filters', { ...props.filters, statuses: current })
}

// Get status color
function getStatusColor(status: { id: string, color?: string }): string {
  return status.color || '#6b7280'
}

// Check if status is selected
function isStatusSelected(statusValue: string): boolean {
  return props.filters.statuses.includes(statusValue)
}

// Filtered bookings, per-day indicators and visible locations: one shared rule
// with the New booking card's picker dots (`utils/day-indicators.ts`, #4948)
const days = computed(() => createDayIndicators({
  bookings: props.bookings,
  locations: props.locations,
  filters: props.filters,
  allDayLabel: t('bookings.allDay'),
  titleOf: getLocationTitle,
}))

type IndicatorData = DayIndicator

const filteredBookings = computed(() => days.value.filtered)

// Locations to show (respect location filter)
const visibleLocations = computed(() => days.value.visibleLocations)

// Get indicators data for a specific date (all locations, capacity-aware)
function getIndicatorsForDate(date: Date): IndicatorData[] {
  return days.value.forDate(date)
}

// Handle week strip select (day click) - any available day
function onWeekSelect(date: Date | null) {
  if (!date) return
  if (props.isDateUnavailable && isDayUnavailable(date)) return
  emit('select', date)
}

// Handle week strip click (for booking creation)
function onWeekDayClick(date: Date) {
  emit('dayClick', date)
}

// Check if a date has bookings
function hasBookings(date: Date): boolean {
  return days.value.hasBookings(date)
}

// Check if a date is highlighted (selected) for month view
function isDayHighlighted(date: Date): boolean {
  return !!props.selectedDate && isSameDay(date, props.selectedDate)
}

// Check if we're in create mode
const isCreating = computed(() => props.creatingAtDate !== null)

// Check if a date is the creating date
function isCreatingDate(date: Date): boolean {
  return !!props.creatingAtDate && isSameDay(date, props.creatingAtDate)
}

// Check if a date is unavailable by schedule rules
function isDayUnavailable(date: Date): boolean {
  return props.isDateUnavailable?.(date) ?? false
}

// Get blocked reason for tooltip
function getDayBlockedReason(date: Date): string | null {
  return props.getBlockedReason?.(date) ?? null
}
// Check if a date is fully booked across all visible locations
function isDayFullyBooked(date: Date): boolean {
  return isDayFull(date, visibleLocations.value, filteredBookings.value)
}

// Compute max indicators across all days for uniform row height
// Since we now show all locations on every day, this is the count of visible locations with slots
const maxIndicatorCount = computed(() => visibleLocations.value.length)

// The location with the most slots renders as dots (fixed size) to define the width.
// All other locations render as bars that stretch to fill the same width.
const maxSlotCount = computed(() => {
  let max = 0
  for (const location of visibleLocations.value) {
    // A location without slots has a single all-day slot (count as 1)
    const slotCount = Math.max(parseLocationSlots(location).length, 1)
    if (slotCount > max) max = slotCount
  }
  return max
})

// Look up full location data by ID
function getLocationById(locationId: string): LocationData | undefined {
  return props.locations.find(l => l.id === locationId)
}

// Get localized address string for a location
function getLocationAddress(locationId: string): string | null {
  const location = getLocationById(locationId)
  if (!location) return null
  const translations = location.translations as Record<string, { street?: string, zip?: string, city?: string }> | undefined

  const street = translations?.[locale.value]?.street || translations?.en?.street || location.street
  const zip = translations?.[locale.value]?.zip || translations?.en?.zip || location.zip
  const city = translations?.[locale.value]?.city || translations?.en?.city || location.city

  const parts = [street, [zip, city].filter(Boolean).join(' ')].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : null
}

// Month cell height matches the real stack (#3046), for n indicator rows:
//   4 (pt-1) + 16 (day number) + 2 (mt-0.5)
//   + 4n (2xs bars/dots) + 2(n-1) (gap-0.5) + 4 (pb-1)
//   = 24 + 6n, with a 32px floor (#4516: a tighter month; with several
//   locations the cells still grow to fit).
const monthCellHeight = computed(() => {
  return Math.max(32, 24 + 6 * maxIndicatorCount.value)
})

// ONE shared location card (#3895) instead of one UPopover per indicator per day.
// The card has no trigger, so reka never closes it by itself — createHoverCard owns
// the open/close timing and we close it on period/view change, scroll and unmount.
const cardState = shallowReactive<{ open: boolean, anchor?: HTMLElement, data?: IndicatorData }>({ open: false })
const card = createHoverCard<IndicatorData>({
  openDelay: 300,
  closeDelay: 100,
  onChange: s => Object.assign(cardState, s),
})
watch([date, currentView], () => card.close())
// Target-less form: the window in the browser, nothing on the server.
useEventListener('scroll', card.close, { capture: true, passive: true })
onBeforeUnmount(card.close)
</script>

<template>
  <div :class="flatMonth && currentView === 'month' ? 'contents' : 'flex flex-col gap-3'">
    <!-- Week View -->
    <CroutonCalendarWeek
      v-if="currentView === 'week'"
      v-model:date="date"
      size="md"
      :selected-date="selectedDate"
      :active-date="creatingAtDate"
      :is-date-disabled="isDateUnavailable ? isDayUnavailable : undefined"
      :hold-key="maxIndicatorCount"
      @select="onWeekSelect"
      @today="emit('today')"
    >
      <template v-if="$slots['header-start']" #header-start>
        <slot name="header-start" />
      </template>
      <template v-if="$slots['header-end']" #header-end>
        <slot name="header-end" />
      </template>

      <!-- Add booking tab (slides down from under the date block on hover) -->
      <!-- Deliberately a raw button (#1410): a calendar hover cell whose
           geometry (absolute slide-down tab under the date block) and
           booked-state colors are the widget itself — no Nuxt UI equivalent.
           Colors use semantic tokens where possible. -->
      <template #day-action="{ jsDate, weekday, dayNumber }">
        <button
          v-if="!isCreatingDate(jsDate)"
          type="button"
          :disabled="isDayFullyBooked(jsDate)"
          :aria-label="t(isDayFullyBooked(jsDate) ? 'bookings.weekStrip.fullyBookedDay' : 'bookings.weekStrip.addBookingDay', { day: `${weekday} ${dayNumber}` })"
          class="absolute bottom-0 left-0 right-0 translate-y-0 flex items-center justify-center h-6 rounded-b-lg opacity-0 transition-all duration-200 ease-out group-hover:translate-y-4 group-hover:opacity-100 z-10"
          :class="isDayFullyBooked(jsDate)
            ? 'bg-neutral-700 cursor-default'
            : 'bg-primary cursor-pointer hover:bg-primary/80 active:scale-[0.98]'"
          @click="!isDayFullyBooked(jsDate) && onWeekDayClick(jsDate)"
        >
          <UIcon
            :name="isDayFullyBooked(jsDate) ? 'i-lucide-check' : 'i-lucide-plus'"
            class="size-3.5"
            :class="isDayFullyBooked(jsDate) ? 'text-neutral-500' : 'text-neutral-300'"
          />
        </button>
      </template>

      <template #day="{ jsDate }">
        <div class="flex flex-col gap-1 mt-1 min-h-[12px] w-fit mx-auto">
          <!-- Still loading: a skeleton dot, not an empty day (#5256) -->
          <USkeleton v-if="loading" class="h-2 w-6 rounded-full" data-loading />
          <!-- Hovering opens the ONE shared location card below (#3895) -->
          <div
            v-for="indicator in getIndicatorsForDate(jsDate)"
            :key="indicator.locationId"
            @pointerenter="(e: PointerEvent) => card.triggerEnter(e, e.currentTarget as HTMLElement, indicator)"
            @pointerleave="card.triggerLeave"
          >
            <CroutonBookingsSlotIndicator
              :slots="indicator.slots"
              :booked-slot-ids="indicator.bookedSlotIds"
              :partial-slot-ids="indicator.partialSlotIds"
              :cancelled-slot-ids="indicator.cancelledSlotIds"
              :bookings="indicator.bookings"
              :color="indicator.color"
              size="sm"
              :variant="indicator.slots.length >= maxSlotCount ? 'dots' : 'bars'"
              @hover-booking="(id) => emit('hoverBooking', id)"
            />
          </div>
        </div>
      </template>
    </CroutonCalendarWeek>

    <!-- Month View -->
    <!-- hold-key: picking a location tab shrinks the cells, so the strip's held height is measured again (#4516) -->
    <CroutonCalendarMonth
      v-else
      v-model:date="date"
      :class="flatMonth ? FLAT_MONTH : undefined"
      :data-flat-month="flatMonth ? '' : undefined"
      :hold-key="maxIndicatorCount"
      @select="onMonthSelect"
      @today="emit('today')"
    >
      <template v-if="$slots['header-start']" #header-start>
        <slot name="header-start" />
      </template>
      <template v-if="$slots['header-end']" #header-end>
        <slot name="header-end" />
      </template>
      <template #day="{ day, jsDate, neighbour }">
          <!-- Neighbour months: day number + dots only, so 3x stays cheap -->
          <div
            v-if="neighbour"
            class="w-full flex flex-col items-center justify-start pt-1 pb-1"
            :style="{ minHeight: `${monthCellHeight}px` }"
          >
            <span class="text-xs font-medium" :class="hasBookings(jsDate) ? 'text-default' : 'text-muted'">
              {{ day.day }}
            </span>
            <CroutonBookingsSlotDayRows class="mt-0.5" :indicators="getIndicatorsForDate(jsDate)" size="2xs" />
          </div>
          <!-- Presentation only — day activation (mouse + keyboard) arrives via
               CroutonCalendarMonth's cellTrigger button → onMonthSelect.
               `transition`, not `transition-all`: a min-height change must not animate,
               or the month's held height is re-measured mid-shrink and keeps the old height (#4516).
               A day with bookings gets no background of its own (#4516): a permanent tint read as
               "still highlighted" after another day was tapped, and it hid the selected background. -->
          <div
            v-else
            class="group relative w-full flex flex-col items-center justify-start pt-1 pb-1 rounded-md transition duration-200"
            :style="{ minHeight: `${monthCellHeight}px` }"
            :class="[
              isDayUnavailable(jsDate)
                ? 'opacity-40 bg-muted/10'
                : isCreatingDate(jsDate)
                  ? 'bg-elevated shadow-md'
                  : isDayHighlighted(jsDate)
                    ? 'bg-elevated shadow-sm'
                    : 'hover:bg-elevated/80',
              hasBookings(jsDate) && !isDayUnavailable(jsDate)
                ? 'cursor-pointer'
                : '',
            ]"
            :title="getDayBlockedReason(jsDate) || undefined"
          >
            <!-- Day number -->
            <span
              class="text-xs font-medium transition-colors"
              :class="[
                isDayUnavailable(jsDate)
                  ? 'text-muted line-through'
                  : isDayHighlighted(jsDate)
                    ? 'text-primary'
                    : hasBookings(jsDate)
                      ? 'text-default'
                      : 'text-muted',
              ]"
            >
              {{ day.day }}
            </span>

            <!-- Slot indicators (all locations) -->
            <div class="flex flex-col gap-0.5 mt-0.5 w-fit mx-auto">
              <!-- Still loading: a skeleton dot, not an empty day (#5256) -->
              <USkeleton v-if="loading" class="h-1.5 w-4 rounded-full" data-loading />
              <div
                v-for="indicator in getIndicatorsForDate(jsDate)"
                :key="indicator.locationId"
                @pointerenter="(e: PointerEvent) => card.triggerEnter(e, e.currentTarget as HTMLElement, indicator)"
                @pointerleave="card.triggerLeave"
              >
                <CroutonBookingsSlotIndicator
                  :slots="indicator.slots"
                  :booked-slot-ids="indicator.bookedSlotIds"
                  :partial-slot-ids="indicator.partialSlotIds"
                  :cancelled-slot-ids="indicator.cancelledSlotIds"
                  :bookings="indicator.bookings"
                  :color="indicator.color"
                  size="2xs"
                  :variant="indicator.slots.length >= maxSlotCount ? 'dots' : 'bars'"
                  @hover-booking="(id) => emit('hoverBooking', id)"
                />
              </div>
            </div>

            <!-- Add booking tab (slides down from under the date block on hover) -->
            <!-- Deliberately a raw button (#1410): a calendar hover cell whose
                 geometry (absolute slide-down tab under the date block) and
                 booked-state colors are the widget itself — no Nuxt UI equivalent.
                 Colors use semantic tokens where possible.
                 Only on devices that can hover (#4516): on a touch screen the strip is
                 display:none, so a tap anywhere on the day selects it (no hidden hit area). -->
            <button
              v-if="!isCreatingDate(jsDate)"
              type="button"
              :disabled="isDayFullyBooked(jsDate)"
              class="absolute bottom-0 left-0 right-0 translate-y-0 hidden [@media(hover:hover)]:flex items-center justify-center h-4 rounded-b-md opacity-0 transition-all duration-200 ease-out group-hover:translate-y-1 group-hover:opacity-100 z-10"
              :class="isDayFullyBooked(jsDate)
                ? 'bg-neutral-700 cursor-default'
                : 'bg-primary cursor-pointer hover:bg-primary/80 active:scale-[0.98]'"
              @click.stop="!isDayFullyBooked(jsDate) && emit('dayClick', jsDate)"
            >
              <UIcon
                :name="isDayFullyBooked(jsDate) ? 'i-lucide-check' : 'i-lucide-plus'"
                class="size-2.5"
                :class="isDayFullyBooked(jsDate) ? 'text-neutral-500' : 'text-neutral-300'"
              />
            </button>
          </div>
      </template>
    </CroutonCalendarMonth>

    <!-- ONE shared location card for every indicator (#3895): positioned on the
         hovered indicator via `reference`; createHoverCard owns open/close. -->
    <UPopover
      mode="hover"
      :open="cardState.open"
      :reference="cardState.anchor"
      :content="{ side: 'top', sideOffset: 8 }"
      @update:open="(v: boolean) => { if (!v) card.close() }"
    >
      <template #content>
        <div
          v-if="cardState.data"
          class="p-3 min-w-44 max-w-60"
          @pointerenter="card.cardEnter"
          @pointerleave="card.cardLeave"
        >
          <div class="flex items-center gap-2">
            <span class="size-2.5 rounded-full shrink-0" :style="{ backgroundColor: cardState.data.color }" />
            <span class="text-sm font-medium text-highlighted truncate">{{ cardState.data.locationTitle }}</span>
          </div>
          <p v-if="getLocationAddress(cardState.data.locationId)" class="text-xs text-muted mt-1">
            {{ getLocationAddress(cardState.data.locationId) }}
          </p>

          <!-- Per-slot breakdown: booked / stock summed over the listed products -->
          <div v-if="cardState.data.slotStatuses.length > 1 || (cardState.data.slotStatuses[0]?.capacity ?? 0) > 1" class="mt-2 flex flex-col gap-0.5">
            <div
              v-for="slot in cardState.data.slotStatuses"
              :key="slot.id"
              class="flex items-center justify-between gap-3 text-xs"
            >
              <span class="text-muted truncate">{{ slot.label }}</span>
              <span class="shrink-0 tabular-nums" :class="slot.isFull ? 'text-red-400' : 'text-dimmed'">
                {{ slot.bookedCount }} / {{ slot.capacity }}
              </span>
            </div>
          </div>

          <!-- Simple count for single all-day slot with capacity 1 -->
          <p v-else class="text-xs text-dimmed mt-1">
            {{ cardState.data.bookings.length > 0 ? (t as any)('bookings.calendar.bookingCount', { count: cardState.data.bookings.length }, cardState.data.bookings.length) : t('bookings.calendar.noBookings') }}
          </p>
        </div>
      </template>
    </UPopover>
  </div>
</template>
