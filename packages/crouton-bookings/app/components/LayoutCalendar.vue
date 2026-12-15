<script setup lang="ts">
/**
 * CroutonBookingsLayoutCalendar — the « Calendar » layout block (Sprint 4, #709),
 * the compound surface the deterministic layout pass reaches for when a bookings
 * collection is present → a "calendar-primary" arrangement.
 *
 * Since #5256 it is a fixed arrangement of the small bookings blocks, in the
 * Panel's order, one column at every width:
 *   1. top row — Locations (`look: 'tabs'`) + Options. The tabs take all the free
 *      width; this block's own container query sizes the Options column: a narrow
 *      block gives it just the ⚙︎ (2.5rem), a wide one (`@xl`) at least 16rem — so
 *      Options' own query (`@3xs`) sees a real width and shows its buttons.
 *   2. Calendar (only), starting in week view with the fold handle, at its natural
 *      height with no scroll of its own
 *   3. Map (only while « Carte » is on) + List, in one scroll area handed to the
 *      List as its `scrollRoot`; it keeps at least 12rem
 *
 * Sticky top (#5256 fix round, owner 15 Dec): the top row and, in week view, the calendar
 * row sit in one `sticky top-0` wrapper with the block's background, so they stay on
 * screen while the list scrolls by. In month view the wrapper becomes `contents` and
 * only the top row sticks; the month grid scrolls away with the list. (Keeping the
 * same wrapper in both views means switching never remounts the calendar.)
 *
 * Height-bound or not: the layout box makes the block root a scroll container
 * (`overflow-auto`) only when the box has a fixed height (Standard / Screen height,
 * or the editor). Read once on mount from the root's computed `overflow-y` — no
 * width/height reading:
 *   - bound → Map + List scroll in their own area (the List's `scrollRoot`, min 12rem);
 *     when the fixed rows don't fit (month view in a short box) the whole block
 *     scrolls as one with the sticky part on top, so the list is never out of reach.
 *   - not bound (a box that grows with its content, #5286) → Map + List keep their
 *     natural height with no scroll of their own; the page scroll is the List's
 *     scroll root (`'page'`), and the sticky part sticks to the page.
 *
 * Props in, events out, like every block: the `bookings-calendar` feed hands it each
 * part's feed props in `parts` (keyed by block id), and every child event re-emits
 * as `part(blockId, event, ...args)` — the store routes it to that part's feed. The
 * scope is the store copy's option, not a prop. Without a feed (page editor, builder
 * canvas) every part uses its own empty defaults.
 *
 * It renders no `CroutonBookingsPanel` and nothing from crouton-layout: bookings
 * must not depend on the layout package.
 */
import { computed, onMounted, ref } from 'vue'

type PartId = 'bookings-locations' | 'bookings-filters' | 'bookings-calendar-only' | 'bookings-map' | 'bookings-list'

withDefaults(defineProps<{
  /** Each part block's feed props, keyed by block id (from the bookings-calendar feed) */
  parts?: Partial<Record<PartId, Record<string, unknown>>>
  /** Carried for registry symmetry with the data blocks. */
  collection?: string
}>(), {
  parts: () => ({}),
  collection: undefined,
})

const emit = defineEmits<{
  part: [blockId: string, event: string, ...args: unknown[]]
}>()

const root = ref<HTMLElement | null>(null)
const scrollArea = ref<HTMLElement | null>(null)
/** Calendar (only) exposes its own week/month view (it emits nothing for it, #3652); it starts in week. */
const calendar = ref<{ view?: 'week' | 'month' } | null>(null)
const view = computed(() => (calendar.value?.view === 'month' ? 'month' : 'week'))
/** Whether the box gives the block a fixed height (it then makes the root a scroll container). */
const bound = ref(true)
onMounted(() => {
  const y = root.value ? getComputedStyle(root.value).overflowY : ''
  bound.value = y === 'auto' || y === 'scroll' || y === 'hidden' || y === 'clip'
})

/** Listeners for one part: each event re-emits as `part` with the block id. */
function on(blockId: PartId, events: string[]): Record<string, (...args: unknown[]) => void> {
  return Object.fromEntries(events.map(event => [event, (...args: unknown[]) => emit('part', blockId, event, ...args)]))
}

const LOCATIONS_EVENTS = ['update:locations', 'add-location', 'edit-location', 'toggle-location']
const OPTIONS_EVENTS = ['update:filters', 'update:showMap', 'attach', 'detach']
const CALENDAR_EVENTS = ['select', 'dayClick', 'created', 'cancel', 'update:filters', 'hoverBooking', 'today', 'update:date']
const MAP_EVENTS = ['toggle-location']
const LIST_EVENTS = ['dateClick', 'newBooking', 'created', 'cancel', 'updated', 'attach', 'detach']
</script>

<template>
  <div ref="root" class="@container flex h-full min-h-0 flex-col" data-part-root>
    <div :class="view === 'week' ? 'sticky top-0 z-10 shrink-0 bg-default' : 'contents'" data-part="sticky">
      <div class="shrink-0 bg-default grid grid-cols-[minmax(0,1fr)_2.5rem] @xl:grid-cols-[minmax(0,1fr)_minmax(16rem,40%)] items-start gap-2 px-2 pt-2" :class="view === 'week' ? '' : 'sticky top-0 z-10'" data-part="top">
        <CroutonBookingsLayoutLocations
          v-bind="{ ...parts['bookings-locations'], look: 'tabs' }"
          v-on="on('bookings-locations', LOCATIONS_EVENTS)"
        />
        <CroutonBookingsLayoutFilters
          v-bind="parts['bookings-filters']"
          v-on="on('bookings-filters', OPTIONS_EVENTS)"
        />
      </div>
      <div class="shrink-0" data-part="calendar">
        <CroutonBookingsLayoutCalendarOnly
          ref="calendar"
          v-bind="{ ...parts['bookings-calendar-only'], dateTap: 'auto', view: 'week', allowViewSwitch: true, natural: true }"
          v-on="on('bookings-calendar-only', CALENDAR_EVENTS)"
        />
      </div>
    </div>
    <div ref="scrollArea" :class="bound ? 'flex-1 min-h-48 overflow-y-auto' : ''" data-part="scroll">
      <CroutonBookingsLayoutMap
        v-bind="parts['bookings-map']"
        v-on="on('bookings-map', MAP_EVENTS)"
      />
      <CroutonBookingsLayoutList
        v-bind="parts['bookings-list']"
        :scroll-root="bound ? scrollArea : 'page'"
        v-on="on('bookings-list', LIST_EVENTS)"
      />
    </div>
  </div>
</template>
