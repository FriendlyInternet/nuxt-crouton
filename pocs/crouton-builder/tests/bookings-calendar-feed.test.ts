// @vitest-environment happy-dom
/**
 * #3652 — the calendar-only block is fed by the `bookings` layout store, through
 * the REAL path a composed page uses:
 *
 *   tree → `CroutonLayoutStoreScope` → the package's `LayoutRenderer` →
 *   `useLayoutLeafBinding` → the `bookings` layout store (its real
 *   `useBookingsList` + real `createBookingsStore`) → the real
 *   `Layout/CalendarOnly.vue` and `Layout/List.vue`.
 *
 * Stubbed: the network (`useFetch` answers by URL), and the leaf UI widgets
 * (`CroutonBookingsCalendar` records the props it gets and lets the test emit
 * its events; `CroutonBookingsCalendarFoldHandle` and `CroutonBookingsList`
 * record theirs). `sanitizeConfig` passes the leaf's config through, so the
 * block's own settings (`dateTap`, `view`) reach it as they do on a page.
 *
 * Lives here, not in crouton-bookings: a domain package must not import
 * crouton-layout (same reason as `bookings-filters-feed.test.ts`).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { collectLayoutStores } from '../../../packages/crouton-core/app/utils/layout-stores'
import LayoutRenderer from '../../../packages/crouton-layout/app/components/LayoutRenderer.vue'
import LayoutStoreScope from '../../../packages/crouton-layout/app/components/LayoutStoreScope.vue'
import LayoutList from '../../../packages/crouton-bookings/app/components/Layout/List.vue'
import LayoutCalendarOnly from '../../../packages/crouton-bookings/app/components/Layout/CalendarOnly.vue'
import { bookingsLayoutStore } from '../../../packages/crouton-bookings/app/utils/bookings-layout-store'

const TEAM = 'seed:org:test1'
const loc = (key: string) => `seed:bookings-location:test1:${key}`
// What admin-bookings (the team) returns.
const TEAM_ROWS = [
  { id: 'bk-0', date: '2026-11-24T09:00:00.000Z', status: 'confirmed', location: loc('center-court'), slot: ['slot-0900'], quantity: 1 },
  { id: 'bk-2', date: '2026-11-25T14:00:00.000Z', status: 'pending', location: loc('park-court'), slot: ['slot-1400'], quantity: 1 },
]
// What calendar-bookings (every taken slot, for a personal copy) returns.
const CALENDAR_ROWS = [
  { id: 'cal-1', date: '2026-11-26T10:00:00.000Z', status: 'confirmed', location: loc('center-court'), slot: ['slot-1000'], quantity: 1 },
]
// What customer-bookings (my bookings) returns.
const MY_ROWS = [
  { id: 'mine-1', date: '2026-11-27T10:00:00.000Z', status: 'confirmed', location: loc('park-court'), slot: ['slot-1000'], quantity: 1 },
]
const LOCATIONS = [
  { id: loc('center-court'), title: 'Center Court' },
  { id: loc('park-court'), title: 'Park Court' },
]

function useFetchStub(url: () => string | null, opts: { default?: () => unknown } = {}) {
  const u = url()
  const data = ref<unknown>(
    u?.endsWith('/admin-bookings') ? TEAM_ROWS
      : u?.endsWith('/calendar-bookings') ? CALENDAR_ROWS
        : u?.endsWith('/customer-bookings') ? MY_ROWS
          : u?.endsWith('/customer-locations') ? LOCATIONS
            : opts.default?.() ?? null,
  )
  return { data, pending: ref(false), error: ref(null), refresh: async () => {} }
}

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
const ListStub = defineComponent({
  name: 'CroutonBookingsList',
  props: ['bookings', 'selectedDate', 'scrollTarget'],
  setup: () => () => h('div', { 'data-stub': 'list' }),
})

let registry: Record<string, { component: string, configSchema?: { name: string }[] }>

beforeAll(async () => {
  ;(globalThis as any).defineAppConfig = (c: unknown) => c
  registry = (await import('../../../packages/crouton-bookings/app/app.config')).default.croutonLayoutBlocks as any
})

beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useFetch', useFetchStub)
  vi.stubGlobal('useTeam', () => ({ currentTeam: ref({ id: TEAM }) }))
  vi.stubGlobal('useCan', () => ref(true))
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  vi.stubGlobal('useNotify', () => ({ warning: () => {} }))
  vi.stubGlobal('useCrouton', () => ({ open: () => {} }))
  vi.stubGlobal('useBookingCart', () => ({ lastBookingCreatedAt: ref(0) }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({ get: (id: string) => (id === 'bookings' ? bookingsLayoutStore : undefined) }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    // Like the real one, only the block's configSchema fields pass.
    sanitizeConfig: (id: string, cfg?: Record<string, unknown>) => {
      const names = new Set((registry[id]?.configSchema ?? []).map(f => f.name))
      return Object.fromEntries(Object.entries(cfg ?? {}).filter(([k]) => names.has(k)))
    },
  }))
})
afterEach(() => vi.unstubAllGlobals())

const calendar = (config: Record<string, unknown>, source = 'bookings'): LayoutNode =>
  ({ type: 'leaf', blockId: 'bookings-calendar-only', source, config } as LayoutNode)
const list = (source = 'bookings'): LayoutNode => ({ type: 'leaf', blockId: 'bookings-list', source } as LayoutNode)

const SOURCES = { bookings: { options: { scope: 'team' } }, 'bookings#mine': { options: { scope: 'personal' } } }

async function mountTree(children: LayoutNode[]): Promise<VueWrapper> {
  const tree: LayoutTree = {
    renderer: 'panes',
    root: { type: 'split', direction: 'horizontal', children } as LayoutNode,
    sources: SOURCES,
  }
  const Page = defineComponent({
    setup: () => () => h(LayoutStoreScope, { stores: collectLayoutStores(tree) }, () =>
      h(LayoutRenderer, { node: tree.root, interactive: false })),
  })
  const w = mount(Page, {
    global: {
      components: {
        CroutonLayoutRenderer: LayoutRenderer,
        CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
        CroutonBookingsLayoutCalendarOnly: LayoutCalendarOnly,
        CroutonBookingsLayoutList: LayoutList,
        CroutonBookingsCalendar: CalendarStub,
        CroutonBookingsCalendarFoldHandle: FoldHandleStub,
        CroutonBookingsList: ListStub,
      },
    },
  })
  await nextTick()
  return w
}

const ids = (bookings: { id: string }[] | undefined) => (bookings ?? []).map(b => b.id)
const day = new Date(2026, 10, 25)

describe('composed bookings page: the calendar is fed by the store (#3652)', () => {
  // covers: T3 (a)
  it('calendar and list on `bookings`, dateTap auto: a day tap reaches the list', async () => {
    const w = await mountTree([calendar({ dateTap: 'auto' }), list()])
    const cal = w.findComponent(CalendarStub)
    expect(ids(cal.props('bookings'))).toEqual(['bk-0', 'bk-2'])
    expect(w.findComponent(ListStub).props('selectedDate')).toBeNull()

    cal.vm.$emit('select', day)
    await nextTick()
    const l = w.findComponent(ListStub)
    expect(l.props('selectedDate')).toBe(day)
    expect(l.props('scrollTarget')).toEqual(day)
    // and the calendar sees its own selection back
    expect(w.findComponent(CalendarStub).props('selectedDate')).toBe(day)
    w.unmount()
  })

  // covers: T3 (b)
  it('calendar on `bookings`, list on `bookings#mine`: a day tap leaves the list alone', async () => {
    const w = await mountTree([calendar({ dateTap: 'auto' }), list('bookings#mine')])
    expect(ids(w.findComponent(ListStub).props('bookings'))).toEqual(['mine-1'])
    w.findComponent(CalendarStub).vm.$emit('day-click', day)
    await nextTick()
    expect(w.findComponent(ListStub).props('selectedDate')).toBeNull()
    expect(w.findComponent(ListStub).props('scrollTarget')).toBeNull()
    expect(w.findComponent(CalendarStub).props('selectedDate')).toBeNull()
    w.unmount()
  })

  // covers: T3 (c)
  it('calendars on `bookings` (team) and `bookings#mine` (personal) get different bookings', async () => {
    const w = await mountTree([calendar({}), calendar({}, 'bookings#mine')])
    const [team, mine] = w.findAllComponents(CalendarStub)
    expect(ids(team!.props('bookings'))).toEqual(['bk-0', 'bk-2'])
    expect(ids(mine!.props('bookings'))).toEqual(['cal-1'])
    w.unmount()
  })

  // covers: T3 (d)
  it('two calendars on `bookings` share a filter change, but each keeps its own week/month view', async () => {
    const w = await mountTree([calendar({ view: 'month' }), calendar({ view: 'month' })])
    let [one, two] = w.findAllComponents(CalendarStub)
    const filters = { statuses: [], locations: [loc('park-court')], showCancelled: true }
    one!.vm.$emit('update:filters', filters)
    await nextTick()
    ;[one, two] = w.findAllComponents(CalendarStub)
    expect(one!.props('filters')).toEqual(filters)
    expect(two!.props('filters')).toEqual(filters)

    w.findAllComponents(FoldHandleStub)[0]!.vm.$emit('update:modelValue', 'week')
    await nextTick()
    ;[one, two] = w.findAllComponents(CalendarStub)
    expect(one!.props('view')).toBe('week')
    expect(two!.props('view')).toBe('month')
    w.unmount()
  })
})
