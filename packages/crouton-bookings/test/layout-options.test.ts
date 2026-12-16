// @vitest-environment happy-dom
/**
 * #5256 — the Options block (`bookings-filters`, `Layout/Filters.vue`): Show cancelled
 * + « Carte ». Wide box → the ListToggles buttons; narrow box → one ⚙︎ button with a
 * popover holding the same two switches. Which one shows is decided by its own
 * container query (`@3xs`), so happy-dom (no layout) checks the classes; the real
 * widths are checked by the e2e spec `e2e/bookings-calendar-block.smoke.spec.ts`.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import LayoutOptions from '../app/components/Layout/Filters.vue'

const ListTogglesStub = defineComponent({
  name: 'CroutonBookingsListToggles',
  props: ['showCancelled', 'showMap', 'canShowMap'],
  emits: ['update:showCancelled', 'update:showMap'],
  setup: props => () => h('div', { 'data-stub': 'list-toggles' }, [
    h('button', { 'data-item': 'cancelled' }),
    props.canShowMap ? h('button', { 'data-item': 'map' }) : null,
  ]),
})
const PopoverStub = defineComponent({
  name: 'UPopover',
  setup: (_, { slots }) => () => h('div', { 'data-stub': 'popover' }, [slots.default?.(), h('div', { 'data-popover-content': '' }, slots.content?.())]),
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
  setup: props => () => h('button', { 'data-icon': props.icon }),
})
const stubs = {
  CroutonBookingsListToggles: ListTogglesStub,
  UPopover: PopoverStub,
  USwitch: SwitchStub,
  UButton: ButtonStub,
}

const mappable = [{ id: 'a', title: 'A', location: JSON.stringify({ type: 'Point', coordinates: [4.7, 50.88] }) }] as any
const filters = { statuses: [], locations: [], showCancelled: false }
const setMaps = (on: boolean) => { ;(globalThis as any).useAppConfig = () => (on ? { croutonApps: { maps: {} } } : {}) }

beforeAll(() => {
  ;(globalThis as any).useT = () => ({ t: (k: string) => k })
})

describe('the Options block (#5256)', () => {
  // covers: T2
  it('wide branch (hidden @3xs:flex) holds ListToggles with both buttons; narrow branch (@3xs:hidden) holds the ⚙︎ with the same two switches', () => {
    setMaps(true)
    const w = mount(LayoutOptions, { props: { filters, locations: mappable }, global: { stubs } })
    expect(w.classes()).toContain('@container')
    const wide = w.find('[data-options="wide"]')
    const narrow = w.find('[data-options="narrow"]')
    expect(wide.classes()).toEqual(expect.arrayContaining(['hidden', '@3xs:flex']))
    expect(narrow.classes()).toEqual(expect.arrayContaining(['flex', '@3xs:hidden']))
    // wide: the ListToggles look, two buttons
    const toggles = wide.findComponent(ListTogglesStub)
    expect(toggles.props('canShowMap')).toBe(true)
    expect(wide.findAll('[data-item]')).toHaveLength(2)
    // narrow: one settings icon button + a popover with the same two items
    const icon = narrow.find('[data-icon="i-lucide-settings"]')
    expect(icon.exists()).toBe(true)
    expect(narrow.findComponent(ListTogglesStub).exists()).toBe(false)
    const switches = narrow.findAllComponents(SwitchStub)
    expect(switches.map(s => s.props('label'))).toEqual(['bookings.filters.cancelled', 'bookings.filters.map'])
  })

  // covers: T2
  it('without a mappable location (or without the maps layer) there is no Map item in either branch', () => {
    setMaps(false)
    const w = mount(LayoutOptions, { props: { filters, locations: mappable }, global: { stubs } })
    expect(w.findComponent(ListTogglesStub).props('canShowMap')).toBe(false)
    expect(w.findAllComponents(SwitchStub).map(s => s.props('label'))).toEqual(['bookings.filters.cancelled'])
    setMaps(true)
    const noCoords = mount(LayoutOptions, { props: { filters, locations: [{ id: 'b', location: null }] as any }, global: { stubs } })
    expect(noCoords.findAllComponents(SwitchStub)).toHaveLength(1)
  })

  // covers: T2
  it('Show cancelled emits update:filters with showCancelled flipped; Map emits update:showMap — from both branches', () => {
    setMaps(true)
    const w = mount(LayoutOptions, { props: { filters: { statuses: [], locations: ['a'], showCancelled: false }, locations: mappable, showMap: false }, global: { stubs } })
    const toggles = w.findComponent(ListTogglesStub)
    expect(toggles.props('showCancelled')).toBe(false)
    expect(toggles.props('showMap')).toBe(false)
    toggles.vm.$emit('update:showCancelled', true)
    toggles.vm.$emit('update:showMap', true)
    const [cancelled, map] = w.findAllComponents(SwitchStub)
    expect(cancelled!.props('modelValue')).toBe(false)
    expect(map!.props('modelValue')).toBe(false)
    cancelled!.vm.$emit('update:modelValue', true)
    map!.vm.$emit('update:modelValue', true)
    expect(w.emitted('update:filters')).toEqual([
      [{ statuses: [], locations: ['a'], showCancelled: true }],
      [{ statuses: [], locations: ['a'], showCancelled: true }],
    ])
    expect(w.emitted('update:showMap')).toEqual([[true], [true]])
  })

  // covers: T2
  it('emits attach on mount and detach on unmount', () => {
    setMaps(false)
    const calls: string[] = []
    const w = mount(LayoutOptions, {
      props: { onAttach: () => calls.push('attach'), onDetach: () => calls.push('detach') } as any,
      global: { stubs },
    })
    expect(calls).toEqual(['attach'])
    w.unmount()
    expect(calls).toEqual(['attach', 'detach'])
  })

  // covers: T2
  it('renders no PanelFilters (the tabs, ⋯ menu and prompt moved to Locations `tabs`)', () => {
    const src = readFileSync(resolve(__dirname, '../app/components/Layout/Filters.vue'), 'utf8')
    expect(src).not.toMatch(/CroutonBookingsPanelFilters|CroutonBookingsLocationTabs/)
    for (const lang of ['en', 'nl', 'fr']) {
      const json = JSON.parse(readFileSync(resolve(__dirname, `../i18n/locales/${lang}.json`), 'utf8'))
      expect(json.bookings.filters.options, lang).toBeTruthy()
    }
  })
})
