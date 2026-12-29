// @vitest-environment happy-dom
/**
 * #5907 — the booking blocks draw no outer padding: the layout's `--ui-layout-gap`
 * (#5851) gives the space around and between blocks. The big « Calendar » spaces
 * its own parts with that variable (12 px fallback), and every block root draws
 * focus outlines inside so no pane edge cuts them.
 *
 * The real blocks are mounted (children stubbed, `useT` / `useAppConfig` /
 * `useState` on globalThis as Nuxt auto-imports), and the two focus classes are
 * compiled with the repo's real Tailwind.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import LayoutList from '../app/components/Layout/List.vue'
import LayoutFilters from '../app/components/Layout/Filters.vue'
import LayoutLocations from '../app/components/Layout/Locations.vue'
import LayoutCalendarOnly from '../app/components/Layout/CalendarOnly.vue'
import LayoutCreate from '../app/components/Layout/Create.vue'
import LayoutMap from '../app/components/Layout/Map.vue'
import LayoutChart from '../app/components/Layout/Chart.vue'
import LayoutCalendar from '../app/components/LayoutCalendar.vue'
import { BOOKINGS_LAYOUT_GAP } from '../app/utils/layout-gap'

const GAP = 'var(--ui-layout-gap, calc(var(--spacing, 0.25rem) * 3))'
const FOCUS_INSIDE = '[&_:focus-visible]:-outline-offset-3'
/** A padding utility, with or without a variant (`p-2`, `@md:p-3`, `px-2`, `pt-2` …). */
const PADDING = /^(@?[\w-]+:)?p[xytblrse]?-/

beforeAll(() => {
  const g = globalThis as any
  g.useT = () => ({ t: (k: string) => k })
  g.useAppConfig = () => ({})
  g.useState = (_k: string, init: () => unknown) => ref(init())
})
afterEach(() => {
  document.body.innerHTML = ''
})

const stub = (name: string, props: string[] = []) => defineComponent({
  name,
  props,
  setup: (_p, { slots }) => () => h('div', { 'data-stub': name }, slots.default?.()),
})
const stubs = {
  CroutonBookingsList: stub('CroutonBookingsList', ['bookings', 'scrollRoot']),
  CroutonBookingsListToggles: stub('CroutonBookingsListToggles'),
  CroutonBookingsLocationTabs: stub('CroutonBookingsLocationTabs'),
  CroutonBookingsCalendar: stub('CroutonBookingsCalendar'),
  CroutonBookingsCalendarFoldHandle: stub('CroutonBookingsCalendarFoldHandle'),
  CroutonBookingsBookingCreateCard: stub('CroutonBookingsBookingCreateCard'),
  CroutonBookingsPanelMap: stub('CroutonBookingsPanelMap'),
  CroutonBookingsSlotDayRows: stub('CroutonBookingsSlotDayRows'),
  CroutonCalendar: stub('CroutonCalendar'),
  CroutonChartsWidget: stub('CroutonChartsWidget'),
  UPopover: stub('UPopover'),
  USwitch: stub('USwitch'),
  UButton: stub('UButton'),
  UModal: stub('UModal'),
  USkeleton: stub('USkeleton'),
  UIcon: true,
}

const rootTokens = (w: ReturnType<typeof mount>) => (w.element as HTMLElement).className.split(/\s+/).filter(Boolean)

/** Each small block, mounted the way a layout box mounts it. */
const BLOCKS: [string, () => ReturnType<typeof mount>][] = [
  ['CalendarOnly (week)', () => mount(LayoutCalendarOnly, { props: { view: 'week' }, global: { stubs } })],
  ['Chart', () => mount(LayoutChart, { global: { stubs } })],
  ['Create', () => mount(LayoutCreate, { global: { stubs } })],
  ['List (own scroll)', () => mount(LayoutList, { global: { stubs } })],
  ['List (scrollRoot)', () => mount(LayoutList, { props: { scrollRoot: 'page' }, global: { stubs } })],
  ['Locations (list look)', () => mount(LayoutLocations, { props: { locations: [] }, global: { stubs } })],
  ['Locations (tabs look)', () => mount(LayoutLocations, { props: { locations: [], look: 'tabs' }, global: { stubs } })],
  ['Map', () => mount(LayoutMap, { props: { locations: [] }, global: { stubs } })],
  ['Filters', () => mount(LayoutFilters, { props: { filters: { statuses: [], locations: [], showCancelled: false }, locations: [] }, global: { stubs } })],
]

describe('booking blocks draw no outer padding (#5907)', () => {
  // covers: T1
  it.each(BLOCKS)('%s: the outermost element has no padding class', (_name, make) => {
    const w = make()
    const tokens = rootTokens(w)
    expect(tokens.length).toBeGreaterThan(0)
    expect(tokens.filter(t => PADDING.test(t))).toEqual([])
  })

  // covers: T4
  it.each(BLOCKS)('%s: the outermost element draws focus outlines inside', (_name, make) => {
    expect(rootTokens(make())).toContain(FOCUS_INSIDE)
  })
})

/** The « Calendar » block's parts, with Calendar (only) exposing its view like the real one. */
const shownView = ref<'week' | 'month'>('week')
const calStubs = {
  CroutonBookingsLayoutLocations: stub('CroutonBookingsLayoutLocations', ['look']),
  CroutonBookingsLayoutFilters: stub('CroutonBookingsLayoutFilters'),
  CroutonBookingsLayoutCalendarOnly: defineComponent({
    name: 'CroutonBookingsLayoutCalendarOnly',
    setup: (_p, { expose }) => {
      expose({ view: shownView })
      return () => h('div', { 'data-stub': 'calendar-only' })
    },
  }),
  CroutonBookingsLayoutMap: stub('CroutonBookingsLayoutMap'),
  CroutonBookingsLayoutList: stub('CroutonBookingsLayoutList', ['scrollRoot']),
}
const BOUND_BOX = { class: 'h-full w-full overflow-auto', style: 'overflow: auto; overflow-y: auto' }

describe('the « Calendar » block spaces its parts with the layout gap (#5907)', () => {
  afterEach(() => { shownView.value = 'week' })

  it('the shared value is the layout gap with its 12 px fallback', () => {
    expect(BOOKINGS_LAYOUT_GAP).toBe(GAP)
  })

  // covers: T2
  it.each([
    ['bound', { attrs: BOUND_BOX }],
    ['not bound', { attrs: { class: 'w-full' } }],
  ])('%s: top row, sticky wrapper and Map + List area carry the gap; the root has none', async (_name, opts) => {
    const w = mount(LayoutCalendar, { ...opts, attachTo: document.body, global: { stubs: calStubs } })
    await nextTick()
    const root = w.get('[data-part-root]').element as HTMLElement
    const top = w.get('[data-part="top"]').element as HTMLElement
    const sticky = w.get('[data-part="sticky"]').element as HTMLElement
    const scroll = w.get('[data-part="scroll"]').element as HTMLElement

    // the root: no padding, no gap
    expect(root.className.split(/\s+/).filter(t => PADDING.test(t) || /^gap-/.test(t))).toEqual([])
    expect(root.style.padding).toBe('')
    expect(root.style.gap).toBe('')
    expect(root.className.split(/\s+/)).toContain(FOCUS_INSIDE)

    // top row: no px-2 / pt-2; the gap is its padding-bottom
    expect(top.className.split(/\s+/).filter(t => PADDING.test(t))).toEqual([])
    expect(top.style.paddingBottom).toBe(GAP)

    // week: the sticky wrapper has the gap as padding-bottom
    expect(sticky.className).toContain('sticky')
    expect(sticky.style.paddingBottom).toBe(GAP)

    // Map + List: a flex column spaced by the gap
    expect(scroll.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-col']))
    expect(scroll.style.gap).toBe(GAP)

    // month: the wrapper is `contents` with no style
    shownView.value = 'month'
    await nextTick()
    expect(sticky.className).toBe('contents')
    expect(sticky.getAttribute('style')).toBeNull()
    expect(top.style.paddingBottom).toBe(GAP)
    expect(scroll.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-col']))
    expect(scroll.style.gap).toBe(GAP)
  })

  // covers: T2
  it('imports nothing from crouton-layout', () => {
    const src = readFileSync(resolve(__dirname, '../app/components/LayoutCalendar.vue'), 'utf8')
    const imports = src.match(/^import .*$/gm) ?? []
    expect(imports.length).toBeGreaterThan(0)
    expect(imports.filter(l => /crouton-layout|layout-gap\.css/.test(l))).toEqual([])
    expect(src).not.toMatch(/\bLAYOUT_(PADDED|GAP_PX)_KEY\b/)
  })
})

const calendarSrc = readFileSync(resolve(__dirname, '../app/components/Calendar.vue'), 'utf8')
const FLAT_MONTH = calendarSrc.match(/const FLAT_MONTH = '([^']+)'/)![1]!.split(/\s+/)

describe('the flat month has no outer padding (#5907)', () => {
  // covers: T3
  it('no mx-/px-/pt- token; the grid\'s margin-bottom is the layout gap', () => {
    expect(FLAT_MONTH.filter(t => /(^|:)(mx|px|pt)-/.test(t))).toEqual([])
    const lastChild = FLAT_MONTH.filter(t => t.startsWith('[&>:last-child]:'))
    expect(lastChild).toEqual(['[&>:last-child]:mb-[var(--ui-layout-gap,calc(var(--spacing,0.25rem)*3))]'])
    // the sticky title tokens stay
    expect(FLAT_MONTH).toEqual(expect.arrayContaining(['contents', '[&>:first-child]:sticky', '[&>:first-child]:bg-default']))
  })
})

describe('focus outlines are drawn inside, with the repo\'s Tailwind (#5907)', () => {
  // covers: T4
  it('BookingCard\'s date button insets its ring; both classes compile to real CSS', async () => {
    const card = readFileSync(resolve(__dirname, '../app/components/BookingCard.vue'), 'utf8')
    expect(card).toMatch(/focus-visible:ring-2 focus-visible:ring-inset/)

    const { compile } = await import('tailwindcss')
    const theme = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8')
    const compiler = await compile(`${theme}\n@tailwind utilities;`)
    const css = compiler.build([FOCUS_INSIDE, 'focus-visible:ring-inset', '[&>:last-child]:mb-[var(--ui-layout-gap,calc(var(--spacing,0.25rem)*3))]'])
    expect(css).toMatch(/:focus-visible\s*\{\s*outline-offset:\s*calc\(3px \* -1\)/)
    expect(css).toMatch(/--tw-ring-inset:\s*inset/)
    expect(css).toMatch(/margin-bottom:\s*var\(--ui-layout-gap,\s*calc\(var\(--spacing,\s*0\.25rem\)\s*\*\s*3\)\)/)
  })
})
