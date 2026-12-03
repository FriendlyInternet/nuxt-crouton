/**
 * The `bookings` layout store (#3651) — what a composed bookings page's blocks are
 * fed from. Registered by `plugins/layout-stores.ts`.
 *
 * One copy per source a layout names: `bookings` (the team's bookings) or e.g.
 * `bookings#mine` with `{ scope: 'personal' }` in the layout's `sources` map.
 * Scope is the SOURCE's option, not a per-block setting. `setup` runs once per
 * copy inside the layout store scope's own setup, so the data loads once and is
 * owned by a component that does not remount when panes stack.
 *
 * The five atomic blocks (`Layout/List.vue`, `Layout/Filters.vue`,
 * `Layout/Locations.vue`, `Layout/CalendarOnly.vue`, `Layout/Create.vue`) take
 * props and emit events; the feeds below map this store to them (#3651, #3652,
 * #2562). One new-booking form shows per copy: in a New booking block if one is
 * mounted, else in the list, else in a pop-up from the calendar that was tapped. The calendar's week/month
 * view is the block's own state, not `calendarView` (owner, 2 Dec, #3652).
 */
import { inject, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { CroutonLayoutStoreDefinition } from '@fyit/crouton-core/app/types/layout'
import type { Booking, LocationData, SettingsData } from '../types/booking'
import { createBookingsStore, type BookingsFilterState, type BookingsStore } from '../composables/useBookingsStore'
import { useBookingsList } from '../composables/useBookingsList'

export interface BookingsLayoutStore extends BookingsStore {
  scope: 'team' | 'personal'
  bookings: ComputedRef<Booking[]>
  /** Everything taking a slot — what the calendar marks (the whole team in personal scope). */
  calendarBookings: ComputedRef<Booking[]>
  locations: ComputedRef<LocationData[]>
  settings: ComputedRef<SettingsData | null>
  /** The calendar tooltip for a closed / blocked day, or null when it is open. */
  blockedReason: (date: Date) => string | null
  /** How many list blocks on this copy are mounted — a calendar's Automatic date tap reads it. */
  listReaders: Ref<number>
  /** Preview mode: new bookings can't be made. */
  readOnly: Ref<boolean>
  /** How many New booking blocks on this copy are mounted. */
  createReaders: Ref<number>
  /** A new booking was saved: close the form and reload (from a New booking card: also show it). */
  saved: () => Promise<void>
  /** Id of the calendar whose tap started the current new booking. */
  createOrigin: Ref<string | null>
  loading: ComputedRef<boolean> | Ref<boolean>
  error: ComputedRef<unknown> | Ref<unknown>
  reload: () => Promise<unknown>
  /** The list's "+ New booking" row was tapped: start the create card (or say why not). */
  newBooking: (date: Date) => void
  canManageLocations: Ref<boolean> | ComputedRef<boolean>
  addLocation: () => void
  editLocation: (loc: { id: string }) => void
}

export type DateTapMode = 'auto' | 'list' | 'none' | 'create'

/**
 * What a calendar day tap does (#3652, #2562): `list` scrolls the list to it,
 * `none` does nothing, `create` opens the new-booking form. Anything else (`auto`,
 * missing, a bad saved value) scrolls the list when a list reads the same store
 * copy, else opens the new-booking form (owner rule, 11 Nov, epic #2561:
 * "Auto = list if one is on the page, else popup").
 */
type DateTapAction = 'list' | 'none' | 'create'
const FIXED_TAPS = new Map<unknown, DateTapAction>([['list', 'list'], ['none', 'none'], ['create', 'create']])

export function resolveDateTap(mode: unknown, hasList: boolean): DateTapAction {
  return FIXED_TAPS.get(mode) ?? (hasList ? 'list' : 'create')
}

/**
 * Which calendar shows the new-booking form as a pop-up (#2562): only when a booking
 * is being made and neither a New booking block nor a list on the copy shows it —
 * then the calendar whose tap started it. Null means no pop-up anywhere.
 */
export function createPopupFor(x: { creatingAt: Date | null, createReaders: number, listReaders: number, createOrigin: string | null }): string | null {
  return x.creatingAt !== null && x.createReaders === 0 && x.listReaders === 0 ? x.createOrigin : null
}

/** A calendar day was tapped; `origin` is the tapping calendar's id. */
const TAP_ACTIONS: Record<DateTapAction, (s: BookingsLayoutStore, date: Date, origin?: string) => void> = {
  list: (s, date) => s.selectDay(date),
  none: () => {},
  create: (s, date, origin) => {
    s.createOrigin.value = origin || s.createOrigin.value
    s.newBooking(date)
  },
}

export function tapDay(s: BookingsLayoutStore, date: Date | null | undefined, mode: unknown, origin?: string) {
  if (date) TAP_ACTIONS[resolveDateTap(mode, s.listReaders.value > 0)](s, date, origin)
}

export const bookingsLayoutStore: CroutonLayoutStoreDefinition<BookingsLayoutStore> = {
  id: 'bookings',
  setup(ctx) {
    const scope = ctx.options.scope === 'personal' ? 'personal' : 'team'
    const list = useBookingsList({ scope })
    // Preview mode — injected by the admin page, the same way Panel gets it.
    // (`?? ref(false)`: `inject` gives undefined when there is no component, e.g. a unit test.)
    const readOnly = inject<Ref<boolean>>('bookings-preview-mode', ref(false)) ?? ref(false)
    const store = createBookingsStore({
      bookings: list.bookings,
      calendarBookings: list.calendarBookings,
      locations: list.locations,
      readOnly,
    })

    const notify = useNotify()
    const { t, locale } = useT()
    // Managing locations is the `bookings:manage` site permission (#4105)
    const isAdmin = useCan('bookings:manage')
    const { open: openCroutonForm } = useCrouton()

    function newBooking(date: Date) {
      const result = store.startCreate(date)
      if (result === 'no-locations') {
        notify.warning(t('bookings.notifications.noLocations'), {
          description: t('bookings.notifications.noLocationsDescription'),
        })
      }
      else if (result === 'full') {
        notify.warning(t('bookings.notifications.allSlotsTaken'), {
          description: t('bookings.notifications.allSlotsTakenDescription'),
        })
      }
    }

    // Same safety net as Panel: the `created` event can be lost when the refresh
    // unmounts the create card mid-propagation, so the cart's signal also closes it.
    function blockedReason(date: Date): string | null {
      const reason = store.closedReason(date)
      if (!reason) return null
      if (reason.kind === 'blocked') return reason.reason || t('bookings.calendar.blocked')
      return t('bookings.calendar.closed')
    }

    const createReaders = ref(0)

    /**
     * A new booking was saved. From a New booking card the form sits apart from the list
     * and calendar, so a booking months ahead was saved out of sight (PR #4840 review):
     * then select its day — the list scrolls there and highlights it, the calendar shows
     * its week/month — and say so. A form inside the list keeps its scroll-only finish.
     */
    async function saved() {
      const fromCard = createReaders.value > 0
      const date = await store.finishCreate(list.refresh)
      if (!date || !fromCard) return
      store.selectDate(date)
      const day = new Intl.DateTimeFormat(locale?.value || 'en', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(date)
      notify.success(t('bookings.createCard.savedFor', { params: { date: day } }))
    }

    const { lastBookingCreatedAt } = useBookingCart()
    watch(lastBookingCreatedAt, (ts) => {
      if (ts && store.creatingAt.value) saved()
    })

    return {
      ...store,
      scope,
      bookings: list.bookings,
      calendarBookings: list.calendarBookings,
      locations: list.locations,
      settings: list.settings,
      blockedReason,
      listReaders: ref(0),
      readOnly,
      createReaders,
      saved,
      createOrigin: ref<string | null>(null),
      loading: list.loading,
      error: list.error,
      reload: list.refresh,
      newBooking,
      canManageLocations: isAdmin,
      addLocation: () => openCroutonForm('create', 'bookingsLocations', [], 'slideover'),
      editLocation: (loc: { id: string }) => openCroutonForm('update', 'bookingsLocations', [loc.id], 'slideover'),
    }
  },
  feeds: {
    'bookings-list': {
      props: s => ({
        bookings: s.filteredBookings.value,
        loading: s.loading.value,
        error: s.error.value,
        highlightedBookingId: s.hoveredBookingId.value,
        selectedDate: s.selectedDate.value,
        scrollTarget: s.scrollTarget.value,
        hasActiveFilters: s.hasActiveFilters.value,
        activeLocationFilter: s.filters.value.locations,
        // a New booking block on this copy shows the form instead (#2562)
        creatingAt: s.createReaders.value > 0 ? null : s.creatingAt.value,
        isDayFullyBooked: s.isFullyBooked,
      }),
      events: {
        dateClick: (s, d: Date) => s.selectDay(d),
        newBooking: (s, d: Date) => s.newBooking(d),
        created: s => { s.finishCreate(s.reload) },
        cancel: s => s.cancelCreate(),
        // a booking was edited or cancelled in the list (#4562)
        updated: s => { s.reload() },
        // a list mounted / unmounted on this copy (#3652): `auto` date taps follow it
        attach: s => { s.listReaders.value++ },
        detach: s => { s.listReaders.value = Math.max(0, s.listReaders.value - 1) },
      },
    },
    // No `view` prop: it would override the block's "Start in" setting, and the
    // week/month view is the block's own state (#3652).
    'bookings-calendar-only': {
      props: s => ({
        bookings: s.calendarBookings.value,
        locations: s.locations.value,
        settings: s.settings.value,
        filters: s.filters.value,
        selectedDate: s.selectedDate.value,
        creatingAtDate: s.creatingAt.value,
        date: s.shownDate.value,
        isDateUnavailable: (d: Date) => s.closedReason(d) !== null,
        getBlockedReason: s.blockedReason,
        // the one calendar that shows the form as a pop-up, or null (#2562)
        createPopupFor: createPopupFor({
          creatingAt: s.creatingAt.value,
          createReaders: s.createReaders.value,
          listReaders: s.listReaders.value,
          createOrigin: s.createOrigin.value,
        }),
        activeLocationFilter: s.filters.value.locations,
      }),
      events: {
        select: (s, d: Date | null, mode: unknown, id: unknown) => tapDay(s, d, mode, id as string),
        dayClick: (s, d: Date, mode: unknown, id: unknown) => tapDay(s, d, mode, id as string),
        created: s => { s.finishCreate(s.reload) },
        cancel: s => s.cancelCreate(),
        'update:filters': (s, f: BookingsFilterState) => { s.filters.value = { ...f } },
        hoverBooking: (s, id: string | null) => s.hover(id),
        today: s => s.goToToday(),
        'update:date': (s, d: Date) => s.showPeriod(d),
      },
    },
    // The New booking card (#2562): a day picker, or the form once a day is chosen.
    'bookings-create': {
      props: s => ({
        creatingAt: s.creatingAt.value,
        activeLocationFilter: s.filters.value.locations,
        isDateUnavailable: (d: Date) => s.closedReason(d) !== null || s.isFullyBooked(d),
        readOnly: s.readOnly.value,
      }),
      events: {
        newBooking: (s, d: Date) => s.newBooking(d),
        created: s => { s.saved() },
        cancel: s => s.cancelCreate(),
        // a card mounted / unmounted on this copy: the list hides its own form while one is up
        attach: s => { s.createReaders.value++ },
        detach: s => { s.createReaders.value = Math.max(0, s.createReaders.value - 1) },
      },
    },
    'bookings-filters': {
      props: s => ({
        filters: s.filters.value,
        locations: s.locations.value,
        canManageLocations: s.canManageLocations.value,
      }),
      events: {
        'update:filters': (s, f: BookingsFilterState) => { s.filters.value = { ...f } },
        'add-location': s => s.addLocation(),
        'edit-location': (s, loc: { id: string }) => s.editLocation(loc),
      },
    },
    'bookings-locations': {
      props: s => ({
        locations: s.locations.value,
        selectedLocations: s.filters.value.locations,
      }),
      events: {
        'toggle-location': (s, id: string) => s.toggleLocation(id),
      },
    },
  },
}
