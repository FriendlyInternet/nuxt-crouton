// @vitest-environment happy-dom
/**
 * CroutonActivitySheet (#5195): the activity list over the page — a bottom UDrawer below
 * `lg`, a right USlideover at `lg`+ — each holding the activity log and the header actions
 * (Actualiser · Filtres · Exporter). Mounts the real component at a real happy-dom viewport so
 * the real `useMediaQuery` decides the layout (same approach as activity-filters-phone.test.ts).
 * Nuxt UI parts and the log are stubbed (there is no Nuxt app in a unit test).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import fr from '../../../i18n/locales/fr.json'
import CroutonActivitySheet from '../CroutonActivitySheet.vue'
import CroutonActivityHeaderActions from '../CroutonActivityHeaderActions.vue'

function translate(key: string): string {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], fr)
  return typeof value === 'string' ? value : key
}

const UDrawer = defineComponent({
  name: 'UDrawer',
  props: { direction: { type: String, default: undefined }, title: { type: String, default: undefined } },
  setup(p, { slots }) {
    return () => h('div', { 'data-drawer': '', 'data-direction': p.direction, 'data-title': p.title }, [slots.actions?.(), slots.body?.()])
  }
})
const USlideover = defineComponent({
  name: 'USlideover',
  props: { side: { type: String, default: undefined }, title: { type: String, default: undefined } },
  setup(p, { slots }) {
    return () => h('div', { 'data-slideover': '', 'data-side': p.side, 'data-title': p.title }, [slots.actions?.(), slots.body?.()])
  }
})
const UButton = defineComponent({
  name: 'UButton',
  setup(_p, { attrs }) {
    return () => h('button', attrs)
  }
})
const UFieldGroup = defineComponent({
  name: 'UFieldGroup',
  setup(_p, { slots, attrs }) {
    return () => h('div', { ...attrs, 'data-field-group': '' }, slots.default?.())
  }
})
const UDropdownMenu = defineComponent({
  name: 'UDropdownMenu',
  setup(_p, { slots }) {
    return () => h('div', slots.default?.())
  }
})
const UBadge = defineComponent({ name: 'UBadge', setup: () => () => h('span') })
const CroutonActivityLog = defineComponent({
  name: 'CroutonActivityLog',
  setup(_p, { expose }) {
    expose({ refresh: vi.fn(), exportAs: vi.fn(), openFilters: vi.fn(), exporting: false, activeFilterCount: 0 })
    return () => h('div', { 'data-activity-log': '' })
  }
})

const components = { UDrawer, USlideover, UButton, UFieldGroup, UDropdownMenu, UBadge, CroutonActivityLog, CroutonActivityHeaderActions }

beforeEach(() => {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useI18n', () => ({ t: translate }))
  vi.stubGlobal('useMediaQuery', useMediaQuery)
})

async function mountAt(width: number) {
  ;(window as any).happyDOM.setViewport({ width, height: 800 })
  const wrapper = mount(CroutonActivitySheet, { props: { openCount: 1 }, global: { components } })
  await nextTick()
  return wrapper
}

describe('CroutonActivitySheet (#5195)', () => {
  // covers: T4
  it('at 390px renders a bottom drawer with the log and the header actions', async () => {
    const wrapper = await mountAt(390)
    const drawer = wrapper.find('[data-drawer]')
    expect(drawer.exists()).toBe(true)
    expect(drawer.attributes('data-direction')).toBe('bottom')
    expect(drawer.attributes('data-title')).toBe('Activité')
    expect(wrapper.find('[data-slideover]').exists()).toBe(false)
    expect(drawer.find('[data-activity-log]').exists()).toBe(true)
    expect(drawer.findAll('[data-field-group] button').map(b => b.attributes('aria-label'))).toEqual(['Actualiser', 'Filtres', 'Exporter'])
  })

  // covers: T4
  it('at 1280px renders a right slide-over with the log and the header actions', async () => {
    const wrapper = await mountAt(1280)
    const panel = wrapper.find('[data-slideover]')
    expect(panel.exists()).toBe(true)
    expect(panel.attributes('data-side')).toBe('right')
    expect(wrapper.find('[data-drawer]').exists()).toBe(false)
    expect(panel.find('[data-activity-log]').exists()).toBe(true)
    expect(panel.findAll('[data-field-group] button').map(b => b.attributes('aria-label'))).toEqual(['Actualiser', 'Filtres', 'Exporter'])
  })
})
