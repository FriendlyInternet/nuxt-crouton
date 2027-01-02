// @vitest-environment happy-dom
/**
 * #3651 — the List, Filters and Locations layout blocks take props and emit
 * events. Mounted with props only: no store, no fetch. The child components
 * (`CroutonBookingsList`, `CroutonBookingsPanelFilters`, `UIcon`) are stubbed;
 * `useT` is stubbed on globalThis (a Nuxt auto-import).
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import LayoutList from '../app/components/Layout/List.vue'
import LayoutFilters from '../app/components/Layout/Filters.vue'
import LayoutLocations from '../app/components/Layout/Locations.vue'
import LayoutCalendarOnly from '../app/components/Layout/CalendarOnly.vue'
import LayoutCreate from '../app/components/Layout/Create.vue'
import LayoutMap from '../app/components/Layout/Map.vue'
import SlotDayRows from '../app/components/Slot/DayRows.vue'

beforeAll(() => {
  ;(globalThis as any).useT = () => ({ t: (k: string) => k })
})

const ListStub = defineComponent({
  name: 'CroutonBookingsList',
  props: ['bookings', 'loading', 'error', 'hasActiveFilters', 'activeLocationFilter', 'selectedDate', 'highlightedBookingId', 'scrollTarget', 'creatingAtDate', 'isDayFullyBooked', 'scrollRoot'],
  emits: ['date-click', 'new-booking', 'created', 'cancel-create'],
  setup: () => () => h('div', { 'data-stub': 'list' }),
})
const ListWidgetStub = defineComponent({
  name: 'CroutonBookingsLayoutListWidget',
  props: ['bookings', 'loading', 'error', 'activeLocationFilter'],
  emits: ['updated'],
  setup: () => () => h('div', { 'data-stub': 'list-widget' }),
})
const FiltersStub = defineComponent({
  name: 'CroutonBookingsPanelFilters',
  props: ['locations', 'selectedLocations', 'showCancelled', 'canManageLocations', 'viewToggles'],
  emits: ['add-location'],
  setup: () => () => h('div', { 'data-stub': 'filters' }),
})
const ListTogglesStub = defineComponent({
  name: 'CroutonBookingsListToggles',
  props: ['showCancelled', 'showMap', 'canShowMap'],
  emits: ['update:showCancelled', 'update:showMap'],
  setup: () => () => h('div', { 'data-stub': 'list-toggles' }),
})
const LocationTabsStub = defineComponent({
  name: 'CroutonBookingsLocationTabs',
  props: { locations: null, modelValue: null, showAll: Boolean, canAdd: Boolean },
  emits: ['update:modelValue', 'add', 'edit'],
  setup: () => () => h('div', { 'data-stub': 'location-tabs' }),
})
// UPopover / USwitch: render their content inline so a test can reach the switches
const PopoverStub = defineComponent({
  name: 'UPopover',
  setup: (_, { slots }) => () => h('div', { 'data-stub': 'popover' }, [slots.default?.(), slots.content?.()]),
})
const SwitchStub = defineComponent({
  name: 'USwitch',
  props: ['modelValue', 'label', 'size'],
  emits: ['update:modelValue'],
  setup: props => () => h('div', { 'data-stub': 'switch', 'data-label': props.label }),
})
const ButtonStub = defineComponent({
  name: 'UButton',
  props: ['icon', 'size', 'color', 'variant'],
  // renders its default slot like the real UButton, so a row's label is readable
  setup: (props, { slots }) => () => h('button', { 'data-icon': props.icon }, slots.default?.()),
})
const CalendarStub = defineComponent({
  name: 'CroutonBookingsCalendar',
  props: ['bookings', 'locations', 'settings', 'filters', 'selectedDate', 'creatingAtDate', 'isDateUnavailable', 'getBlockedReason', 'view', 'date'],
  emits: ['select', 'day-click', 'update:filters', 'hover-booking', 'today', 'update:date'],
  setup: (_, { slots }) => () => h('div', { 'data-stub': 'calendar' }, slots['header-start']?.()),
})
const FoldHandleStub = defineComponent({
  name: 'CroutonBookingsCalendarFoldHandle',
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup: () => () => h('button', { 'data-stub': 'fold' }),
})
const CreateCardStub = defineComponent({
  name: 'CroutonBookingsBookingCreateCard',
  props: ['date', 'activeLocationFilter'],
  emits: ['created', 'cancel'],
  setup: () => () => h('div', { 'data-stub': 'create-card' }),
})
const PickerStub = defineComponent({
  name: 'CroutonCalendar',
  props: { picker: Boolean, date: null, isDateDisabled: null, placeholder: null },
  emits: ['update:date'],
  // renders the block's #day slot for 20 and 21 Nov 2026, like the real picker's cells (#4948)
  setup: (_, { slots }) => () => h('div', { 'data-stub': 'picker' }, [20, 21].map(d =>
    h('div', { 'data-cell': String(d) }, slots.day?.({ day: { day: d }, date: new Date(2026, 10, d) })))),
})
const PanelMapStub = defineComponent({
  name: 'CroutonBookingsPanelMap',
  props: { locations: null, selectedLocations: null, fitAll: Boolean },
  emits: ['toggle-location'],
  setup: () => () => h('div', { 'data-stub': 'panel-map' }),
})
// SlotIndicator: one element per location row, carrying what the shared SlotDayRows passed down (#4948)
const SlotIndicatorStub = defineComponent({
  name: 'CroutonBookingsSlotIndicator',
  props: ['slots', 'bookedSlotIds', 'partialSlotIds', 'cancelledSlotIds', 'bookings', 'color', 'size', 'variant'],
  setup: props => () => h('div', { 'data-row': '', 'data-color': props.color, 'data-booked': (props.bookedSlotIds ?? []).join(','), 'data-variant': props.variant }),
})
// UModal: renders its #content slot only while open, like the real one.
const ModalStub = defineComponent({
  name: 'UModal',
  props: ['open', 'title'],
  emits: ['update:open'],
  setup: (props, { slots }) => () => h('div', { 'data-stub': 'modal', 'data-open': String(!!props.open) }, props.open ? slots.content?.() : []),
})
// Stubs declare their props, so a test reads exactly what the block passed down.
const stubs = {
  CroutonBookingsList: ListStub,
  CroutonBookingsLayoutListWidget: ListWidgetStub,
  CroutonBookingsPanelFilters: FiltersStub,
  CroutonBookingsListToggles: ListTogglesStub,
  CroutonBookingsLocationTabs: LocationTabsStub,
  UPopover: PopoverStub,
  USwitch: SwitchStub,
  UButton: ButtonStub,
  CroutonBookingsCalendar: CalendarStub,
  CroutonBookingsCalendarFoldHandle: FoldHandleStub,
  CroutonBookingsBookingCreateCard: CreateCardStub,
  CroutonCalendar: PickerStub,
  CroutonBookingsPanelMap: PanelMapStub,
  CroutonBookingsSlotDayRows: SlotDayRows,
  CroutonBookingsSlotIndicator: SlotIndicatorStub,
  UModal: ModalStub,
  UIcon: true,
}

const day = new Date(2026, 10, 20)
const bookings = [{ id: 'b1', date: '2026-11-20', status: 'confirmed', location: 'a' }] as any

describe('layout blocks are fed by props (#3651)', () => {
  // covers: T1
  it('List passes the store state through to CroutonBookingsList', async () => {
    const fullyBooked = () => false
    const w = mount(LayoutList, {
      props: {
        bookings,
        loading: false,
        selectedDate: day,
        highlightedBookingId: 'b1',
        scrollTarget: day,
        creatingAt: day,
        hasActiveFilters: true,
        activeLocationFilter: ['a'],
        isDayFullyBooked: fullyBooked,
      },
      global: { stubs },
    })
    await w.vm.$nextTick()
    const list = w.findComponent(ListStub)
    const passed = list.props() as Record<string, unknown>
    expect(list.exists()).toBe(true)
    expect(passed.bookings).toEqual(bookings)
    expect(passed.selectedDate).toBe(day)
    expect(passed.highlightedBookingId).toBe('b1')
    expect(passed.scrollTarget).toBe(day)
    expect(passed.creatingAtDate).toBe(day)
    expect(passed.hasActiveFilters).toBe(true)
    expect(passed.activeLocationFilter).toEqual(['a'])
    expect(passed.isDayFullyBooked).toBe(fullyBooked)
    expect(passed.scrollRoot).toBeInstanceOf(HTMLElement)
  })

  // covers: T1
  it('List without props renders an empty list (does not fetch)', () => {
    const w = mount(LayoutList, { global: { stubs } })
    const passed = w.findComponent(ListStub).props() as Record<string, unknown>
    // `[]`, not undefined: CroutonBookingsList loads its own data when bookings is undefined.
    expect(passed.bookings).toEqual([])
  })

  // covers: T1
  it('List re-emits dateClick, newBooking, created and cancel', async () => {
    const w = mount(LayoutList, { props: { bookings }, global: { stubs } })
    const list = w.findComponent(ListStub)
    list.vm.$emit('date-click', day)
    list.vm.$emit('new-booking', day)
    list.vm.$emit('created')
    list.vm.$emit('cancel-create')
    expect(w.emitted('dateClick')).toEqual([[day]])
    expect(w.emitted('newBooking')).toEqual([[day]])
    expect(w.emitted('created')).toHaveLength(1)
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  // covers: T2 — #5256: the Filters block is now Options; the location emits moved to Locations `tabs`
  it('Options emits update:filters with showCancelled flipped and update:showMap; no PanelFilters', () => {
    ;(globalThis as any).useAppConfig = () => ({})
    const filters = { statuses: [], locations: ['a'], showCancelled: false }
    const w = mount(LayoutFilters, {
      props: { filters, locations: [{ id: 'a' }, { id: 'b' }] as any, showMap: false },
      global: { stubs },
    })
    expect(w.findComponent(FiltersStub).exists()).toBe(false)
    const toggles = w.findComponent(ListTogglesStub)
    expect(toggles.props('showCancelled')).toBe(false)
    expect(toggles.props('showMap')).toBe(false)
    toggles.vm.$emit('update:showCancelled', true)
    toggles.vm.$emit('update:showMap', true)
    expect(w.emitted('update:filters')).toEqual([[{ statuses: [], locations: ['a'], showCancelled: true }]])
    expect(w.emitted('update:showMap')).toEqual([[true]])
    expect(w.emitted('add-location')).toBeUndefined()
  })

  // covers: T4
  it('Locations look=tabs renders LocationTabs (show-all, tab value from the filter) and emits update:locations / add / edit', () => {
    const locs = [{ id: 'a', title: 'Hall A' }, { id: 'b', title: 'Hall B' }] as any
    const w = mount(LayoutLocations, {
      props: { locations: locs, selectedLocations: ['b'], look: 'tabs', canManageLocations: true },
      global: { stubs },
    })
    expect(w.findAll('button')).toHaveLength(0)
    const tabs = w.findComponent(LocationTabsStub)
    expect(tabs.props('showAll')).toBe(true)
    expect(tabs.props('modelValue')).toBe('b')
    expect(tabs.props('canAdd')).toBe(true)
    expect(tabs.props('locations')).toEqual(locs)
    tabs.vm.$emit('update:modelValue', 'a')
    // LocationTabs turns « Tous » into null before it emits
    tabs.vm.$emit('update:modelValue', null)
    tabs.vm.$emit('add')
    tabs.vm.$emit('edit', locs[0])
    expect(w.emitted('update:locations')).toEqual([['a'], [null]])
    expect(w.emitted('add-location')).toHaveLength(1)
    expect(w.emitted('edit-location')).toEqual([[locs[0]]])
    expect(w.findComponent(FiltersStub).exists()).toBe(false)
  })

  // covers: T4
  it('Locations look=tabs: no tab value with no filter; a non-admin gets no ⋯; no locations + admin shows the prompt', () => {
    const locs = [{ id: 'a' }, { id: 'b' }] as any
    const plain = mount(LayoutLocations, { props: { locations: locs, look: 'tabs' }, global: { stubs } })
    expect(plain.findComponent(LocationTabsStub).props('modelValue')).toBeNull()
    expect(plain.findComponent(LocationTabsStub).props('canAdd')).toBe(false)

    const admin = mount(LayoutLocations, { props: { locations: [], look: 'tabs', canManageLocations: true }, global: { stubs } })
    expect(admin.findComponent(LocationTabsStub).exists()).toBe(false)
    const prompt = admin.findComponent(FiltersStub)
    expect(prompt.exists()).toBe(true)
    expect(prompt.props('canManageLocations')).toBe(true)
    prompt.vm.$emit('add-location')
    expect(admin.emitted('add-location')).toHaveLength(1)

    const visitor = mount(LayoutLocations, { props: { locations: [], look: 'tabs' }, global: { stubs } })
    expect(visitor.findComponent(FiltersStub).exists()).toBe(false)
    expect(visitor.findComponent(LocationTabsStub).exists()).toBe(false)
  })

  // covers: T4
  it('Locations default look is the list: no tabs', () => {
    const w = mount(LayoutLocations, { props: { locations: [{ id: 'a', title: 'A' }] as any }, global: { stubs } })
    expect(w.findComponent(LocationTabsStub).exists()).toBe(false)
    expect(w.findAll('button')).toHaveLength(1)
  })

  // covers: T1
  it('Locations renders one button per location, marks the selected ones, and emits toggle-location', async () => {
    const w = mount(LayoutLocations, {
      props: { locations: [{ id: 'a', title: 'Hall A' }, { id: 'b', title: { en: 'Hall B' } }] as any, selectedLocations: ['b'] },
      global: { stubs },
    })
    const buttons = w.findAll('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]!.text()).toContain('Hall A')
    expect(buttons[0]!.attributes('aria-pressed')).toBe('false')
    expect(buttons[1]!.attributes('aria-pressed')).toBe('true')
    await buttons[0]!.trigger('click')
    expect(w.emitted('toggle-location')).toEqual([['a']])
  })
})

describe('the calendar-only block is fed by props (#3652)', () => {
  const filters = { statuses: [], locations: ['a'], showCancelled: true }
  const unavailable = () => false
  const reason = () => null

  // covers: T2
  it('passes the feed props down and starts in its `view` setting', () => {
    const w = mount(LayoutCalendarOnly, {
      props: {
        bookings,
        locations: [{ id: 'a' }] as any,
        settings: { id: 's' } as any,
        filters,
        selectedDate: day,
        creatingAtDate: day,
        date: day,
        isDateUnavailable: unavailable,
        getBlockedReason: reason,
        view: 'week',
      },
      global: { stubs },
    })
    const passed = w.findComponent(CalendarStub).props() as Record<string, unknown>
    expect(passed.bookings).toEqual(bookings)
    expect(passed.locations).toEqual([{ id: 'a' }])
    expect(passed.settings).toEqual({ id: 's' })
    expect(passed.filters).toEqual(filters)
    expect(passed.selectedDate).toBe(day)
    expect(passed.creatingAtDate).toBe(day)
    expect(passed.date).toBe(day)
    expect(passed.isDateUnavailable).toBe(unavailable)
    expect(passed.getBlockedReason).toBe(reason)
    expect(passed.view).toBe('week')
  })

  // covers: T9 — #5256 fix round: inside the « Calendar » arrangement it has no scroll of its own
  it('CalendarOnly placed alone fills and scrolls its box; with natural it drops h-full overflow-auto', () => {
    const alone = mount(LayoutCalendarOnly, { global: { stubs } })
    expect(alone.classes()).toEqual(expect.arrayContaining(['h-full', 'overflow-auto']))
    const inner = mount(LayoutCalendarOnly, { props: { natural: true }, global: { stubs } })
    expect(inner.classes()).not.toContain('h-full')
    expect(inner.classes()).not.toContain('overflow-auto')
  })

  // covers: T2
  it('without props draws an empty month calendar with the fold handle', () => {
    const w = mount(LayoutCalendarOnly, { global: { stubs } })
    const passed = w.findComponent(CalendarStub).props() as Record<string, unknown>
    expect(passed.bookings).toEqual([])
    expect(passed.locations).toEqual([])
    expect(passed.view).toBe('month')
    expect(passed.date).toBeUndefined()
    expect(w.findComponent(FoldHandleStub).exists()).toBe(true)
  })

  // covers: T2
  it('a bad saved `view` falls back to month; a Builder change to `view` applies', async () => {
    const w = mount(LayoutCalendarOnly, { props: { view: 'sideways' }, global: { stubs } })
    expect(w.findComponent(CalendarStub).props('view')).toBe('month')
    await w.setProps({ view: 'week' })
    expect(w.findComponent(CalendarStub).props('view')).toBe('week')
  })

  // covers: T2
  it('switches view through the fold handle without emitting anything', async () => {
    const w = mount(LayoutCalendarOnly, { props: { view: 'month' }, global: { stubs } })
    const fold = w.findComponent(FoldHandleStub)
    expect(fold.props('modelValue')).toBe('month')
    fold.vm.$emit('update:modelValue', 'week')
    await w.vm.$nextTick()
    expect(w.findComponent(CalendarStub).props('view')).toBe('week')
    expect(w.findComponent(FoldHandleStub).props('modelValue')).toBe('week')
    expect(Object.keys(w.emitted())).not.toContain('update:view')
    expect(Object.keys(w.emitted()).filter(e => !['click'].includes(e))).toEqual([])
  })

  // covers: T2
  it('hides the fold handle when allowViewSwitch is false', () => {
    const w = mount(LayoutCalendarOnly, { props: { allowViewSwitch: false }, global: { stubs } })
    expect(w.findComponent(FoldHandleStub).exists()).toBe(false)
  })

  // covers: T2
  it('re-emits select / dayClick with its dateTap (dropping select(null)) and the other events', () => {
    const w = mount(LayoutCalendarOnly, { props: { dateTap: 'list' }, global: { stubs } })
    const cal = w.findComponent(CalendarStub)
    const later = new Date(2027, 0, 5)
    cal.vm.$emit('select', day)
    cal.vm.$emit('select', null)
    cal.vm.$emit('day-click', day)
    cal.vm.$emit('hover-booking', 'b1')
    cal.vm.$emit('today')
    cal.vm.$emit('update:filters', filters)
    cal.vm.$emit('update:date', later)
    expect(w.emitted('select')).toEqual([[day, 'list', expect.any(String)]])
    expect(w.emitted('dayClick')).toEqual([[day, 'list', expect.any(String)]])
    // the same calendar id on both, so the store can aim a pop-up at it (#2562)
    const id = w.emitted('select')![0]![2] as string
    expect(id).not.toBe('')
    expect(w.emitted('dayClick')![0]![2]).toBe(id)
    expect(w.emitted('hoverBooking')).toEqual([['b1']])
    expect(w.emitted('today')).toHaveLength(1)
    expect(w.emitted('update:filters')).toEqual([[filters]])
    expect(w.emitted('update:date')).toEqual([[later]])
  })

  // covers: T2
  it('defaults dateTap to auto', () => {
    const w = mount(LayoutCalendarOnly, { global: { stubs } })
    w.findComponent(CalendarStub).vm.$emit('day-click', day)
    expect(w.emitted('dayClick')).toEqual([[day, 'auto', expect.any(String)]])
  })

  // covers: T2 (#2562)
  it('two calendars on one page send different ids, and each keeps its own', () => {
    // `useId` is unique within one app, so both calendars mount in the same one.
    const Two = defineComponent({ setup: () => () => h('div', [h(LayoutCalendarOnly), h(LayoutCalendarOnly)]) })
    const w = mount(Two, { global: { stubs } })
    const [a, b] = w.findAllComponents(LayoutCalendarOnly)
    a!.findComponent(CalendarStub).vm.$emit('select', day)
    a!.findComponent(CalendarStub).vm.$emit('day-click', day)
    b!.findComponent(CalendarStub).vm.$emit('select', day)
    const idA = a!.emitted('select')![0]![2]
    expect(a!.emitted('dayClick')![0]![2]).toBe(idA)
    expect(b!.emitted('select')![0]![2]).not.toBe(idA)
  })

  // covers: T2 (#2562)
  it('opens the new-booking pop-up only when createPopupFor is its own id and a day is being booked', async () => {
    const w = mount(LayoutCalendarOnly, { props: { activeLocationFilter: ['a'] }, global: { stubs } })
    w.findComponent(CalendarStub).vm.$emit('select', day)
    const id = w.emitted('select')![0]![2] as string
    const modal = () => w.findComponent(ModalStub)

    expect(modal().props('open')).toBe(false)
    await w.setProps({ createPopupFor: id })
    // no day being booked yet
    expect(modal().props('open')).toBe(false)
    await w.setProps({ creatingAtDate: day })
    expect(modal().props('open')).toBe(true)
    const card = w.findComponent(CreateCardStub)
    expect(card.props('date')).toBe(day)
    expect(card.props('activeLocationFilter')).toEqual(['a'])
    card.vm.$emit('created')
    card.vm.$emit('cancel')
    expect(w.emitted('created')).toHaveLength(1)
    expect(w.emitted('cancel')).toHaveLength(1)

    // closing the pop-up cancels the new booking
    modal().vm.$emit('update:open', false)
    expect(w.emitted('cancel')).toHaveLength(2)

    // another calendar's id: closed
    await w.setProps({ createPopupFor: 'someone-else' })
    expect(modal().props('open')).toBe(false)
    expect(w.findComponent(CreateCardStub).exists()).toBe(false)
  })

})

describe('the New booking block is fed by props (#2562)', () => {
  // covers: T2
  it('without props shows the day picker; picking a day emits newBooking', () => {
    const unavailable = () => true
    const w = mount(LayoutCreate, { props: { isDateUnavailable: unavailable }, global: { stubs } })
    expect(w.findComponent(CreateCardStub).exists()).toBe(false)
    const picker = w.findComponent(PickerStub)
    expect(picker.exists()).toBe(true)
    expect(picker.props('picker')).toBe(true)
    expect(picker.props('isDateDisabled')).toBe(unavailable)
    expect(picker.props('placeholder')).toBe('bookings.createCard.pickDay')
    expect(w.text()).toContain('bookings.calendar.newBooking')
    picker.vm.$emit('update:date', null)
    picker.vm.$emit('update:date', day)
    expect(w.emitted('newBooking')).toEqual([[day]])
  })

  // covers: T2
  it('with creatingAt shows the create card for that day and re-emits created / cancel', () => {
    const w = mount(LayoutCreate, { props: { creatingAt: day, activeLocationFilter: ['a'] }, global: { stubs } })
    expect(w.findComponent(PickerStub).exists()).toBe(false)
    const card = w.findComponent(CreateCardStub)
    expect(card.props('date')).toBe(day)
    expect(card.props('activeLocationFilter')).toEqual(['a'])
    card.vm.$emit('created')
    card.vm.$emit('cancel')
    expect(w.emitted('created')).toHaveLength(1)
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  // covers: T2
  it('in preview mode shows only the read-only note', () => {
    const w = mount(LayoutCreate, { props: { readOnly: true, creatingAt: day }, global: { stubs } })
    expect(w.findComponent(PickerStub).exists()).toBe(false)
    expect(w.findComponent(CreateCardStub).exists()).toBe(false)
    expect(w.text()).toBe('bookings.createCard.readOnly')
  })

  // covers: T2
  it('emits attach on mount and detach on unmount', () => {
    const calls: string[] = []
    const w = mount(LayoutCreate, {
      props: { onAttach: () => calls.push('attach'), onDetach: () => calls.push('detach') } as any,
      global: { stubs },
    })
    expect(calls).toEqual(['attach'])
    w.unmount()
    expect(calls).toEqual(['attach', 'detach'])
  })
})

describe('the New booking picker shows the big calendar\'s slot grid (#4948)', () => {
  const locations = [
    { id: 'a', title: 'A', color: '#ff0000', slots: [{ id: 's1', label: '09:00' }, { id: 's2', label: '10:00' }], products: [{ product: 'P', stock: 1 }] },
    { id: 'b', title: 'B', color: '#00ff00', slots: [], products: [{ product: 'Q', stock: 1 }] },
  ] as any
  const dayBookings = [{ id: 'b1', date: '2026-11-20', status: 'confirmed', location: 'a', slot: '["s1"]', product: 'P', quantity: 1 }] as any
  const cell = (w: ReturnType<typeof mount>, d: number) => w.find(`[data-cell="${d}"]`)

  // covers: T2
  it('every day shows one slot row per location in its colour; the booked slot is marked on the busy day only', () => {
    const w = mount(LayoutCreate, { props: { bookings: dayBookings, locations }, global: { stubs } })
    const rows = cell(w, 20).findAll('[data-row]')
    expect(rows.map(r => r.attributes('data-color'))).toEqual(['#ff0000', '#00ff00'])
    expect(rows[0]!.attributes('data-booked')).toBe('s1')
    // the location with the most slots is the dots row; the others stretch as bars, like the big calendar
    expect(rows.map(r => r.attributes('data-variant'))).toEqual(['dots', 'bars'])
    expect(cell(w, 20).text()).toContain('20')
    const empty = cell(w, 21).findAll('[data-row]')
    expect(empty).toHaveLength(2)
    expect(empty.every(r => r.attributes('data-booked') === '')).toBe(true)
    expect(cell(w, 21).text()).toContain('21')
  })

  // covers: T2
  it('the rows follow the location filter: filtered to the other location, only its row shows', () => {
    const w = mount(LayoutCreate, {
      props: { bookings: dayBookings, locations, filters: { statuses: [], locations: ['b'], showCancelled: false } },
      global: { stubs },
    })
    const rows = cell(w, 20).findAll('[data-row]')
    expect(rows.map(r => r.attributes('data-color'))).toEqual(['#00ff00'])
    expect(rows[0]!.attributes('data-booked')).toBe('')
  })
})

describe('the Map block wraps PanelMap (#4948)', () => {
  const withCoords = [
    { id: 'a', title: 'A', location: JSON.stringify({ type: 'Point', coordinates: [4.7, 50.88] }) },
    { id: 'b', title: 'B', location: null },
  ] as any
  const setMaps = (on: boolean) => { ;(globalThis as any).useAppConfig = () => (on ? { croutonApps: { maps: {} } } : {}) }

  // covers: T2
  it('without the crouton-maps layer it shows the needs-maps hint', () => {
    setMaps(false)
    const w = mount(LayoutMap, { props: { locations: withCoords }, global: { stubs } })
    expect(w.findComponent(PanelMapStub).exists()).toBe(false)
    expect(w.text()).toBe('bookings.map.needsMaps')
  })

  // covers: T2
  it('with maps but no coordinates it shows the no-coordinates hint', () => {
    setMaps(true)
    const w = mount(LayoutMap, { props: { locations: [{ id: 'b', title: 'B', location: null }] as any }, global: { stubs } })
    expect(w.findComponent(PanelMapStub).exists()).toBe(false)
    expect(w.text()).toBe('bookings.map.noCoordinates')
  })

  // covers: T3 — #5256: with an Options block on the copy the map follows « Carte »
  it('followShowMap + showMap=false renders nothing; showMap=true renders PanelMap; followShowMap=false shows as before', async () => {
    setMaps(true)
    const w = mount(LayoutMap, { props: { locations: withCoords, followShowMap: true, showMap: false }, global: { stubs } })
    expect(w.findComponent(PanelMapStub).exists()).toBe(false)
    expect(w.text()).toBe('')
    expect(w.find('div').exists()).toBe(false)
    await w.setProps({ showMap: true })
    expect(w.findComponent(PanelMapStub).exists()).toBe(true)
    await w.setProps({ followShowMap: false, showMap: false })
    expect(w.findComponent(PanelMapStub).exists()).toBe(true)
  })

  // covers: T2
  it('otherwise renders PanelMap with fitAll + the locations, and re-emits toggle-location', () => {
    setMaps(true)
    const w = mount(LayoutMap, { props: { locations: withCoords, selectedLocations: ['a'] }, global: { stubs } })
    const map = w.findComponent(PanelMapStub)
    expect(map.exists()).toBe(true)
    // #5154: the map draws at the Panel's own height — no `fill` is passed.
    expect(map.attributes('fill')).toBeUndefined()
    expect(map.props('fitAll')).toBe(true)
    expect(map.props('locations')).toEqual(withCoords)
    expect(map.props('selectedLocations')).toEqual(['a'])
    map.vm.$emit('toggle-location', 'a')
    expect(w.emitted('toggle-location')).toEqual([['a']])
  })
})

describe('List tells the store it is there; no block loads data (#3652)', () => {
  // covers: T9 — #5256: a given scrollRoot is passed down and the block stops scrolling itself
  it('List with a scrollRoot passes it on and drops its own h-full overflow-auto; without one it scrolls its own box', async () => {
    const own = mount(LayoutList, { global: { stubs } })
    await own.vm.$nextTick()
    expect(own.classes()).toEqual(expect.arrayContaining(['h-full', 'overflow-auto']))
    expect(own.findComponent(ListStub).props('scrollRoot')).toBe(own.element)

    const root = document.createElement('div')
    const inner = mount(LayoutList, { props: { scrollRoot: root }, global: { stubs } })
    expect(inner.classes()).not.toContain('overflow-auto')
    expect(inner.classes()).not.toContain('h-full')
    expect(inner.findComponent(ListStub).props('scrollRoot')).toBe(root)
  })

  // #5256 sticky round: in a box that grows with its content the page scroll is the list's scroll root
  it('List with scrollRoot \'page\' has no scroll of its own and hands the list no root (the page)', async () => {
    const w = mount(LayoutList, { props: { scrollRoot: 'page' }, global: { stubs } })
    await w.vm.$nextTick()
    expect(w.classes()).not.toContain('overflow-auto')
    expect(w.classes()).not.toContain('h-full')
    expect(w.findComponent(ListStub).props('scrollRoot')).toBeNull()
  })

  // covers: T2
  it('List emits attach on mount and detach on unmount', () => {
    const calls: string[] = []
    const w = mount(LayoutList, {
      props: { onAttach: () => calls.push('attach'), onDetach: () => calls.push('detach') } as any,
      global: { stubs },
    })
    expect(calls).toEqual(['attach'])
    w.unmount()
    expect(calls).toEqual(['attach', 'detach'])
  })

  // covers: T1, T2 (#3652)
  it('none of the four blocks loads data or uses the old shared filter composable', () => {
    for (const file of ['List.vue', 'Filters.vue', 'Locations.vue', 'Map.vue', 'CalendarOnly.vue', 'Create.vue']) {
      const src = readFileSync(resolve(__dirname, '../app/components/Layout', file), 'utf8')
      expect(src, file).not.toMatch(/useBookingsList\(|useBookingsLayoutFilters\(|useCrouton\(|useTeam\(/)
    }
  })
})

describe('the Bookings list block has a widget form (#6112)', () => {
  // covers: T2 — no variant, 'full' or unknown draws exactly today's list
  it.each([undefined, 'full', 'nonsense'])('variant %s draws the full list, not the widget', (variant) => {
    const w = mount(LayoutList, { props: { bookings, ...(variant ? { variant } : {}) }, global: { stubs } })
    expect(w.findComponent(ListStub).exists()).toBe(true)
    expect(w.findComponent(ListWidgetStub).exists()).toBe(false)
  })

  // covers: T2
  it('variant widget draws the widget with the store state, not the list', () => {
    const w = mount(LayoutList, { props: { bookings, loading: true, variant: 'widget' }, global: { stubs } })
    expect(w.findComponent(ListStub).exists()).toBe(false)
    const widget = w.findComponent(ListWidgetStub)
    expect(widget.exists()).toBe(true)
    expect(widget.props('bookings')).toEqual(bookings)
    expect(widget.props('loading')).toBe(true)
  })

  const track = (props: Record<string, unknown>) => {
    const calls: string[] = []
    const w = mount(LayoutList, {
      props: { ...props, onAttach: () => calls.push('attach'), onDetach: () => calls.push('detach') } as any,
      global: { stubs },
    })
    return { w, calls }
  }

  // covers: T2 (#6138)
  it('widget: passes activeLocationFilter and re-emits the widget\'s updated', async () => {
    const calls: string[] = []
    const w = mount(LayoutList, {
      props: {
        bookings,
        variant: 'widget',
        activeLocationFilter: ['loc-1'],
        onUpdated: () => calls.push('updated'),
        onAttach: () => calls.push('attach'),
        onDetach: () => calls.push('detach'),
      } as any,
      global: { stubs },
    })
    const widget = w.findComponent(ListWidgetStub)
    expect(widget.props('activeLocationFilter')).toEqual(['loc-1'])
    widget.vm.$emit('updated')
    await w.vm.$nextTick()
    expect(w.emitted('updated')).toHaveLength(1)
    w.unmount()
    expect(calls).toEqual(['updated'])
  })

  // covers: T3 — a widget never counts as a list
  it('widget: mount + unmount emits no attach and no detach', () => {
    const { w, calls } = track({ variant: 'widget' })
    w.unmount()
    expect(calls).toEqual([])
  })

  // covers: T3
  it('no variant: mount + unmount emits one attach and one detach', () => {
    const { w, calls } = track({})
    w.unmount()
    expect(calls).toEqual(['attach', 'detach'])
  })

  // covers: T3
  it('switching full → widget → full emits detach, then attach', async () => {
    const { w, calls } = track({ variant: 'full' })
    await w.setProps({ variant: 'widget' })
    await w.setProps({ variant: 'full' })
    expect(calls).toEqual(['attach', 'detach', 'attach'])
    w.unmount()
    expect(calls).toEqual(['attach', 'detach', 'attach', 'detach'])
  })
})
