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
 * The seven atomic blocks (`Layout/List.vue`, `Layout/Filters.vue`,
 * `Layout/Locations.vue`, `Layout/Map.vue`, `Layout/CalendarOnly.vue`,
 * `Layout/Create.vue`, `Layout/Chart.vue`) take props and emit events; the feeds below map this store
 * to them (#3651, #3652, #2562, #4948). One new-booking form shows per copy, where it was opened (list or card);
 * a calendar `create` tap: card, else list, else pop-up (#4879). The calendar's
 * week/month view is the block's own state, not `calendarView` (owner, 2 Dec, #3652).
 *
 * The « Calendar » block (`LayoutCalendar.vue`, #5256) composes five of those blocks;
 * its `bookings-calendar` feed hands it each part's feed props and routes each part's
 * events back through a `part(blockId, event, ...args)` event.
 */
import { inject, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { CroutonLayoutStoreDefinition } from '@fyit/crouton-core/app/types/layout'
import type { Booking, LocationData, SettingsData } from '../types/booking'
import { createBookingsStore, type BookingsFilterState, type BookingsStore, type StartCreateResult } from '../composables/useBookingsStore'
import { useBookingsList } from '../composables/useBookingsList'
import { locationsFor } from './location-tabs'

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
  /** « Carte » (#5256): the Options block writes it; the Map block follows it while an Options block is mounted. */
  showMap: Ref<boolean>
  /** How many Options blocks on this copy are mounted — the Map block follows `showMap` only then. */
  optionsReaders: Ref<number>
  /** Preview mode: new bookings can't be made. */
  readOnly: Ref<boolean>
  /** How many New booking blocks on this copy are mounted. */
  createReaders: Ref<number>
  /** A new booking was saved: close the form and reload (from a New booking card: also show it). */
  saved: () => Promise<void>
  /** Where the current new booking was opened: `'list'`, `'card'`, or the tapping calendar's id. */
  createOrigin: Ref<string | null>
  loading: ComputedRef<boolean> | Ref<boolean>
  error: ComputedRef<unknown> | Ref<unknown>
  reload: () => Promise<unknown>
  /**
   * Start a new booking on `date` (or say why not). `origin` — `'list'`, `'card'` or a
   * calendar's id — is recorded as `createOrigin` only when it started (#4879).
   */
  newBooking: (date: Date, origin?: string) => StartCreateResult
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

/** Where the new-booking form shows on this copy (#4879): the card or the list. The pop-up is `createPopupFor`. */
export function formPlace(x: FormPlaceInput): 'card' | 'list' | null {
  if (x.creatingAt === null) return null
  return cardShowsForm(x) ? 'card' : 'list'
}

type FormPlaceInput = { creatingAt: Date | null, createReaders: number, listReaders: number, createOrigin: string | null }

/** A form opened from a mounted list stays in it. */
const listOwnsForm = (x: FormPlaceInput) => x.createOrigin === 'list' && x.listReaders > 0
/** A mounted card shows every other form (opened from it or a calendar). */
const cardShowsForm = (x: FormPlaceInput) => x.createReaders > 0 && !listOwnsForm(x)

/** Why a new booking could not start, said as a warning (the other refusals stay silent, as in Panel). */
const START_WARNINGS: Partial<Record<StartCreateResult, { title: string, description: string }>> = {
  'no-locations': { title: 'bookings.notifications.noLocations', description: 'bookings.notifications.noLocationsDescription' },
  'full': { title: 'bookings.notifications.allSlotsTaken', description: 'bookings.notifications.allSlotsTakenDescription' },
}

const placeOf = (s: BookingsLayoutStore) => formPlace({
  creatingAt: s.creatingAt.value,
  createReaders: s.createReaders.value,
  listReaders: s.listReaders.value,
  createOrigin: s.createOrigin.value,
})

/** A calendar day was tapped; `origin` is the tapping calendar's id. */
const TAP_ACTIONS: Record<DateTapAction, (s: BookingsLayoutStore, date: Date, origin?: string) => void> = {
  list: (s, date) => s.selectDay(date),
  none: () => {},
  // a refused tap (closed / full / read-only / no locations) changes nothing (#4879)
  create: (s, date, origin) => { s.newBooking(date, origin) },
}

export function tapDay(s: BookingsLayoutStore, date: Date | null | undefined, mode: unknown, origin?: string) {
  if (date) TAP_ACTIONS[resolveDateTap(mode, s.listReaders.value > 0)](s, date, origin)
}

/** The blocks the « Calendar » block composes (#5256), top to bottom. */
const CALENDAR_PARTS = ['bookings-locations', 'bookings-filters', 'bookings-calendar-only', 'bookings-map', 'bookings-list'] as const

export const bookingsLayoutStore: CroutonLayoutStoreDefinition<BookingsLayoutStore> = {
  id: 'bookings',
  // Group setting (#5264): a group shows the team's bookings or only the signed-in user's.
  optionsSchema: [
    {
      name: 'scope',
      type: 'select',
      label: 'Bookings shown',
      default: 'team',
      options: [
        { label: 'Team bookings', value: 'team' },
        { label: 'My bookings', value: 'personal' },
      ],
    },
  ],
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

    const listReaders = ref(0)
    const createReaders = ref(0)
    const showMap = ref(false)
    const optionsReaders = ref(0)
    const createOrigin = ref<string | null>(null)

    function newBooking(date: Date, origin?: string): StartCreateResult {
      const result = store.startCreate(date)
      if (result === 'started') createOrigin.value = origin ?? createOrigin.value
      warnRefused(result)
      return result
    }

    function warnRefused(result: StartCreateResult) {
      const warning = START_WARNINGS[result]
      if (warning) notify.warning(t(warning.title), { description: t(warning.description) })
    }

    // Same safety net as Panel: the `created` event can be lost when the refresh
    // unmounts the create card mid-propagation, so the cart's signal also closes it.
    function blockedReason(date: Date): string | null {
      const reason = store.closedReason(date)
      if (!reason) return null
      if (reason.kind === 'blocked') return reason.reason || t('bookings.calendar.blocked')
      return t('bookings.calendar.closed')
    }

    /**
     * A new booking was saved. From a New booking card the form sits apart from the list
     * and calendar, so a booking months ahead was saved out of sight (PR #4840 review):
     * then select its day — the list scrolls there and highlights it, the calendar shows
     * its week/month — and say so. A form inside the list keeps its scroll-only finish.
     * Where the form was is read before `finishCreate` clears the date (#4879).
     */
    async function saved() {
      const fromCard = formPlace({
        creatingAt: store.creatingAt.value,
        createReaders: createReaders.value,
        listReaders: listReaders.value,
        createOrigin: createOrigin.value,
      }) === 'card'
      const date = await store.finishCreate(list.refresh)
      if (date && fromCard) showSavedDay(date)
    }

    function showSavedDay(date: Date) {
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
      listReaders,
      showMap,
      optionsReaders,
      readOnly,
      createReaders,
      saved,
      createOrigin,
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
        // the form shows where it was opened (list or card); a calendar `create` tap: card, else list, else pop-up (#4879)
        creatingAt: placeOf(s) === 'list' ? s.creatingAt.value : null,
        isDayFullyBooked: s.isFullyBooked,
      }),
      events: {
        dateClick: (s, d: Date) => s.selectDay(d),
        newBooking: (s, d: Date) => { s.newBooking(d, 'list') },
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
        // still loading: skeleton dots, not empty days (#5256)
        loading: s.loading.value,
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
        // only when the form was opened here or by a calendar tap (#4879)
        creatingAt: placeOf(s) === 'card' ? s.creatingAt.value : null,
        activeLocationFilter: s.filters.value.locations,
        isDateUnavailable: (d: Date) => s.closedReason(d) !== null || s.isFullyBooked(d),
        readOnly: s.readOnly.value,
        // the picker's dots: same sources as the calendar feed (#4948)
        bookings: s.calendarBookings.value,
        locations: s.locations.value,
        filters: s.filters.value,
      }),
      events: {
        newBooking: (s, d: Date) => { s.newBooking(d, 'card') },
        created: s => { s.saved() },
        cancel: s => s.cancelCreate(),
        // a card mounted / unmounted on this copy: it shows a form opened from it or a calendar; a list-opened one stays in the list (#4879)
        attach: s => { s.createReaders.value++ },
        detach: s => { s.createReaders.value = Math.max(0, s.createReaders.value - 1) },
      },
    },
    // The Options block (#5256, id kept from Filters): Show cancelled + « Carte ».
    'bookings-filters': {
      props: s => ({
        filters: s.filters.value,
        locations: s.locations.value,
        showMap: s.showMap.value,
      }),
      events: {
        'update:filters': (s, f: BookingsFilterState) => { s.filters.value = { ...f } },
        'update:showMap': (s, v: boolean) => { s.showMap.value = !!v },
        // an Options block mounted / unmounted on this copy: the Map follows `showMap` only then
        attach: s => { s.optionsReaders.value++ },
        detach: s => { s.optionsReaders.value = Math.max(0, s.optionsReaders.value - 1) },
      },
    },
    'bookings-locations': {
      props: s => ({
        locations: s.locations.value,
        selectedLocations: s.filters.value.locations,
        canManageLocations: s.canManageLocations.value,
        // still loading: skeleton tabs/rows, never the no-locations prompt (#5256)
        loading: s.loading.value,
      }),
      events: {
        'toggle-location': (s, id: string) => s.toggleLocation(id),
        // the `tabs` look (#5256): a tab picks one location, « Tous » clears it
        'update:locations': (s, v: string | null) => { s.filters.value = { ...s.filters.value, locations: locationsFor(v) } },
        'add-location': s => s.addLocation(),
        'edit-location': (s, loc: { id: string }) => s.editLocation(loc),
      },
    },
    // The chart (#2604): the filters go to the chart endpoint as its query, and the
    // scope adds `mine=true` on a personal copy — so it counts what the list shows.
    'bookings-chart': {
      props: s => ({
        filters: s.filters.value,
        scope: s.scope,
      }),
    },
    // The map (#4948): same wiring as the locations list — a pin tap sets the one-location filter.
    'bookings-map': {
      props: s => ({
        locations: s.locations.value,
        selectedLocations: s.filters.value.locations,
        // #5256: with an Options block on this copy the map follows « Carte »; alone it always shows
        followShowMap: s.optionsReaders.value > 0,
        showMap: s.showMap.value,
        // still loading: a skeleton box, not the no-coordinates hint (#5256)
        loading: s.loading.value,
      }),
      events: {
        'toggle-location': (s, id: string) => s.toggleLocation(id),
      },
    },
    // The « Calendar » block (#5256): one props object per part, built from that part's own
    // feed on the same copy, and one `part` event routing each child event to that feed.
    'bookings-calendar': {
      props: s => ({
        parts: Object.fromEntries(CALENDAR_PARTS.map(id => [id, bookingsLayoutStore.feeds[id]!.props?.(s) ?? {}])),
      }),
      events: {
        part: (s, blockId: string, event: string, ...args: unknown[]) =>
          bookingsLayoutStore.feeds[blockId]?.events?.[event]?.(s, ...args),
      },
    },
  },
}
