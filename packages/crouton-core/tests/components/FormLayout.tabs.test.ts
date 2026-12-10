import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, useSlots } from 'vue'
import { SCROLL_ROW_X } from '../../app/utils/scroll-row'

// #5058: FormLayout's tabs are the shared CroutonTabs strip, error badges unchanged.
Object.assign(globalThis, {
  computed,
  useSlots,
  SCROLL_ROW_X,
  useAppConfig: () => ({}),
  useT: () => ({ t: (k: string) => k })
})

const UTabs = defineComponent({
  name: 'UTabs',
  props: ['items', 'modelValue', 'variant', 'ui', 'content', 'size'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('div', { 'data-tabs': '' }, (props.items || []).map((item: any) =>
      h('button', { 'data-value': item.value, 'onClick': () => emit('update:modelValue', item.value) }, item.label)
    ))
  }
})

const CroutonSubBar = defineComponent({
  name: 'CroutonSubBar',
  props: { sticky: Boolean, autoHide: Boolean, flush: Boolean },
  setup: (_p, { slots }) => () => h('div', { 'data-subbar': '', 'class': 'border-b' }, slots.default?.())
})

const items = [
  { label: 'General', value: 'general', icon: 'i-lucide-a' },
  { label: 'Hours', value: 'hours', icon: 'i-lucide-b' },
  { label: 'Slots', value: 'slots', icon: 'i-lucide-c' },
  { label: 'Extra', value: 'extra', icon: 'i-lucide-d' }
]

async function mountLayout(slots: Record<string, string> = {}) {
  const FormLayout = (await import('../../app/components/FormLayout.vue')).default
  const Tabs = (await import('../../app/components/Tabs.vue')).default
  return mount(FormLayout, {
    props: { tabs: true, navigationItems: items, tabErrors: { general: 2 }, modelValue: 'general' },
    slots,
    global: {
      components: { UTabs, CroutonSubBar, CroutonTabs: Tabs },
      stubs: { UAccordion: true }
    }
  })
}

describe('FormLayout tabs', () => {
  it('renders CroutonTabs (its only UTabs is inside CroutonTabs)', async () => {
    const w = await mountLayout()
    const croutonTabs = w.findComponent({ name: 'Tabs' })
    expect(croutonTabs.exists()).toBe(true)
    const all = w.findAllComponents(UTabs)
    expect(all).toHaveLength(1)
    expect(croutonTabs.findAllComponents(UTabs)).toHaveLength(1)
  })

  it('the tab with errors carries the red ● badge, others none', async () => {
    const w = await mountLayout()
    const passed = w.findComponent(UTabs).props('items') as any[]
    expect(passed.find(i => i.value === 'general').badge).toMatchObject({ color: 'error', label: '●' })
    expect(passed.find(i => i.value === 'hours').badge).toBeUndefined()
  })

  it('T6: no sidebar → the tab bar is flush; with a sidebar → not flush', async () => {
    const plain = await mountLayout()
    expect(plain.findComponent(CroutonSubBar).props('flush')).toBe(true)
    const withSidebar = await mountLayout({ sidebar: '<p>meta</p>' })
    expect(withSidebar.findComponent(CroutonSubBar).props('flush')).toBe(false)
  })

  it('changing tabs emits update:modelValue', async () => {
    const w = await mountLayout()
    await w.findAll('button')[1]!.trigger('click')
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['hours'])
  })
})
