// @vitest-environment happy-dom
/**
 * #5256 — the « Calendar » block composes the small bookings blocks itself:
 * Locations (`look: 'tabs'`) + Options / Calendar (only, week) / Map / List, one
 * column at every width; Map + List share one scroll area handed to the List as
 * its `scrollRoot`. Children are stubbed (their own tests cover them); this pins
 * the arrangement, the props it passes, and the `part` event routing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import LayoutCalendar from '../app/components/LayoutCalendar.vue'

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
const CalendarOnly = partStub('CroutonBookingsLayoutCalendarOnly', ['bookings', 'filters', 'dateTap', 'view', 'allowViewSwitch'])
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

afterEach(() => { vi.restoreAllMocks() })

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
    // Locations + Options share the top row; Options gets a definite share of it
    const top = w.find('[data-part="top"]')
    expect(top.findAll('[data-block]').map(e => e.attributes('data-block'))).toEqual(ORDER.slice(0, 2))
    expect(top.classes()).toContain('grid-cols-[minmax(0,1fr)_minmax(2.5rem,40%)]')
    // one column, no width branch: the same order whatever the box, and no @-breakpoint layout classes
    expect(w.find('[data-part-root]').classes()).toEqual(expect.arrayContaining(['@container', 'flex', 'flex-col']))
    expect(src).not.toMatch(/@(xs|sm|md|lg|xl|\dxl):(grid-cols|flex-row|col-span)/)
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
    const w = mount(LayoutCalendar, { global: { stubs } })
    await w.vm.$nextTick()
    expect(w.find('[data-part="top"]').classes()).toContain('shrink-0')
    expect(w.find('[data-part="calendar"]').classes()).toContain('shrink-0')
    const scroll = w.find('[data-part="scroll"]')
    expect(scroll.classes()).toEqual(expect.arrayContaining(['flex-1', 'min-h-0', 'overflow-y-auto']))
    expect(scroll.findAll('[data-block]').map(e => e.attributes('data-block'))).toEqual(ORDER.slice(3))
    expect(w.findComponent(List).props('scrollRoot')).toBe(scroll.element)
    expect(w.find('[data-part-root]').classes()).toEqual(expect.arrayContaining(['h-full', 'min-h-0']))
  })
})
