// @vitest-environment happy-dom
/**
 * #5256 — the « Calendar » block composes the small bookings blocks itself:
 * Locations (`look: 'tabs'`) + Options / Calendar (only, week) / Map / List, one
 * column at every width; Map + List share one scroll area handed to the List as
 * its `scrollRoot`. Children are stubbed (their own tests cover them); this pins
 * the arrangement, the props it passes, and the `part` event routing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import LayoutCalendar from '../app/components/LayoutCalendar.vue'
import RealLayoutMap from '../app/components/Layout/Map.vue'

const src = readFileSync(resolve(__dirname, '../app/components/LayoutCalendar.vue'), 'utf8')
// the file without its comments (the header explains what it no longer renders)
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')

/** A stub that records its props and can emit anything. */
function partStub(name: string, propNames: string[]) {
  return defineComponent({
    name,
    props: propNames,
    setup: () => () => h('div', { 'data-block': name }),
  })
}
const Locations = partStub('CroutonBookingsLayoutLocations', ['locations', 'selectedLocations', 'look', 'canManageLocations'])
const Options = partStub('CroutonBookingsLayoutFilters', ['filters', 'locations', 'showMap'])
/** Like the real Calendar (only), it exposes its own week/month view (fold handle state) as `view`. */
const shownView = ref<'week' | 'month'>('week')
const CalendarOnly = defineComponent({
  name: 'CroutonBookingsLayoutCalendarOnly',
  props: ['bookings', 'filters', 'dateTap', 'view', 'allowViewSwitch', 'natural'],
  setup: (_p, { expose }) => {
    expose({ view: shownView })
    return () => h('div', { 'data-block': 'CroutonBookingsLayoutCalendarOnly' })
  },
})
const MapBlock = partStub('CroutonBookingsLayoutMap', ['locations', 'selectedLocations', 'followShowMap', 'showMap'])
const List = partStub('CroutonBookingsLayoutList', ['bookings', 'scrollRoot'])
const stubs = {
  CroutonBookingsLayoutLocations: Locations,
  CroutonBookingsLayoutFilters: Options,
  CroutonBookingsLayoutCalendarOnly: CalendarOnly,
  CroutonBookingsLayoutMap: MapBlock,
  CroutonBookingsLayoutList: List,
}
const ORDER = ['CroutonBookingsLayoutLocations', 'CroutonBookingsLayoutFilters', 'CroutonBookingsLayoutCalendarOnly', 'CroutonBookingsLayoutMap', 'CroutonBookingsLayoutList']
const order = (w: ReturnType<typeof mount>) => w.findAll('[data-block]').map(e => e.attributes('data-block'))

afterEach(() => {
  vi.restoreAllMocks()
  shownView.value = 'week'
  document.body.innerHTML = ''
})

/**
 * A box with a fixed height (Standard / Screen height, the editor): crouton-layout's
 * renderer gives the block `h-full w-full overflow-auto`. happy-dom has no Tailwind
 * stylesheet, so the box's overflow is set inline as well — the block reads it from
 * the root's computed style.
 */
const BOUND_BOX = { class: 'h-full w-full overflow-auto', style: 'overflow: auto; overflow-y: auto' }
/** Mount in a box with a fixed height (attached, so happy-dom computes the root's style). */
const mountBound = () => mount(LayoutCalendar, { attrs: BOUND_BOX, attachTo: document.body, global: { stubs } })
/** A box that grows with its content (#5286): the renderer gives the block only `w-full`. */
const AUTO_BOX = { class: 'w-full' }

describe('the « Calendar » block composes the small blocks (#5256)', () => {
  // covers: T5
  it('renders no Panel and nothing from crouton-layout, and no static style= on a child block', () => {
    expect(code).not.toMatch(/CroutonBookingsPanel\b/)
    expect(code).not.toMatch(/CroutonLayoutRenderer|useLayoutLeafBinding/)
    expect(code).not.toMatch(/@fyit\/crouton-layout/)
    expect(code).not.toMatch(/<CroutonBookingsLayout\w+[^>]*\sstyle=/)
  })

  // covers: T5
  it('renders the five blocks in the one-column order with registry-like settings, fed from `parts`', () => {
    const filters = { statuses: [], locations: ['a'], showCancelled: false }
    const parts = {
      'bookings-locations': { locations: [{ id: 'a' }], selectedLocations: ['a'], canManageLocations: true },
      'bookings-filters': { filters, locations: [{ id: 'a' }], showMap: true },
      'bookings-calendar-only': { bookings: [{ id: 'b1' }], filters },
      'bookings-map': { locations: [{ id: 'a' }], selectedLocations: ['a'], followShowMap: true, showMap: true },
      'bookings-list': { bookings: [{ id: 'b1' }] },
    }
    const w = mount(LayoutCalendar, { props: { parts }, global: { stubs } })
    expect(order(w)).toEqual(ORDER)
    const loc = w.findComponent(Locations)
    expect(loc.props('look')).toBe('tabs')
    expect(loc.props('selectedLocations')).toEqual(['a'])
    expect(loc.props('canManageLocations')).toBe(true)
    expect(w.findComponent(Options).props('filters')).toEqual(filters)
    expect(w.findComponent(Options).props('showMap')).toBe(true)
    const cal = w.findComponent(CalendarOnly)
    expect(cal.props('view')).toBe('week')
    expect(cal.props('allowViewSwitch')).toBe(true)
    expect(cal.props('dateTap')).toBe('auto')
    expect(cal.props('bookings')).toEqual([{ id: 'b1' }])
    expect(w.findComponent(MapBlock).props('followShowMap')).toBe(true)
    expect(w.findComponent(List).props('bookings')).toEqual([{ id: 'b1' }])
    // Locations + Options share the top row
    const top = w.find('[data-part="top"]')
    expect(top.findAll('[data-block]').map(e => e.attributes('data-block'))).toEqual(ORDER.slice(0, 2))
    // one column, no width branch: the same order whatever the box, and no @-breakpoint layout classes
    // (only the top row's Options column width follows the block's own width — #5256 fix round)
    expect(w.find('[data-part-root]').classes()).toEqual(expect.arrayContaining(['@container', 'flex', 'flex-col']))
    const srcWithoutTopColumns = src.replace('@xl:grid-cols-[minmax(0,1fr)_minmax(16rem,40%)]', '')
    expect(srcWithoutTopColumns).not.toMatch(/@(xs|sm|md|lg|xl|\dxl):(grid-cols|flex-row|col-span)/)
  })

  // covers: T5
  it('re-emits every child event as `part` with its block id and the event\'s own args', () => {
    const w = mount(LayoutCalendar, { global: { stubs } })
    const f = { statuses: [], locations: [], showCancelled: true }
    w.findComponent(Locations).vm.$emit('update:locations', 'a')
    w.findComponent(Options).vm.$emit('update:filters', f)
    w.findComponent(Options).vm.$emit('update:showMap', true)
    w.findComponent(CalendarOnly).vm.$emit('dayClick', 'd', 'auto', 'id1')
    w.findComponent(MapBlock).vm.$emit('toggle-location', 'b')
    w.findComponent(List).vm.$emit('attach')
    expect(w.emitted('part')).toEqual([
      ['bookings-locations', 'update:locations', 'a'],
      ['bookings-filters', 'update:filters', f],
      ['bookings-filters', 'update:showMap', true],
      ['bookings-calendar-only', 'dayClick', 'd', 'auto', 'id1'],
      ['bookings-map', 'toggle-location', 'b'],
      ['bookings-list', 'attach'],
    ])
  })

  // covers: T8
  it('with no props (page editor, builder canvas) renders the empty arrangement without errors or warnings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = mount(LayoutCalendar, { global: { stubs } })
    expect(order(w)).toEqual(ORDER)
    expect(w.findComponent(Locations).props('look')).toBe('tabs')
    expect(w.findComponent(CalendarOnly).props('view')).toBe('week')
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  // covers: T9
  it('the top row and calendar stay put (shrink-0); Map + List share one scroll area that is the List\'s scrollRoot', async () => {
    const w = mountBound()
    await w.vm.$nextTick()
    expect(w.find('[data-part="top"]').classes()).toContain('shrink-0')
    expect(w.find('[data-part="calendar"]').classes()).toContain('shrink-0')
    const scroll = w.find('[data-part="scroll"]')
    expect(scroll.classes()).toEqual(expect.arrayContaining(['flex-1', 'overflow-y-auto']))
    expect(scroll.findAll('[data-block]').map(e => e.attributes('data-block'))).toEqual(ORDER.slice(3))
    expect(w.findComponent(List).props('scrollRoot')).toBe(scroll.element)
    expect(w.find('[data-part-root]').classes()).toEqual(expect.arrayContaining(['h-full', 'min-h-0']))
  })

  // covers: T9 — fix round (owner phone test, 15 Dec): the location tabs take all the free width
  it('the top row gives the tabs all the free width: a narrow block gives Options only the ⚙︎ column, a wide block (@xl) at least 16rem', () => {
    const w = mount(LayoutCalendar, { global: { stubs } })
    // the block's own container query decides it (the root is the @container)
    expect(w.find('[data-part-root]').classes()).toContain('@container')
    const cols = w.find('[data-part="top"]').classes().filter(c => c.includes('grid-cols-'))
    // narrow block (no @xl): tabs = 1fr, Options = the icon's width — no fixed % share
    expect(cols).toContain('grid-cols-[minmax(0,1fr)_2.5rem]')
    // wide block: Options' own @3xs (16rem) query still sees a real width, so it shows its buttons
    expect(cols).toContain('@xl:grid-cols-[minmax(0,1fr)_minmax(16rem,40%)]')
    expect(cols.some(c => !c.startsWith('@') && c.includes('%'))).toBe(false)
  })

  // covers: T9 — fix round: the calendar row is its natural height with no scroll container of its own
  it('the calendar row has no scroll container: no overflow or fixed height on the row, CalendarOnly gets natural: true', () => {
    const w = mount(LayoutCalendar, { global: { stubs } })
    const row = w.find('[data-part="calendar"]')
    expect(row.classes()).toContain('shrink-0')
    expect(row.classes().some(c => /^(overflow-|h-|max-h-|min-h-)/.test(c))).toBe(false)
    expect(w.findComponent(CalendarOnly).props('natural')).toBe(true)
  })

  // covers: T9 — fix round: month view in a short box (the real 480 px layout is checked in e2e)
  it('when the fixed rows outgrow the box, the whole block scrolls as one with the tabs row sticky and the list keeps room', async () => {
    const w = mountBound()
    await w.vm.$nextTick()
    // the box makes the block root the scroll container (#5256 sticky round: no longer the block's own class)
    expect(w.find('[data-part-root]').classes()).toContain('overflow-auto')
    // week view: the tabs row sits in the sticky wrapper; month view: the tabs row sticks itself
    expect(w.find('[data-part="sticky"]').classes()).toEqual(expect.arrayContaining(['sticky', 'top-0']))
    expect(w.find('[data-part="sticky"] [data-part="top"]').exists()).toBe(true)
    shownView.value = 'month'
    await w.vm.$nextTick()
    expect(w.find('[data-part="top"]').classes()).toEqual(expect.arrayContaining(['sticky', 'top-0']))
    // month view (phone round 16 Dec): the Map + List area has no scroll of its own, so it
    // never collapses under a tall month grid — the block root scrolls grid + list as one
    const scroll = w.find('[data-part="scroll"]')
    expect(scroll.classes()).toContain('shrink-0')
    expect(scroll.classes().some(c => /^(overflow-|flex-1|min-h-0)/.test(c))).toBe(false)
    expect(w.findComponent(List).props('scrollRoot')).toBe(w.find('[data-part-root]').element)
  })
})

// #5256 sticky round (owner, 15 Dec 22:01 Bangkok): a box that grows with its content (#5286)
describe('the « Calendar » block keeps its top on screen with sticky', () => {
  it('week view: one sticky wrapper (with the block background) holds the tabs row and the calendar row', async () => {
    const w = mount(LayoutCalendar, { attrs: AUTO_BOX, global: { stubs } })
    await w.vm.$nextTick()
    const sticky = w.find('[data-part="sticky"]')
    expect(sticky.classes()).toEqual(expect.arrayContaining(['sticky', 'top-0', 'z-10', 'bg-default']))
    expect(sticky.find('[data-part="top"]').exists()).toBe(true)
    expect(sticky.find('[data-part="calendar"]').exists()).toBe(true)
    // Map + List are not in it
    expect(sticky.find('[data-part="scroll"]').exists()).toBe(false)
  })

  it('month view: only the tabs row sticks; the month grid row is not sticky, and the calendar is not remounted', async () => {
    const w = mount(LayoutCalendar, { attrs: AUTO_BOX, global: { stubs } })
    const cal = w.findComponent(CalendarOnly).vm
    shownView.value = 'month'
    await w.vm.$nextTick()
    const sticky = w.find('[data-part="sticky"]')
    expect(sticky.classes()).toEqual(['contents'])
    expect(w.find('[data-part="top"]').classes()).toEqual(expect.arrayContaining(['sticky', 'top-0', 'z-10', 'bg-default']))
    expect(w.find('[data-part="calendar"]').classes()).not.toContain('sticky')
    expect(w.findComponent(CalendarOnly).vm).toBe(cal)
    // back to week: the wrapper sticks again
    shownView.value = 'week'
    await w.vm.$nextTick()
    expect(w.find('[data-part="sticky"]').classes()).toContain('sticky')
    expect(w.find('[data-part="top"]').classes()).not.toContain('sticky')
  })

  it('in an auto-height box the block has no scroll container of its own and the page is the List\'s scroll root', async () => {
    const w = mount(LayoutCalendar, { attrs: AUTO_BOX, global: { stubs } })
    await w.vm.$nextTick()
    const root = w.find('[data-part-root]')
    expect(root.classes().some(c => /^overflow-/.test(c))).toBe(false)
    const scroll = w.find('[data-part="scroll"]')
    expect(scroll.classes().some(c => /^(overflow-|min-h-|flex-1)/.test(c))).toBe(false)
    expect(getComputedStyle(scroll.element).overflowY).not.toMatch(/auto|scroll/)
    expect(w.findComponent(List).props('scrollRoot')).toBe('page')
  })

  it('in a height-bound box the Map + List area keeps its own scroll and is the List\'s scroll root', async () => {
    const w = mountBound()
    await w.vm.$nextTick()
    const scroll = w.find('[data-part="scroll"]')
    expect(scroll.classes()).toEqual(expect.arrayContaining(['flex-1', 'min-h-48', 'overflow-y-auto']))
    expect(w.findComponent(List).props('scrollRoot')).toBe(scroll.element)
  })
})

// #5256 phone round (owner, 16 Dec 12:21 Bangkok): month view sticks the tabs row + the
// month title row; the month grid scrolls away with the list. The title row's own
// stickiness lives in Calendar.vue (`flatMonth`) — checked below from its source and,
// in a real browser, in e2e/bookings-calendar-block.smoke.spec.ts.
describe('month view: tabs row + month title stay, the month grid scrolls away (#5256)', () => {
  const calendarSrc = readFileSync(resolve(__dirname, '../app/components/Calendar.vue'), 'utf8')
  const calendarOnlySrc = readFileSync(resolve(__dirname, '../app/components/Layout/CalendarOnly.vue'), 'utf8')
  const flatMonth = (calendarSrc.match(/const FLAT_MONTH = '([^']+)'/)?.[1] ?? '').split(/\s+/)

  it('in month view the calendar row is not in a sticky box: the wrapper and the calendar row are `contents`', async () => {
    const w = mountBound()
    await w.vm.$nextTick()
    shownView.value = 'month'
    await w.vm.$nextTick()
    expect(w.find('[data-part="sticky"]').classes()).toEqual(['contents'])
    const row = w.find('[data-part="calendar"]')
    expect(row.classes()).toEqual(['contents'])
    expect(row.classes()).not.toContain('sticky')
    // the tabs row is the sticky part, and it tells the month title where to stick
    expect(w.find('[data-part="top"]').classes()).toEqual(expect.arrayContaining(['sticky', 'top-0']))
    expect((w.find('[data-part-root]').element as HTMLElement).style.getPropertyValue('--bookings-sticky-top')).toMatch(/^\d+px$/)
    // the grid flows with the list: one scroll (the block root), not a fixed grid over a scrolling list
    expect(w.find('[data-part="scroll"]').classes()).not.toContain('overflow-y-auto')
    expect(w.findComponent(List).props('scrollRoot')).toBe(w.find('[data-part-root]').element)
    // back to week: the week strip sticks with the tabs again, list in its own scroll area
    shownView.value = 'week'
    await w.vm.$nextTick()
    expect(w.find('[data-part="calendar"]').classes()).toEqual(['shrink-0'])
    expect(w.find('[data-part="scroll"]').classes()).toContain('overflow-y-auto')
  })

  it('the month title row is sticky right under the tabs row; the weekday row and grid are not', () => {
    // the title row is the month's first child
    expect(flatMonth).toEqual(expect.arrayContaining([
      'contents',
      '[&>:first-child]:sticky',
      '[&>:first-child]:top-[var(--bookings-sticky-top,0px)]',
      '[&>:first-child]:z-10',
      '[&>:first-child]:bg-default',
    ]))
    // nothing else in the month sticks (the grid scrolls away)
    expect(flatMonth.filter(c => c.includes('sticky') && !c.startsWith('[&>:first-child]'))).toEqual([])
    // the month gets it only when flat; Calendar's own root then is `contents` too
    expect(calendarSrc).toContain(`:class="flatMonth ? FLAT_MONTH : undefined"`)
    expect(calendarSrc).toContain(`:class="flatMonth && currentView === 'month' ? 'contents' : 'flex flex-col gap-3'"`)
    // CalendarOnly goes flat only in natural + month view (placed alone it is unchanged)
    expect(calendarOnlySrc).toMatch(/const flat = computed\(\(\) => props\.natural && currentView\.value === 'month'\)/)
    expect(calendarOnlySrc).toContain(':flat-month="flat"')
  })

  it('the Options cell is vertically centred with the tabs (items-center, not items-start)', () => {
    const w = mount(LayoutCalendar, { global: { stubs } })
    const top = w.find('[data-part="top"]').classes()
    expect(top).toContain('items-center')
    expect(top).not.toContain('items-start')
  })

  // owner phone test, 16 Dec 17:29 Bangkok: "when loading it visibly loads the map"
  it('with « Carte » off and no Options `attach` yet (server render / before mount), the real Map renders no map and no skeleton', () => {
    ;(globalThis as any).useT = () => ({ t: (k: string) => k })
    ;(globalThis as any).useAppConfig = () => ({ croutonApps: { maps: {} } })
    const PanelMap = partStub('CroutonBookingsPanelMap', ['locations', 'selectedLocations', 'fitAll', 'cooperativeGestures'])
    const Skeleton = defineComponent({ name: 'USkeleton', setup: () => () => h('div', { 'data-skeleton': '' }) })
    // the store's feed before any Options block mounted: followShowMap false, still loading
    const parts = { 'bookings-map': { locations: [], followShowMap: false, showMap: false, loading: true } }
    const w = mount(LayoutCalendar, {
      props: { parts },
      global: { stubs: { ...stubs, CroutonBookingsLayoutMap: RealLayoutMap, CroutonBookingsPanelMap: PanelMap, USkeleton: Skeleton } },
    })
    expect(w.findComponent(RealLayoutMap).props('followShowMap')).toBe(true)
    expect(w.findComponent(PanelMap).exists()).toBe(false)
    expect(w.find('[data-skeleton]').exists()).toBe(false)
    expect(w.find('[data-part="scroll"]').findAll('[data-block]').map(e => e.attributes('data-block'))).toEqual(['CroutonBookingsLayoutList'])
  })

  it('the map in this block takes no one-finger drags: cooperative gestures on', () => {
    const w = mount(LayoutCalendar, { global: { stubs: { ...stubs, CroutonBookingsLayoutMap: partStub('CroutonBookingsLayoutMap', ['locations', 'selectedLocations', 'followShowMap', 'showMap', 'cooperativeGestures']) } } })
    expect(w.findComponent({ name: 'CroutonBookingsLayoutMap' }).props('cooperativeGestures')).toBe(true)
  })
})
