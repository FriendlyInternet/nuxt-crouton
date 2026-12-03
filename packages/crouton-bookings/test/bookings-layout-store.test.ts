/**
 * #3651 — the `bookings` layout store: one copy per source, scope comes from the
 * source's options, and the feeds map the store to the List / Filters /
 * Locations blocks. `useBookingsList` is mocked (it needs Nuxt's useFetch);
 * `useNotify` / `useT` / `useTeam` / `useCan` / `useCrouton` / `useBookingCart` are Nuxt
 * auto-imports, stubbed on globalThis as in `team-keyed-fetch.test.ts`. The
 * real `createBookingsStore` runs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import { bookingsLayoutStore, resolveDateTap, type BookingsLayoutStore } from '../app/utils/bookings-layout-store'

const listCalls: Array<{ scope?: string }> = []
let refresh = vi.fn(async () => {})
const bookingsData = ref<any[]>([])
const locationsData = ref<any[]>([])

vi.mock('../app/composables/useBookingsList', () => ({
  useBookingsList: (opts: { scope?: string } = {}) => {
    listCalls.push(opts)
    const bookings = computed(() => bookingsData.value)
    return {
      bookings,
      calendarBookings: bookings,
      locations: computed(() => locationsData.value),
      settings: computed(() => null),
      loading: computed(() => false),
      error: computed(() => null),
      refresh,
    }
  },
}))

const lastBookingCreatedAt = ref(0)
const opened: unknown[][] = []
const warnings: string[] = []

beforeEach(() => {
  listCalls.length = 0
  opened.length = 0
  warnings.length = 0
  refresh = vi.fn(async () => {})
  bookingsData.value = [
    { id: 'b1', date: '2026-11-20', status: 'confirmed', location: 'a' },
    { id: 'b2', date: '2026-11-21', status: 'cancelled', location: 'b' },
  ]
  locationsData.value = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
  const g = globalThis as any
  g.useNotify = () => ({ warning: (m: string) => warnings.push(m) })
  g.useT = () => ({ t: (k: string) => k })
  g.useTeam = () => ({ isAdmin: ref(true) })
  g.useCan = () => ref(true) // #4105 — `bookings:manage` permission
  g.useCrouton = () => ({ open: (...args: unknown[]) => opened.push(args) })
  g.useBookingCart = () => ({ lastBookingCreatedAt })
})

/** One copy, created the way the scope does it (inside a setup-like effect scope). */
function copy(source: string, options: Record<string, unknown> = {}): BookingsLayoutStore {
  let s!: BookingsLayoutStore
  effectScope().run(() => {
    s = bookingsLayoutStore.setup({ key: `layout-store:t:${source}`, source, options })
  })
  return s
}

const feed = (block: string) => bookingsLayoutStore.feeds[block]!
const props = (block: string, s: BookingsLayoutStore) => feed(block).props!(s)
const fire = (block: string, event: string, s: BookingsLayoutStore, ...args: unknown[]) => feed(block).events![event]!(s, ...args)

describe('bookings layout store (#3651)', () => {
  // covers: T2
  it('two copies (two composed layouts) never share filter state', () => {
    const one = copy('bookings')
    const two = copy('bookings')
    fire('bookings-locations', 'toggle-location', one, 'a')
    expect(one.filters.value.locations).toEqual(['a'])
    expect(two.filters.value.locations).toEqual([])
    fire('bookings-filters', 'update:filters', one, { statuses: [], locations: ['a'], showCancelled: true })
    expect(one.filters.value.showCancelled).toBe(true)
    expect(two.filters.value).toEqual({ statuses: [], locations: [], showCancelled: false })
  })

  // covers: T3
  it('loads with the source\'s scope: `bookings` → team, `bookings#mine` { scope: personal } → personal', () => {
    const team = copy('bookings')
    const mine = copy('bookings#mine', { scope: 'personal' })
    expect(listCalls).toEqual([{ scope: 'team' }, { scope: 'personal' }])
    expect(team.scope).toBe('team')
    expect(mine.scope).toBe('personal')
  })

  // covers: T4
  it('the list feed maps the shared interaction state onto the block props', () => {
    const s = copy('bookings')
    const day = new Date(2026, 10, 20)
    s.hover('b1')
    s.selectDay(day)
    const p = props('bookings-list', s)
    expect(p.highlightedBookingId).toBe('b1')
    expect(p.selectedDate).toBe(day)
    expect(p.scrollTarget).toEqual(day)
    expect(p.creatingAt).toBeNull()
    expect(p.loading).toBe(false)
    expect(p.error).toBeNull()
    expect(p.isDayFullyBooked).toBe(s.isFullyBooked)
    // Cancelled bookings are hidden until "show cancelled" is on.
    expect((p.bookings as any[]).map(b => b.id)).toEqual(['b1'])
  })

  // covers: T4
  it('active filters with no matching bookings give the "no matches" state', () => {
    const s = copy('bookings')
    locationsData.value = [...locationsData.value, { id: 'c', title: 'C' }]
    fire('bookings-locations', 'toggle-location', s, 'c')
    const p = props('bookings-list', s)
    expect(p.bookings).toEqual([])
    expect(p.hasActiveFilters).toBe(true)
    expect(p.activeLocationFilter).toEqual(['c'])
  })

  // covers: T4
  it('list events: dateClick selects the day, newBooking starts create, created finishes with reload, cancel clears', async () => {
    const s = copy('bookings')
    const day = new Date(2026, 10, 20)
    fire('bookings-list', 'dateClick', s, day)
    expect(s.selectedDate.value).toBe(day)

    fire('bookings-list', 'newBooking', s, day)
    expect(s.creatingAt.value).toBe(day)
    expect(props('bookings-list', s).creatingAt).toBe(day)

    fire('bookings-list', 'created', s)
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(s.creatingAt.value).toBeNull()

    fire('bookings-list', 'newBooking', s, day)
    fire('bookings-list', 'cancel', s)
    expect(s.creatingAt.value).toBeNull()
  })

  // #4562: an edit or cancel in the list must refresh the shared fetch
  it('list updated event reloads the store\'s useBookingsList', async () => {
    const s = copy('bookings')
    fire('bookings-list', 'updated', s)
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  // covers: T4
  it('newBooking with no locations warns instead of opening the form', () => {
    locationsData.value = []
    const s = copy('bookings')
    fire('bookings-list', 'newBooking', s, new Date(2026, 10, 20))
    expect(s.creatingAt.value).toBeNull()
    expect(warnings).toEqual(['bookings.notifications.noLocations'])
  })

  // covers: T4
  it('filters feed: props in, update:filters replaces the filters, location add/edit open the form', () => {
    const s = copy('bookings')
    expect(props('bookings-filters', s)).toEqual({
      filters: { statuses: [], locations: [], showCancelled: false },
      locations: locationsData.value,
      canManageLocations: true,
    })
    fire('bookings-filters', 'update:filters', s, { statuses: [], locations: [], showCancelled: true })
    expect(s.filters.value.showCancelled).toBe(true)
    expect((props('bookings-list', s).bookings as any[]).map(b => b.id)).toEqual(['b1', 'b2'])
    fire('bookings-filters', 'add-location', s)
    fire('bookings-filters', 'edit-location', s, { id: 'a' })
    expect(opened).toEqual([
      ['create', 'bookingsLocations', [], 'slideover'],
      ['update', 'bookingsLocations', ['a'], 'slideover'],
    ])
  })

  // covers: T4
  it('locations feed: toggle-location toggles the location filter', () => {
    const s = copy('bookings')
    fire('bookings-locations', 'toggle-location', s, 'a')
    expect(props('bookings-locations', s).selectedLocations).toEqual(['a'])
    fire('bookings-locations', 'toggle-location', s, 'a')
    expect(props('bookings-locations', s).selectedLocations).toEqual([])
  })

  // covers: T1 (#3652)
  it('scope is the source\'s option for every block: the calendar has its own settings and no scope', async () => {
    // app.config calls the Nuxt auto-import `defineAppConfig` (identity at runtime).
    ;(globalThis as any).defineAppConfig = (c: unknown) => c
    const blocks = (await import('../app/app.config')).default.croutonLayoutBlocks as any
    expect(blocks['bookings-list'].configSchema).toBeUndefined()
    expect(blocks['bookings-filters'].configSchema).toBeUndefined()
    expect(blocks['bookings-locations'].configSchema).toBeUndefined()
    const cal = blocks['bookings-calendar-only']
    expect(cal.configSchema.map((f: any) => f.name)).toEqual(['dateTap', 'view', 'allowViewSwitch'])
    expect(cal.configSchema.map((f: any) => f.default)).toEqual(['auto', 'month', true])
    expect(cal.configSchema[0].options.map((o: any) => o.value)).toEqual(['auto', 'list', 'none'])
    expect(cal.configSchema[1].options.map((o: any) => o.value)).toEqual(['month', 'week'])
    expect(cal.defaultConfig).toEqual({ dateTap: 'auto', view: 'month', allowViewSwitch: true })
  })
})

describe('bookings layout store: the calendar feed (#3652)', () => {
  // covers: T1
  it('maps the store onto the calendar props, with no `view` prop', () => {
    locationsData.value = [
      { id: 'a', title: 'A', openDays: [1, 2, 3, 4, 5] },
      { id: 'b', title: 'B', openDays: [1, 2, 3, 4, 5], blockedDates: [{ startDate: '2026-11-25', endDate: '2026-11-25', reason: 'Holiday' }] },
    ]
    const s = copy('bookings')
    const day = new Date(2026, 10, 20)
    s.selectDay(day)
    s.showPeriod(day)
    s.newBooking(day)
    const p = props('bookings-calendar-only', s)
    expect(p.bookings).toBe(s.calendarBookings.value)
    // calendar marks every booking (it filters its own indicators from `filters`)
    expect((p.bookings as any[]).map(b => b.id)).toEqual(['b1', 'b2'])
    expect(p.locations).toBe(s.locations.value)
    expect(p.settings).toBeNull()
    expect(p.filters).toEqual({ statuses: [], locations: [], showCancelled: false })
    expect(p.selectedDate).toBe(day)
    expect(p.creatingAtDate).toBe(day)
    expect(p.date).toBe(day)
    expect('view' in p).toBe(false)
    expect('calendarView' in p).toBe(false)
    const isUnavailable = p.isDateUnavailable as (d: Date) => boolean
    const reason = p.getBlockedReason as (d: Date) => string | null
    // Sunday 22 Nov: every location closed
    expect(isUnavailable(new Date(2026, 10, 22))).toBe(true)
    expect(reason(new Date(2026, 10, 22))).toBe('bookings.calendar.closed')
    // Friday 20 Nov: open
    expect(isUnavailable(day)).toBe(false)
    expect(reason(day)).toBeNull()
  })

  // covers: T1
  it('a fully blocked day gives the block\'s reason (or the generic one)', () => {
    locationsData.value = [{ id: 'a', title: 'A', blockedDates: [{ startDate: '2026-11-25', endDate: '2026-11-25', reason: 'Holiday' }, { startDate: '2026-11-26', endDate: '2026-11-26' }] }]
    const s = copy('bookings')
    expect(s.blockedReason(new Date(2026, 10, 25))).toBe('Holiday')
    expect(s.blockedReason(new Date(2026, 10, 26))).toBe('bookings.calendar.blocked')
  })

  // covers: T1
  it('calendar events change the store: hoverBooking, today, update:filters, update:date', () => {
    const s = copy('bookings')
    fire('bookings-calendar-only', 'hoverBooking', s, 'b1')
    expect(s.hoveredBookingId.value).toBe('b1')
    fire('bookings-calendar-only', 'hoverBooking', s, null)
    expect(s.hoveredBookingId.value).toBeNull()

    fire('bookings-calendar-only', 'today', s)
    const today = new Date()
    expect(s.selectedDate.value?.toDateString()).toBe(today.toDateString())
    expect(s.shownDate.value.toDateString()).toBe(today.toDateString())

    fire('bookings-calendar-only', 'update:filters', s, { statuses: [], locations: ['a'], showCancelled: true })
    expect(s.filters.value).toEqual({ statuses: [], locations: ['a'], showCancelled: true })
    // the other blocks on the copy follow
    expect(props('bookings-filters', s).filters).toEqual({ statuses: [], locations: ['a'], showCancelled: true })

    const later = new Date(2027, 0, 5)
    fire('bookings-calendar-only', 'update:date', s, later)
    expect(s.shownDate.value).toBe(later)
  })

  // covers: T1
  it('dateTap `list` selects the day and scrolls the list to it, with or without a list', () => {
    const s = copy('bookings')
    const day = new Date(2026, 10, 20)
    fire('bookings-calendar-only', 'select', s, day, 'list')
    expect(s.selectedDate.value).toBe(day)
    expect(s.scrollTarget.value).toEqual(day)
    const other = new Date(2026, 10, 21)
    fire('bookings-calendar-only', 'dayClick', s, other, 'list')
    expect(s.selectedDate.value).toBe(other)
  })

  // covers: T1
  it('dateTap `none` changes nothing, even with a list on the copy', () => {
    const s = copy('bookings')
    fire('bookings-list', 'attach', s)
    fire('bookings-calendar-only', 'select', s, new Date(2026, 10, 20), 'none')
    fire('bookings-calendar-only', 'dayClick', s, new Date(2026, 10, 20), 'none')
    expect(s.selectedDate.value).toBeNull()
    expect(s.scrollTarget.value).toBeNull()
  })

  // covers: T1
  it('dateTap `auto` acts like `list` once a list attaches and like `none` with no list or after it detaches', () => {
    const s = copy('bookings')
    const day = new Date(2026, 10, 20)
    fire('bookings-calendar-only', 'select', s, day, 'auto')
    expect(s.selectedDate.value).toBeNull()

    fire('bookings-list', 'attach', s)
    expect(s.listReaders.value).toBe(1)
    fire('bookings-calendar-only', 'select', s, day, 'auto')
    expect(s.selectedDate.value).toBe(day)

    fire('bookings-list', 'detach', s)
    expect(s.listReaders.value).toBe(0)
    fire('bookings-calendar-only', 'dayClick', s, new Date(2026, 10, 21), 'auto')
    expect(s.selectedDate.value).toBe(day)
    // never below zero
    fire('bookings-list', 'detach', s)
    expect(s.listReaders.value).toBe(0)
  })

  // covers: T1
  it('a list on another copy does not turn on `auto` taps', () => {
    const team = copy('bookings')
    const mine = copy('bookings#mine', { scope: 'personal' })
    fire('bookings-list', 'attach', mine)
    fire('bookings-calendar-only', 'select', team, new Date(2026, 10, 20), 'auto')
    expect(team.selectedDate.value).toBeNull()
  })

  // covers: T1
  it('resolveDateTap treats a missing or bad saved value as `auto`', () => {
    expect(resolveDateTap('list', false)).toBe('list')
    expect(resolveDateTap('none', true)).toBe('none')
    expect(resolveDateTap('auto', true)).toBe('list')
    expect(resolveDateTap('auto', false)).toBe('none')
    expect(resolveDateTap(undefined, true)).toBe('list')
    expect(resolveDateTap('sideways', false)).toBe('none')
    expect(resolveDateTap(42, true)).toBe('list')
  })
})
