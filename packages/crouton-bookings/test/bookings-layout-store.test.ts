/**
 * #3651 — the `bookings` layout store: one copy per source, scope comes from the
 * source's options, and the feeds map the store to the List / Filters /
 * Locations blocks. `useBookingsList` is mocked (it needs Nuxt's useFetch);
 * `useNotify` / `useT` / `useTeam` / `useCan` / `useCrouton` / `useBookingCart` are Nuxt
 * auto-imports, stubbed on globalThis as in `team-keyed-fetch.test.ts`. The
 * real `createBookingsStore` runs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'
import { bookingsLayoutStore, createPopupFor, formPlace, resolveDateTap, tapDay, type BookingsLayoutStore } from '../app/utils/bookings-layout-store'

const flushPromises = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

const listCalls: Array<{ scope?: string }> = []
let refresh = vi.fn(async () => {})
const bookingsData = ref<any[]>([])
const locationsData = ref<any[]>([])
/** The list's combined loading flag (#5256 loading state) — false unless a test sets it. */
const loadingData = ref(false)

vi.mock('../app/composables/useBookingsList', () => ({
  useBookingsList: (opts: { scope?: string } = {}) => {
    listCalls.push(opts)
    const bookings = computed(() => bookingsData.value)
    return {
      bookings,
      calendarBookings: bookings,
      locations: computed(() => locationsData.value),
      settings: computed(() => null),
      loading: computed(() => loadingData.value),
      error: computed(() => null),
      refresh,
    }
  },
}))

const lastBookingCreatedAt = ref(0)
const opened: unknown[][] = []
const warnings: string[] = []
const successes: string[] = []

beforeEach(() => {
  listCalls.length = 0
  opened.length = 0
  warnings.length = 0
  successes.length = 0
  refresh = vi.fn(async () => {})
  bookingsData.value = [
    { id: 'b1', date: '2026-11-20', status: 'confirmed', location: 'a' },
    { id: 'b2', date: '2026-11-21', status: 'cancelled', location: 'b' },
  ]
  locationsData.value = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
  loadingData.value = false
  const g = globalThis as any
  g.useNotify = () => ({ warning: (m: string) => warnings.push(m), success: (m: string) => successes.push(m) })
  g.useT = () => ({
    t: (k: string, o?: { params?: Record<string, unknown> }) => o?.params ? `${k} ${JSON.stringify(o.params)}` : k,
    locale: ref('en'),
  })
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

  // covers: #5264 G5/G6
  it('declares scope as its one group setting (team | personal, default team)', () => {
    const schema = bookingsLayoutStore.optionsSchema!
    expect(schema.map(f => f.name)).toEqual(['scope'])
    expect(schema[0]!.type).toBe('select')
    expect(schema[0]!.default).toBe('team')
    expect(schema[0]!.options!.map(o => o.value)).toEqual(['team', 'personal'])
  })

  // covers: #5264 G5
  it('two groups `bookings` and `bookings#2` { scope: personal } load team then personal bookings', () => {
    const one = copy('bookings')
    const two = copy('bookings#2', { scope: 'personal' })
    expect(listCalls).toEqual([{ scope: 'team' }, { scope: 'personal' }])
    expect(one.scope).toBe('team')
    expect(two.scope).toBe('personal')
  })

  // covers: #5264 G6
  it('the package\'s bookings-list still declares no source (it gets its group from the editor)', async () => {
    ;(globalThis as any).defineAppConfig = (c: unknown) => c
    const blocks = (await import('../app/app.config')).default.croutonLayoutBlocks as any
    expect(blocks['bookings-list'].source).toBeUndefined()
    expect(bookingsLayoutStore.feeds['bookings-list']).toBeDefined()
  })

  // covers: T3 (#6011)
  it('every block the bookings store feeds declares source or joinsStore: bookings, and only list + chart join', async () => {
    ;(globalThis as any).defineAppConfig = (c: unknown) => c
    const blocks = (await import('../app/app.config')).default.croutonLayoutBlocks as Record<string, { source?: string, joinsStore?: string }>
    for (const id of Object.keys(bookingsLayoutStore.feeds)) {
      const def = blocks[id]
      expect(def, id).toBeDefined()
      expect(Boolean(def!.source) || def!.joinsStore === 'bookings', id).toBe(true)
    }
    const joining = Object.entries(blocks).filter(([, d]) => d.joinsStore)
    for (const [id, d] of joining) {
      expect(d.joinsStore, id).toBe('bookings')
      expect(bookingsLayoutStore.feeds[id], id).toBeDefined()
    }
    expect(joining.map(([id]) => id).sort()).toEqual(['bookings-chart', 'bookings-list'])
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

  // covers: T12 — #5256: Options props are filters + locations + showMap; add/edit moved to Locations
  it('options feed: props in, update:filters replaces the filters; locations feed: add/edit open the form', () => {
    const s = copy('bookings')
    expect(props('bookings-filters', s)).toEqual({
      filters: { statuses: [], locations: [], showCancelled: false },
      locations: locationsData.value,
      showMap: false,
    })
    fire('bookings-filters', 'update:filters', s, { statuses: [], locations: [], showCancelled: true })
    expect(s.filters.value.showCancelled).toBe(true)
    expect((props('bookings-list', s).bookings as any[]).map(b => b.id)).toEqual(['b1', 'b2'])
    expect(feed('bookings-filters').events!['add-location']).toBeUndefined()
    expect(props('bookings-locations', s).canManageLocations).toBe(true)
    fire('bookings-locations', 'add-location', s)
    fire('bookings-locations', 'edit-location', s, { id: 'a' })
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
    // #6112: the Bookings list offers one setting, `variant` (full | widget)
    const list = blocks['bookings-list']
    expect(list.variants).toEqual(['full', 'widget'])
    expect(list.configSchema.map((f: any) => f.name)).toEqual(['variant'])
    expect(list.configSchema[0].default).toBe('full')
    expect(list.configSchema[0].options.map((o: any) => o.value)).toEqual(['full', 'widget'])
    expect(blocks['bookings-filters'].configSchema).toBeUndefined()
    // #5256: Locations offers one setting, `look` (list | tabs)
    expect(blocks['bookings-locations'].configSchema.map((f: any) => f.name)).toEqual(['look'])
    expect(blocks['bookings-locations'].configSchema[0].default).toBe('list')
    const cal = blocks['bookings-calendar-only']
    expect(cal.configSchema.map((f: any) => f.name)).toEqual(['dateTap', 'view', 'allowViewSwitch'])
    expect(cal.configSchema.map((f: any) => f.default)).toEqual(['auto', 'month', true])
    expect(cal.configSchema[0].options.map((o: any) => o.value)).toEqual(['auto', 'list', 'none', 'create'])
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
  it('dateTap `auto` acts like `list` once a list attaches and opens the new-booking form with no list or after it detaches', () => {
    const s = copy('bookings')
    const day = new Date(2026, 10, 20)
    fire('bookings-calendar-only', 'select', s, day, 'auto', 'A')
    expect(s.selectedDate.value).toBeNull()
    // owner rule (11 Nov, #2561): Auto = list if one is on the page, else the form
    expect(s.creatingAt.value).toBe(day)
    expect(s.createOrigin.value).toBe('A')
    fire('bookings-calendar-only', 'cancel', s)
    expect(s.creatingAt.value).toBeNull()

    fire('bookings-list', 'attach', s)
    expect(s.listReaders.value).toBe(1)
    fire('bookings-calendar-only', 'select', s, day, 'auto', 'A')
    expect(s.selectedDate.value).toBe(day)
    expect(s.creatingAt.value).toBeNull()

    fire('bookings-list', 'detach', s)
    expect(s.listReaders.value).toBe(0)
    const next = new Date(2026, 10, 23)
    fire('bookings-calendar-only', 'dayClick', s, next, 'auto', 'A')
    expect(s.selectedDate.value).toBe(day)
    expect(s.creatingAt.value).toBe(next)
    // never below zero
    fire('bookings-list', 'detach', s)
    expect(s.listReaders.value).toBe(0)
  })

  // covers: T1
  it('a list on another copy does not turn on `auto` taps', () => {
    const team = copy('bookings')
    const mine = copy('bookings#mine', { scope: 'personal' })
    fire('bookings-list', 'attach', mine)
    const day = new Date(2026, 10, 20)
    fire('bookings-calendar-only', 'select', team, day, 'auto', 'A')
    expect(team.selectedDate.value).toBeNull()
    // the team copy has no list, so Automatic opens the form there — not on #mine
    expect(team.creatingAt.value).toBe(day)
    expect(mine.creatingAt.value).toBeNull()
  })

  // covers: T1
  it('resolveDateTap treats a missing or bad saved value as `auto`', () => {
    expect(resolveDateTap('list', false)).toBe('list')
    expect(resolveDateTap('none', true)).toBe('none')
    expect(resolveDateTap('auto', true)).toBe('list')
    expect(resolveDateTap('auto', false)).toBe('create')
    expect(resolveDateTap(undefined, true)).toBe('list')
    expect(resolveDateTap('sideways', false)).toBe('create')
    expect(resolveDateTap(42, true)).toBe('list')
    expect(resolveDateTap('create', true)).toBe('create')
    expect(resolveDateTap('create', false)).toBe('create')
  })
})

describe('bookings layout store: the New booking block and the `create` date tap (#2562)', () => {
  const day = new Date(2026, 10, 20)

  // covers: T1
  it('bookings-create feed props: the day being booked, location filter, read-only, unavailable days', () => {
    locationsData.value = [{ id: 'a', title: 'A', openDays: [1, 2, 3, 4, 5] }]
    const s = copy('bookings')
    // full-day maths is covered in bookings-store.test.ts; here: the feed asks it
    const thursday = new Date(2026, 10, 19).toDateString()
    s.isFullyBooked = (d: Date) => d.toDateString() === thursday
    fire('bookings-locations', 'toggle-location', s, 'a')
    let p = props('bookings-create', s)
    expect(p.creatingAt).toBeNull()
    expect(p.activeLocationFilter).toEqual(['a'])
    expect(p.readOnly).toBe(false)
    const unavailable = p.isDateUnavailable as (d: Date) => boolean
    // Sunday 22 Nov: closed
    expect(unavailable(new Date(2026, 10, 22))).toBe(true)
    // Thursday 19 Nov: the only slot is taken
    expect(s.isFullyBooked(new Date(2026, 10, 19))).toBe(true)
    expect(unavailable(new Date(2026, 10, 19))).toBe(true)
    // Friday 20 Nov: open and free
    expect(unavailable(day)).toBe(false)
    // the card only gets the date once it is mounted (#4879)
    fire('bookings-create', 'attach', s)
    fire('bookings-create', 'newBooking', s, day)
    p = props('bookings-create', s)
    expect(p.creatingAt).toBe(day)
    // close it: the cart signal is shared, a later test's save would finish this copy's form
    s.cancelCreate()
  })

  // covers: T1
  it('bookings-create events: newBooking starts, created finishes with reload, cancel clears', async () => {
    const s = copy('bookings')
    fire('bookings-create', 'newBooking', s, day)
    expect(s.creatingAt.value).toBe(day)
    fire('bookings-create', 'created', s)
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(s.creatingAt.value).toBeNull()
    fire('bookings-create', 'newBooking', s, day)
    fire('bookings-create', 'cancel', s)
    expect(s.creatingAt.value).toBeNull()
  })

  // PR #4840 review: a booking saved from the New booking card must reach the list and calendar
  it('bookings-create: a saved booking is in the store\'s bookings, list and calendar after the reload', async () => {
    const jan = new Date(2027, 0, 4)
    // The reload returns what the batch endpoint saved: status `active`, a later month
    refresh = vi.fn(async () => {
      bookingsData.value = [...bookingsData.value, { id: 'new', date: '2027-01-03T23:00:00.000Z', status: 'active', location: 'a' }]
    })
    const s = copy('bookings')
    fire('bookings-create', 'newBooking', s, jan)
    fire('bookings-create', 'created', s)
    await Promise.resolve()
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(s.bookings.value.map(b => b.id)).toContain('new')
    // default filters do not hide it (not cancelled, no status/location filter)
    expect(props('bookings-list', s).bookings.map((b: any) => b.id)).toContain('new')
    expect(props('bookings-calendar-only', s).bookings.map((b: any) => b.id)).toContain('new')
    expect(s.creatingAt.value).toBeNull()
  })

  // PR #4840 review (2 Dec): a booking saved months ahead from the New booking card was
  // saved but out of sight — the list stayed at the top, the calendar stayed on this month.
  it('after a save from the New booking card the list goes to that day, the calendar to its period, and a message names the date', async () => {
    const march = new Date(2027, 2, 3)
    const s = copy('bookings')
    fire('bookings-create', 'attach', s)
    fire('bookings-create', 'newBooking', s, march)
    // the real path: the cart signals the save (the card's `created` can be lost on unmount)
    lastBookingCreatedAt.value = Date.now()
    await nextTick()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(s.creatingAt.value).toBeNull()
    const list = props('bookings-list', s)
    expect(list.selectedDate).toEqual(march)
    expect(list.scrollTarget).toEqual(march)
    expect(props('bookings-calendar-only', s).date).toEqual(march)
    expect(successes).toHaveLength(1)
    expect(successes[0]).toContain('bookings.createCard.savedFor')
    expect(successes[0]).toContain('2027')
    expect(successes[0]).toContain('March')
  })

  it('the card\'s own `created` event does the same when it arrives first', async () => {
    const march = new Date(2027, 2, 3)
    const s = copy('bookings')
    fire('bookings-create', 'attach', s)
    fire('bookings-create', 'newBooking', s, march)
    fire('bookings-create', 'created', s)
    // the cart signal that follows finds nothing open and does nothing twice
    lastBookingCreatedAt.value = Date.now()
    await nextTick()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(props('bookings-calendar-only', s).date).toEqual(march)
    expect(props('bookings-list', s).selectedDate).toEqual(march)
    expect(successes).toHaveLength(1)
  })

  it('a save from the list\'s own form (no New booking card) keeps the old behaviour: scroll only', async () => {
    const march = new Date(2027, 2, 3)
    const s = copy('bookings')
    const shown = s.shownDate.value
    fire('bookings-list', 'newBooking', s, march)
    fire('bookings-list', 'created', s)
    await flushPromises()
    expect(props('bookings-list', s).scrollTarget).toEqual(march)
    expect(props('bookings-list', s).selectedDate).toBeNull()
    expect(props('bookings-calendar-only', s).date).toBe(shown)
    expect(successes).toHaveLength(0)
  })

  // covers: T1
  it('in preview mode newBooking does nothing and readOnly is passed down', () => {
    const s = copy('bookings')
    s.readOnly.value = true
    fire('bookings-create', 'newBooking', s, day)
    expect(s.creatingAt.value).toBeNull()
    expect(props('bookings-create', s).readOnly).toBe(true)
    // an Automatic tap with no list cannot start one either
    fire('bookings-calendar-only', 'select', s, day, 'auto', 'A')
    expect(s.creatingAt.value).toBeNull()
    expect(props('bookings-calendar-only', s).createPopupFor).toBeNull()
  })

  // covers: T1
  it('attach / detach count New booking blocks and never go below zero', () => {
    const s = copy('bookings')
    fire('bookings-create', 'attach', s)
    fire('bookings-create', 'attach', s)
    expect(s.createReaders.value).toBe(2)
    fire('bookings-create', 'detach', s)
    fire('bookings-create', 'detach', s)
    fire('bookings-create', 'detach', s)
    expect(s.createReaders.value).toBe(0)
  })

  // covers: T1
  it('one form per copy (#4879): the list\'s "+ New booking" opens the form in the list, not the card', () => {
    const s = copy('bookings')
    fire('bookings-list', 'attach', s)
    fire('bookings-create', 'attach', s)
    fire('bookings-list', 'newBooking', s, day)
    expect(props('bookings-list', s).creatingAt).toBe(day)
    expect(props('bookings-create', s).creatingAt).toBeNull()
    expect(s.createOrigin.value).toBe('list')
  })

  // covers: T2
  it('switching (#4879): the form moves to where it was last opened, never in two places', () => {
    const fri = new Date(2026, 10, 20)
    const thu = new Date(2026, 10, 19)
    const s = copy('bookings')
    fire('bookings-list', 'attach', s)
    fire('bookings-create', 'attach', s)
    fire('bookings-list', 'newBooking', s, fri)
    expect(props('bookings-list', s).creatingAt).toBe(fri)
    expect(props('bookings-create', s).creatingAt).toBeNull()
    fire('bookings-create', 'newBooking', s, thu)
    expect(props('bookings-create', s).creatingAt).toBe(thu)
    expect(props('bookings-list', s).creatingAt).toBeNull()
    fire('bookings-list', 'newBooking', s, fri)
    expect(props('bookings-list', s).creatingAt).toBe(fri)
    expect(props('bookings-create', s).creatingAt).toBeNull()
    // a card pick with a list attached: card only
    s.cancelCreate()
    fire('bookings-create', 'newBooking', s, thu)
    expect(props('bookings-create', s).creatingAt).toBe(thu)
    expect(props('bookings-list', s).creatingAt).toBeNull()
    s.cancelCreate() // the cart signal is shared across tests
  })

  // covers: T3
  it('calendar `create` tap (#4879): card if mounted, else list, else pop-up; `list` tap opens nothing', () => {
    const s = copy('bookings')
    fire('bookings-list', 'attach', s)
    fire('bookings-create', 'attach', s)
    fire('bookings-list', 'newBooking', s, day)
    expect(props('bookings-list', s).creatingAt).toBe(day)
    tapDay(s, day, 'create', 'A')
    expect(props('bookings-create', s).creatingAt).toBe(day)
    expect(props('bookings-list', s).creatingAt).toBeNull()
    expect(props('bookings-calendar-only', s).createPopupFor).toBeNull()
    // a list and no card: the list shows it, no pop-up
    const t = copy('bookings')
    fire('bookings-list', 'attach', t)
    tapDay(t, day, 'create', 'A')
    expect(props('bookings-list', t).creatingAt).toBe(day)
    expect(props('bookings-calendar-only', t).createPopupFor).toBeNull()
    // `list` opens no form anywhere
    const u = copy('bookings')
    fire('bookings-list', 'attach', u)
    fire('bookings-create', 'attach', u)
    tapDay(u, day, 'list', 'A')
    expect(props('bookings-list', u).creatingAt).toBeNull()
    expect(props('bookings-create', u).creatingAt).toBeNull()
    expect(props('bookings-calendar-only', u).createPopupFor).toBeNull()
    s.cancelCreate() // the cart signal is shared across tests
    t.cancelCreate()
  })

  // covers: T4
  it('save with card + list (#4879): a list save only scrolls, a card save selects the day and says so', async () => {
    const s = copy('bookings')
    fire('bookings-list', 'attach', s)
    fire('bookings-create', 'attach', s)
    fire('bookings-list', 'newBooking', s, day)
    lastBookingCreatedAt.value = Date.now()
    await nextTick()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(props('bookings-list', s).selectedDate).toBeNull()
    expect(successes).toHaveLength(0)
    fire('bookings-create', 'newBooking', s, day)
    lastBookingCreatedAt.value = Date.now() + 1
    await nextTick()
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(props('bookings-list', s).selectedDate).toEqual(day)
    expect(successes).toHaveLength(1)
    expect(successes[0]).toContain('bookings.createCard.savedFor')
  })

  // covers: T5
  it('a refused calendar tap moves nothing (#4879): the list keeps its form', () => {
    const full = new Date(2026, 10, 19, 12)
    locationsData.value = [{ id: 'a', title: 'A', slots: [{ id: 'am' }, { id: 'pm' }], products: [{ product: 'loc-a', stock: 1 }] }]
    bookingsData.value = [
      { id: 'x', teamId: 't', location: 'a', date: '2026-11-19', slot: '["am"]', product: 'loc-a', status: 'confirmed', createdAt: '2026-11-19' },
      { id: 'y', teamId: 't', location: 'a', date: '2026-11-19', slot: '["pm"]', product: 'loc-a', status: 'confirmed', createdAt: '2026-11-19' },
    ]
    const s = copy('bookings')
    expect(s.isFullyBooked(full)).toBe(true)
    fire('bookings-list', 'attach', s)
    fire('bookings-create', 'attach', s)
    fire('bookings-list', 'newBooking', s, day)
    tapDay(s, full, 'create', 'A')
    expect(props('bookings-list', s).creatingAt).toBe(day)
    expect(props('bookings-create', s).creatingAt).toBeNull()
    expect(s.createOrigin.value).toBe('list')
  })

  // covers: T6
  it('formPlace: where the form shows (#4879)', () => {
    const base = { creatingAt: day, createReaders: 0, listReaders: 0, createOrigin: null as string | null }
    expect(formPlace({ ...base, creatingAt: null, createReaders: 1 })).toBeNull()
    expect(formPlace({ ...base, createReaders: 1, createOrigin: 'A' })).toBe('card')
    expect(formPlace({ ...base, createReaders: 1, listReaders: 1, createOrigin: 'list' })).toBe('list')
    expect(formPlace({ ...base, createReaders: 1, createOrigin: 'list' })).toBe('card')
    expect(formPlace({ ...base, listReaders: 1, createOrigin: 'card' })).toBe('list')
    expect(formPlace(base)).toBe('list')
  })

  // covers: T1
  it('a New booking block on another copy does not hide this copy\'s list form or share its day', () => {
    const team = copy('bookings')
    const mine = copy('bookings#mine', { scope: 'personal' })
    fire('bookings-create', 'attach', mine)
    fire('bookings-list', 'newBooking', team, day)
    expect(props('bookings-list', team).creatingAt).toBe(day)
    expect(props('bookings-create', mine).creatingAt).toBeNull()
  })

  // covers: T1
  it('tapDay with `create` (or `auto` and no list) records the calendar and starts create', () => {
    const s = copy('bookings')
    tapDay(s, day, 'create', 'A')
    expect(s.createOrigin.value).toBe('A')
    expect(s.creatingAt.value).toBe(day)
    s.cancelCreate()
    tapDay(s, day, 'auto', 'B')
    expect(s.createOrigin.value).toBe('B')
    expect(s.creatingAt.value).toBe(day)
    // `create` starts the form even with a list on the copy
    s.cancelCreate()
    fire('bookings-list', 'attach', s)
    tapDay(s, day, 'create', 'A')
    expect(s.creatingAt.value).toBe(day)
    expect(s.createOrigin.value).toBe('A')
    // no date: nothing
    tapDay(s, null, 'create', 'B')
    expect(s.createOrigin.value).toBe('A')
  })

  // covers: T1
  it('`none`, `list` and `auto` with a list leave createOrigin alone', () => {
    const s = copy('bookings')
    tapDay(s, day, 'none', 'X')
    tapDay(s, day, 'list', 'X')
    fire('bookings-list', 'attach', s)
    tapDay(s, day, 'auto', 'X')
    expect(s.createOrigin.value).toBeNull()
    expect(s.creatingAt.value).toBeNull()
  })

  // covers: T1
  it('createPopupFor: only when nothing else on the copy shows the form', () => {
    const base = { creatingAt: day, createReaders: 0, listReaders: 0, createOrigin: 'A' }
    expect(createPopupFor({ ...base, createReaders: 1 })).toBeNull() // card only
    expect(createPopupFor({ ...base, listReaders: 1 })).toBeNull() // list only
    expect(createPopupFor({ ...base, createReaders: 1, listReaders: 1 })).toBeNull() // both
    expect(createPopupFor(base)).toBe('A') // neither
    expect(createPopupFor({ ...base, creatingAt: null })).toBeNull() // nothing being booked
  })

  // covers: T1
  it('calendar feed: two calendars A / B, only the tapped one gets the pop-up', async () => {
    const s = copy('bookings')
    const popup = () => props('bookings-calendar-only', s).createPopupFor
    expect(popup()).toBeNull()
    // B is set to Nothing
    fire('bookings-calendar-only', 'select', s, day, 'none', 'B')
    expect(popup()).toBeNull()
    fire('bookings-calendar-only', 'select', s, day, 'create', 'A')
    expect(popup()).toBe('A')
    expect(props('bookings-calendar-only', s).activeLocationFilter).toEqual([])
    fire('bookings-calendar-only', 'cancel', s)
    expect(popup()).toBeNull()
    // Automatic, no list, from A
    fire('bookings-calendar-only', 'dayClick', s, day, 'auto', 'A')
    expect(popup()).toBe('A')
    fire('bookings-calendar-only', 'created', s)
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(popup()).toBeNull()
    // with a New booking block on the copy, the card shows it: no pop-up
    fire('bookings-create', 'attach', s)
    fire('bookings-calendar-only', 'select', s, day, 'create', 'A')
    expect(s.creatingAt.value).toBe(day)
    expect(popup()).toBeNull()
  })
})

describe('bookings layout store: the map block and the picker dots (#4948)', () => {
  // covers: T3
  it('bookings-create feed passes bookings, locations and filters; its filters follow a map pin tap', () => {
    const s = copy('bookings')
    let p = props('bookings-create', s)
    expect(p.bookings).toEqual(s.calendarBookings.value)
    expect((p.bookings as any[]).map(b => b.id)).toEqual(['b1', 'b2'])
    expect(p.locations).toEqual(s.locations.value)
    expect(p.filters).toEqual({ statuses: [], locations: [], showCancelled: false })
    fire('bookings-map', 'toggle-location', s, 'b')
    p = props('bookings-create', s)
    expect((p.filters as { locations: string[] }).locations).toEqual(['b'])
  })

  // covers: T3
  it('bookings-map feed passes locations + selectedLocations; a pin tap sets the one-location filter the list follows', () => {
    const s = copy('bookings')
    expect(props('bookings-map', s)).toEqual({ locations: s.locations.value, selectedLocations: [], followShowMap: false, showMap: false, loading: false })
    fire('bookings-map', 'toggle-location', s, 'a')
    expect(props('bookings-map', s).selectedLocations).toEqual(['a'])
    expect(props('bookings-list', s).activeLocationFilter).toEqual(['a'])
    expect(props('bookings-locations', s).selectedLocations).toEqual(['a'])
    // one location at a time (#4471): tapping another pin switches
    fire('bookings-map', 'toggle-location', s, 'b')
    expect(props('bookings-map', s).selectedLocations).toEqual(['b'])
    fire('bookings-map', 'toggle-location', s, 'b')
    expect(props('bookings-map', s).selectedLocations).toEqual([])
  })

  // covers: T3
  it('app.config registers bookings-map as an atomic CroutonBookingsLayoutMap with Fit height and no settings', async () => {
    ;(globalThis as any).defineAppConfig = (c: unknown) => c
    const block = ((await import('../app/app.config')).default.croutonLayoutBlocks as any)['bookings-map']
    expect(block).toMatchObject({
      id: 'bookings-map',
      component: 'CroutonBookingsLayoutMap',
      kind: 'atomic',
      category: 'bookings',
      minWidth: 260,
      sizing: { width: 'fill', height: 'hug' },
      defaultSize: 30,
    })
    // #5154: a Fit block declares no minHeight.
    expect(block.minHeight).toBeUndefined()
    expect(block.configSchema).toBeUndefined()
  })
})

describe('bookings layout store: the chart block (#2604)', () => {
  // covers: T4
  it('bookings-chart feed passes the filters and the copy\'s scope; a filter change changes what it passes', () => {
    const team = copy('bookings')
    expect(props('bookings-chart', team)).toEqual({
      filters: { statuses: [], locations: [], showCancelled: false },
      scope: 'team',
    })
    team.filters.value.locations = ['a']
    expect(props('bookings-chart', team).filters.locations).toEqual(['a'])
    fire('bookings-locations', 'toggle-location', team, 'b')
    expect(props('bookings-chart', team).filters.locations).toEqual(['b'])

    const mine = copy('bookings#mine', { scope: 'personal' })
    expect(props('bookings-chart', mine).scope).toBe('personal')
  })
})

describe('bookings layout store: Options, « Carte », Locations tabs and the composed Calendar (#5256)', () => {
  // covers: T1
  it('showMap starts false; Options update:showMap sets it; the Map follows it only while an Options block is attached', () => {
    const s = copy('bookings')
    expect(s.showMap.value).toBe(false)
    expect(props('bookings-map', s)).toMatchObject({ followShowMap: false, showMap: false })
    fire('bookings-filters', 'update:showMap', s, true)
    expect(s.showMap.value).toBe(true)
    expect(props('bookings-filters', s).showMap).toBe(true)
    expect(props('bookings-map', s)).toMatchObject({ followShowMap: false, showMap: true })
    fire('bookings-filters', 'attach', s)
    expect(props('bookings-map', s).followShowMap).toBe(true)
    fire('bookings-filters', 'update:showMap', s, false)
    expect(props('bookings-map', s)).toMatchObject({ followShowMap: true, showMap: false })
    fire('bookings-filters', 'detach', s)
    fire('bookings-filters', 'detach', s)
    expect(s.optionsReaders.value).toBe(0)
    expect(props('bookings-map', s).followShowMap).toBe(false)
    // « Carte » is store state, not a filter
    expect(s.filters.value).toEqual({ statuses: [], locations: [], showCancelled: false })
  })

  // covers: T4
  it('locations feed update:locations: a tab id picks that location, « Tous » / null clears it', () => {
    const s = copy('bookings')
    s.filters.value = { ...s.filters.value, showCancelled: true }
    fire('bookings-locations', 'update:locations', s, 'b')
    expect(s.filters.value).toEqual({ statuses: [], locations: ['b'], showCancelled: true })
    expect(props('bookings-list', s).activeLocationFilter).toEqual(['b'])
    fire('bookings-locations', 'update:locations', s, '__all__')
    expect(s.filters.value.locations).toEqual([])
    fire('bookings-locations', 'update:locations', s, 'a')
    fire('bookings-locations', 'update:locations', s, null)
    expect(s.filters.value.locations).toEqual([])
  })

  // covers: T12
  it('registry: Locations declares `look` (default list); Options keeps its id under the name Options', async () => {
    ;(globalThis as any).defineAppConfig = (c: unknown) => c
    const blocks = (await import('../app/app.config')).default.croutonLayoutBlocks as any
    const loc = blocks['bookings-locations']
    expect(loc.defaultConfig).toEqual({ look: 'list' })
    expect(loc.configSchema.map((f: any) => f.name)).toEqual(['look'])
    expect(loc.configSchema[0].default).toBe('list')
    expect(loc.configSchema[0].options.map((o: any) => o.value)).toEqual(['list', 'tabs'])
    expect(blocks['bookings-filters']).toMatchObject({ id: 'bookings-filters', name: 'Options', component: 'CroutonBookingsLayoutFilters', source: 'bookings', minWidth: 40 })
    expect(blocks['bookings-calendar']).toMatchObject({ source: 'bookings', kind: 'compound', minWidth: 520, minHeight: 480 })
    expect(blocks['bookings-map'].source).toBe('bookings')
  })

  // covers: T7
  it('bookings-calendar feed on a bookings#mine copy: every part gets that copy\'s props; part routes events to it', () => {
    const team = copy('bookings')
    const mine = copy('bookings#mine', { scope: 'personal' })
    expect(listCalls).toEqual([{ scope: 'team' }, { scope: 'personal' }])
    fire('bookings-locations', 'toggle-location', mine, 'a')
    const parts = props('bookings-calendar', mine).parts as Record<string, Record<string, unknown>>
    expect(Object.keys(parts)).toEqual(['bookings-locations', 'bookings-filters', 'bookings-calendar-only', 'bookings-map', 'bookings-list'])
    for (const id of Object.keys(parts)) {
      // same keys and values as the part's own feed on that copy (functions compared by identity)
      expect(Object.keys(parts[id]!)).toEqual(Object.keys(props(id, mine)))
    }
    expect(parts['bookings-filters']!.filters).toEqual({ statuses: [], locations: ['a'], showCancelled: false })
    expect(parts['bookings-locations']!.selectedLocations).toEqual(['a'])
    expect(parts['bookings-calendar-only']!.filters).toEqual(mine.filters.value)
    expect(parts['bookings-list']!.activeLocationFilter).toEqual(['a'])

    fire('bookings-calendar', 'part', mine, 'bookings-filters', 'update:filters', { statuses: [], locations: ['a'], showCancelled: true })
    expect(mine.filters.value.showCancelled).toBe(true)
    expect(team.filters.value.showCancelled).toBe(false)
    fire('bookings-calendar', 'part', mine, 'bookings-list', 'attach')
    expect(mine.listReaders.value).toBe(1)
    expect(team.listReaders.value).toBe(0)
    fire('bookings-calendar', 'part', mine, 'bookings-filters', 'attach')
    expect(props('bookings-calendar', mine).parts).toMatchObject({ 'bookings-map': { followShowMap: true, showMap: false } })
    fire('bookings-calendar', 'part', mine, 'bookings-filters', 'update:showMap', true)
    expect(mine.showMap.value).toBe(true)
    // an unknown block or event does nothing
    expect(() => fire('bookings-calendar', 'part', mine, 'nope', 'x')).not.toThrow()
    expect(() => fire('bookings-calendar', 'part', mine, 'bookings-map', 'nope')).not.toThrow()
    // one fetch per copy, not one per part
    expect(listCalls).toHaveLength(2)
  })

  // #5256 loading state (owner 16 Dec "for all things loading"): the store's own loading flag
  // reaches every part of the « Calendar » block that shows data; Options gets none.
  it('bookings-calendar feed: while the store loads, Locations / Calendar / Map / List get loading=true; after, false', () => {
    loadingData.value = true
    locationsData.value = []
    bookingsData.value = []
    const s = copy('bookings')
    let parts = props('bookings-calendar', s).parts as Record<string, Record<string, unknown>>
    for (const id of ['bookings-locations', 'bookings-calendar-only', 'bookings-map', 'bookings-list']) {
      expect(parts[id]!.loading, id).toBe(true)
    }
    expect(parts['bookings-filters']).not.toHaveProperty('loading')

    loadingData.value = false
    parts = props('bookings-calendar', s).parts as Record<string, Record<string, unknown>>
    for (const id of ['bookings-locations', 'bookings-calendar-only', 'bookings-map', 'bookings-list']) {
      expect(parts[id]!.loading, id).toBe(false)
    }
    // one fetch: the flag is read, nothing new is loaded
    expect(listCalls).toHaveLength(1)
  })
})
