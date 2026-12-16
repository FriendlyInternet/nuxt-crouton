// @vitest-environment happy-dom
/**
 * #5256 loading state (owner, 16 Dec: "I'd like a loading state … for all things loading").
 * While the bookings store still loads, every part of the « Calendar » block shows a
 * skeleton, never its empty state:
 *   - Locations (`tabs` and `list` look): 3 skeletons, not « Aucun lieu » / the add prompt;
 *     the empty prompt only once loading finished with zero locations.
 *   - Calendar (only): skeleton dots in the day cells (week and month), not empty days.
 *   - Map: a skeleton box, not the no-coordinates hint.
 * The flag comes from the store's feeds (`bookings-layout-store.test.ts` checks that).
 *
 * The real Calendar.vue is compiled and mounted the same way as
 * calendar-filtered-height.test.ts (Month/Week stubbed to draw one day through the real
 * #day slot); the layout blocks mount directly with their children stubbed.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import * as vue from 'vue'
import { defineComponent, h, ref, type Component } from 'vue'
import { mount } from '@vue/test-utils'
import ts from 'typescript'
import { parseLocationSlots, parseSlotIds } from '../app/composables/useBookingSlots'
import LayoutLocations from '../app/components/Layout/Locations.vue'
import LayoutMap from '../app/components/Layout/Map.vue'
import LayoutCalendarOnly from '../app/components/Layout/CalendarOnly.vue'

const SkeletonStub = defineComponent({
  name: 'USkeleton',
  inheritAttrs: false,
  setup: (_, { attrs }) => () => h('div', { 'data-skeleton': '', 'class': attrs.class }),
})
const PromptStub = defineComponent({
  name: 'CroutonBookingsPanelFilters',
  props: ['locations', 'selectedLocations', 'canManageLocations'],
  setup: () => () => h('div', { 'data-stub': 'prompt' }),
})
const TabsStub = defineComponent({
  name: 'CroutonBookingsLocationTabs',
  props: ['locations', 'modelValue', 'showAll', 'overflow', 'canAdd'],
  setup: () => () => h('div', { 'data-stub': 'tabs' }),
})
const PanelMapStub = defineComponent({
  name: 'CroutonBookingsPanelMap',
  props: ['locations', 'selectedLocations', 'fitAll', 'cooperativeGestures'],
  setup: () => () => h('div', { 'data-stub': 'panel-map' }),
})
const CalendarPropsStub = defineComponent({
  name: 'CroutonBookingsCalendar',
  props: ['loading', 'view', 'flatMonth'],
  setup: () => () => h('div', { 'data-stub': 'calendar' }),
})
const stubs = {
  USkeleton: SkeletonStub,
  CroutonBookingsPanelFilters: PromptStub,
  CroutonBookingsLocationTabs: TabsStub,
  CroutonBookingsPanelMap: PanelMapStub,
  CroutonBookingsCalendar: CalendarPropsStub,
  CroutonBookingsCalendarFoldHandle: true,
  UModal: true,
  UIcon: true,
}

const locs = [{ id: 'a', title: 'A', location: JSON.stringify({ type: 'Point', coordinates: [4.7, 50.88] }) }] as any

beforeAll(() => {
  ;(globalThis as any).useT = () => ({ t: (k: string) => k })
})

describe('Locations block while the store loads (#5256)', () => {
  it('tabs look, loading with no locations yet: 3 pill skeletons, no add prompt, no tabs', () => {
    const w = mount(LayoutLocations, { props: { locations: [], look: 'tabs', canManageLocations: true, loading: true }, global: { stubs } })
    expect(w.findAll('[data-skeleton]')).toHaveLength(3)
    expect(w.findAll('[data-skeleton]').every(s => s.classes().includes('rounded-full'))).toBe(true)
    expect(w.findComponent(PromptStub).exists()).toBe(false)
    expect(w.findComponent(TabsStub).exists()).toBe(false)
  })

  it('tabs look, loading finished with zero locations: the add prompt, no skeletons', async () => {
    const w = mount(LayoutLocations, { props: { locations: [], look: 'tabs', canManageLocations: true, loading: true }, global: { stubs } })
    await w.setProps({ loading: false })
    expect(w.findComponent(PromptStub).exists()).toBe(true)
    expect(w.find('[data-skeleton]').exists()).toBe(false)
  })

  it('tabs look with locations: the tabs, even while a reload is running', () => {
    const w = mount(LayoutLocations, { props: { locations: locs, look: 'tabs', loading: true }, global: { stubs } })
    expect(w.findComponent(TabsStub).exists()).toBe(true)
    expect(w.find('[data-skeleton]').exists()).toBe(false)
  })

  it('list look, loading: 3 skeleton rows, never "no locations"; after loading with zero: "no locations"', async () => {
    const w = mount(LayoutLocations, { props: { locations: [], loading: true }, global: { stubs } })
    expect(w.findAll('[data-skeleton]')).toHaveLength(3)
    expect(w.text()).not.toContain('bookings.panel.noLocations')
    await w.setProps({ loading: false })
    expect(w.find('[data-skeleton]').exists()).toBe(false)
    expect(w.text()).toContain('bookings.panel.noLocations')
  })
})

describe('Map block while the store loads (#5256)', () => {
  const setMaps = (on: boolean) => { ;(globalThis as any).useAppConfig = () => (on ? { croutonApps: { maps: {} } } : {}) }

  it('loading with no locations yet: a skeleton box, not the no-coordinates hint; after: the hint', async () => {
    setMaps(true)
    const w = mount(LayoutMap, { props: { locations: [], loading: true }, global: { stubs } })
    expect(w.findAll('[data-skeleton]')).toHaveLength(1)
    expect(w.text()).not.toContain('bookings.map.noCoordinates')
    await w.setProps({ loading: false })
    expect(w.find('[data-skeleton]').exists()).toBe(false)
    expect(w.text()).toBe('bookings.map.noCoordinates')
  })

  it('« Carte » off still hides it while loading', () => {
    setMaps(true)
    const w = mount(LayoutMap, { props: { locations: [], loading: true, followShowMap: true, showMap: false }, global: { stubs } })
    expect(w.find('[data-skeleton]').exists()).toBe(false)
  })
})

describe('Calendar (only) passes loading to the calendar (#5256)', () => {
  it('hands its loading prop to CroutonBookingsCalendar', async () => {
    const w = mount(LayoutCalendarOnly, { props: { loading: true }, global: { stubs } })
    expect(w.findComponent(CalendarPropsStub).props('loading')).toBe(true)
    await w.setProps({ loading: false })
    expect(w.findComponent(CalendarPropsStub).props('loading')).toBe(false)
  })
})

// --- the real Calendar.vue: skeleton dots in the day cells while loading ---

const appDir = resolve(__dirname, '../app')
const file = join(appDir, 'components/Calendar.vue')
let Calendar: Component
const DAY = new Date(2026, 10, 18)

const ViewStub = (name: string) => defineComponent({
  name,
  inheritAttrs: false,
  setup(_, { slots }) {
    return () => h('div', { 'data-view': name }, [
      slots.day?.({ day: { day: DAY.getDate() }, jsDate: DAY, neighbour: false }),
    ])
  },
})
const Indicator = defineComponent({ setup: () => () => h('i', { 'data-indicator': '' }) })

beforeAll(async () => {
  const source = readFileSync(file, 'utf8')
  const { descriptor } = parse(source, { filename: file })
  const script = compileScript(descriptor, { id: 'calendar-loading', inlineTemplate: true })
  let js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  js = js.replace(/from '\.\.\/([^']+)'/g, (_, p) => `from '${join(appDir, p)}'`)
  // gitignored .cache dir outside node_modules, so vite transforms the real .ts utils
  const dir = resolve(__dirname, '.cache/calendar-block-loading')
  mkdirSync(dir, { recursive: true })
  const out = join(dir, 'Calendar.mjs')
  writeFileSync(out, js)
  const g = globalThis as any
  for (const k of ['ref', 'computed', 'watch', 'shallowReactive', 'onBeforeUnmount', 'onMounted', 'nextTick']) g[k] = (vue as any)[k]
  g.useT = () => ({ t: (k: string) => k })
  g.useI18n = () => ({ locale: ref('en') })
  g.useBookingSlots = () => ({ parseSlotIds, parseLocationSlots })
  g.useEventListener = () => {}
  Calendar = (await import(/* @vite-ignore */ out)).default
})

function mountCalendar(view: 'month' | 'week', loading: boolean) {
  return mount(Calendar, {
    props: { bookings: [], locations: [], settings: null, view, date: DAY, loading },
    global: {
      components: {
        CroutonCalendarMonth: ViewStub('month'),
        CroutonCalendarWeek: ViewStub('week'),
        CroutonBookingsSlotIndicator: Indicator,
        USkeleton: SkeletonStub,
      },
      stubs: { UPopover: true, UIcon: true, UButton: true },
    },
  })
}

describe('Calendar day cells while bookings load (#5256)', () => {
  for (const view of ['week', 'month'] as const) {
    it(`${view} view: a skeleton dot in the day cell while loading, none once loaded`, () => {
      const loading = mountCalendar(view, true)
      expect(loading.find(`[data-view="${view}"] [data-skeleton]`).exists()).toBe(true)
      loading.unmount()
      const loaded = mountCalendar(view, false)
      expect(loaded.find('[data-skeleton]').exists()).toBe(false)
      loaded.unmount()
    })
  }
})
