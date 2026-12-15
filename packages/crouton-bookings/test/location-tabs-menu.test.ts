// @vitest-environment happy-dom
/**
 * #4832 — the location bar's "⋯" menu, mounted through the real LocationTabs.vue.
 * Nuxt UI is stubbed (UDropdownMenu records the items it is given); the Nuxt
 * auto-imports (`useT`, `useI18n`, `useResizeObserver`, `SCROLL_ROW_X`) are
 * stubbed on globalThis, as layout-blocks-props.test.ts does.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import fr from '../i18n/locales/fr.json'
import LocationTabs from '../app/components/LocationTabs.vue'

const filters = (fr as any).bookings.filters as Record<string, string>

beforeAll(() => {
  const g = globalThis as any
  g.useT = () => ({ t: (k: string) => filters[k.replace('bookings.filters.', '')] ?? k })
  g.useI18n = () => ({ locale: ref('fr') })
  g.useResizeObserver = () => {}
  g.SCROLL_ROW_X = ''
})

const MenuStub = defineComponent({
  name: 'UDropdownMenu',
  props: ['items'],
  setup: (_, { slots }) => () => h('div', { 'data-stub': 'menu' }, slots.default?.()),
})
const stubs = { UDropdownMenu: MenuStub, UTabs: true, UButton: true, UIcon: true }

const locations = [
  { id: 'c1', title: 'Centrumplein', color: '#ff0000', translations: { fr: { title: 'Place Centrale' } } },
  { id: 'h1', title: 'Haven' },
] as any

function menu(props: Record<string, unknown>) {
  const w = mount(LocationTabs, { props: { locations, modelValue: null, showAll: true, ...props }, global: { stubs } })
  return { w, m: w.findComponent(MenuStub) }
}

describe('location bar "⋯" menu (#4832)', () => {
  it('canAdd: one item per location (dot + localized title, tab order), then Ajouter un Lieu', () => {
    const { m } = menu({ canAdd: true })
    const groups = m.props('items') as any[][]
    expect(groups.map(g => g.map((i: any) => i.label))).toEqual([['Place Centrale', 'Haven'], ['Ajouter un Lieu']])
    expect(groups[0]!.map((i: any) => i.dot)).toEqual(['#ff0000', '#3b82f6'])
  })

  it('selecting a location item emits edit with that location (its id); Add emits add', () => {
    const { w, m } = menu({ canAdd: true })
    const groups = m.props('items') as any[][]
    groups[0]![1].onSelect()
    expect((w.emitted('edit') as any[][])[0]![0].id).toBe('h1')
    groups[1]![0].onSelect()
    expect(w.emitted('add')).toHaveLength(1)
  })

  it('the menu is the same on "Tous" and with a location selected', () => {
    const all = menu({ canAdd: true }).m.props('items') as any[][]
    const one = menu({ canAdd: true, modelValue: 'c1' }).m.props('items') as any[][]
    const labels = (g: any[][]) => g.map(x => x.map((i: any) => i.label))
    expect(labels(one)).toEqual(labels(all))
  })

  it('canAdd false: no menu button', () => {
    const { m } = menu({ canAdd: false })
    expect(m.exists()).toBe(false)
  })
})
