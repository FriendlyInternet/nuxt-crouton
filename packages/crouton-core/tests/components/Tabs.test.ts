import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h } from 'vue'
import { SCROLL_ROW_X } from '../../app/utils/scroll-row'

// Rule (#5058): every CroutonTabs strip takes its look from ONE app-config value,
// `croutonTabs.variant` ('link' default | 'pill'). No screen passes its own.
const appConfig: Record<string, any> = {}

Object.assign(globalThis, {
  computed,
  SCROLL_ROW_X,
  useAppConfig: () => appConfig
})

const UTabs = defineComponent({
  name: 'UTabs',
  props: ['items', 'modelValue', 'variant', 'ui', 'content', 'size'],
  emits: ['update:modelValue'],
  setup(props, { emit, slots }) {
    return () => h('div', { 'data-tabs': '' }, (props.items || []).map((item: any, index: number) =>
      h('button', { 'data-value': item.value, 'onClick': () => emit('update:modelValue', item.value) }, slots.default?.({ item, index }) ?? item.label)
    ))
  }
})

const CroutonSubBar = defineComponent({
  name: 'CroutonSubBar',
  props: { sticky: Boolean, autoHide: Boolean, flush: Boolean, contentInset: { type: Boolean, default: true } },
  setup(props, { slots }) {
    return () => h('div', {
      'data-subbar': '',
      'data-flush': String(props.flush),
      'data-sticky': String(props.sticky),
      'data-auto-hide': String(props.autoHide),
      'data-content-inset': String(props.contentInset),
      'class': 'border-b'
    }, slots.default?.())
  }
})

const global = { components: { UTabs, CroutonSubBar } }

const fourWithIcons = [
  { label: 'A', value: 'a', icon: 'i-lucide-a' },
  { label: 'B', value: 'b', icon: 'i-lucide-b' },
  { label: 'C', value: 'c', icon: 'i-lucide-c' },
  { label: 'D', value: 'd', icon: 'i-lucide-d' }
]

async function mountTabs(props: Record<string, unknown> = {}) {
  const Tabs = (await import('../../app/components/Tabs.vue')).default
  return mount(Tabs, { props: { items: fourWithIcons, modelValue: 'a', ...props }, global })
}

beforeEach(() => {
  for (const k of Object.keys(appConfig)) delete appConfig[k]
})

describe('CroutonTabs', () => {
  it('no app-config value → UTabs gets variant link', async () => {
    const w = await mountTabs()
    expect(w.findComponent(UTabs).props('variant')).toBe('link')
  })

  it('croutonTabs.variant pill → UTabs gets variant pill', async () => {
    appConfig.croutonTabs = { variant: 'pill' }
    const w = await mountTabs()
    expect(w.findComponent(UTabs).props('variant')).toBe('pill')
  })

  it('T9: 4 items that all have icons → labels visible at every width, list still scrolls sideways', async () => {
    const w = await mountTabs()
    const ui = w.findComponent(UTabs).props('ui')
    expect(ui.label).toBeUndefined()
    expect(ui.list).toContain(SCROLL_ROW_X)
  })

  it('flush is passed to its CroutonSubBar (default false)', async () => {
    expect((await mountTabs()).find('[data-subbar]').attributes('data-flush')).toBe('false')
    expect((await mountTabs({ flush: true })).find('[data-subbar]').attributes('data-flush')).toBe('true')
  })

  it('#5065: flushed tabs → the list pads and scroll-pads by --crouton-panel-pad; SubBar gets content-inset false', async () => {
    const w = await mountTabs({ flush: true })
    const list = w.findComponent(UTabs).props('ui').list
    expect(list).toContain('px-[var(--crouton-panel-pad,0px)]')
    expect(list).toContain('scroll-px-[var(--crouton-panel-pad,0px)]')
    expect(w.find('[data-subbar]').attributes('data-content-inset')).toBe('false')
  })

  it('#5065: not flushed → no list inset', async () => {
    const list = (await mountTabs()).findComponent(UTabs).props('ui').list
    expect(list).not.toContain('px-[var(--crouton-panel-pad')
  })

  it('#5065: the tab list hides its scrollbar (pill and link)', async () => {
    expect((await mountTabs()).findComponent(UTabs).props('ui').list).toContain('[scrollbar-width:none] [&::-webkit-scrollbar]:hidden')
    appConfig.croutonTabs = { variant: 'pill' }
    expect((await mountTabs()).findComponent(UTabs).props('ui').list).toContain('[scrollbar-width:none] [&::-webkit-scrollbar]:hidden')
  })

  it('3 items, or 4 with one missing an icon → labels visible', async () => {
    const three = await mountTabs({ items: fourWithIcons.slice(0, 3) })
    expect(three.findComponent(UTabs).props('ui').label).toBeUndefined()
    const missing = fourWithIcons.map((item, i) => (i === 2 ? { label: item.label, value: item.value } : item))
    const four = await mountTabs({ items: missing })
    expect(four.findComponent(UTabs).props('ui').label).toBeUndefined()
  })

  it('bar default → inside CroutonSubBar sticky + auto-hide; bar=false → no SubBar', async () => {
    const w = await mountTabs()
    const bar = w.find('[data-subbar]')
    expect(bar.exists()).toBe(true)
    expect(bar.attributes('data-sticky')).toBe('true')
    expect(bar.attributes('data-auto-hide')).toBe('true')
    expect(bar.find('[data-tabs]').exists()).toBe(true)

    const bare = await mountTabs({ bar: false })
    expect(bare.find('[data-subbar]').exists()).toBe(false)
    expect(bare.findComponent(UTabs).exists()).toBe(true)
  })

  it('the tab list carries SCROLL_ROW_X (pill and link)', async () => {
    const link = await mountTabs()
    expect(link.findComponent(UTabs).props('ui').list).toContain(SCROLL_ROW_X)
    appConfig.croutonTabs = { variant: 'pill' }
    const pill = await mountTabs()
    expect(pill.findComponent(UTabs).props('ui').list).toContain(SCROLL_ROW_X)
    expect(pill.findComponent(UTabs).props('ui').list).not.toContain('border-b-0')
    expect(pill.findComponent(UTabs).props('ui').indicator).toBeUndefined()
  })

  it('link: list border-b-0, indicator bottom-0, exactly one bottom line (the SubBar)', async () => {
    const w = await mountTabs()
    const ui = w.findComponent(UTabs).props('ui')
    expect(ui.list).toContain('border-b-0')
    expect(ui.indicator).toBe('bottom-0')
    expect(w.findAll('.border-b')).toHaveLength(1)
    expect(w.find('.border-b').attributes('data-subbar')).toBe('')
  })

  it('v-model: clicking tab 2 emits update:modelValue with its value', async () => {
    const w = await mountTabs()
    await w.findAll('button')[1]!.trigger('click')
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['b'])
  })

  // #5139: the label slot is forwarded so a screen can put a marker on each label.
  async function mountWithLabelSlot(props: Record<string, unknown> = {}) {
    const Tabs = (await import('../../app/components/Tabs.vue')).default
    return mount(Tabs, {
      props: { items: fourWithIcons, modelValue: 'a', ...props },
      slots: { default: ({ item }: any) => h('span', { 'data-x': item.value }, item.label) },
      global
    })
  }

  it('#5139: label slot is forwarded on the sub-bar strip — one marker per item', async () => {
    const w = await mountWithLabelSlot()
    const markers = w.findAll('[data-x]')
    expect(markers).toHaveLength(4)
    expect(markers.map(m => m.attributes('data-x'))).toEqual(['a', 'b', 'c', 'd'])
    expect(markers.map(m => m.text())).toEqual(['A', 'B', 'C', 'D'])
  })

  it('#5139: label slot is forwarded on the bare strip (bar=false)', async () => {
    const w = await mountWithLabelSlot({ bar: false })
    expect(w.find('[data-subbar]').exists()).toBe(false)
    const markers = w.findAll('[data-x]')
    expect(markers).toHaveLength(4)
    expect(markers.map(m => m.attributes('data-x'))).toEqual(['a', 'b', 'c', 'd'])
    expect(markers.map(m => m.text())).toEqual(['A', 'B', 'C', 'D'])
  })

  it('#5139: no slot → each item shows its plain label', async () => {
    const w = await mountTabs()
    expect(w.findAll('[data-x]')).toHaveLength(0)
    expect(w.findAll('button').map(b => b.text())).toEqual(['A', 'B', 'C', 'D'])
  })

  it('rule: two strips (one bar=false) under pill → both get pill', async () => {
    appConfig.croutonTabs = { variant: 'pill' }
    const Tabs = (await import('../../app/components/Tabs.vue')).default
    const Host = defineComponent({
      setup: () => () => h('div', [
        h(Tabs, { items: fourWithIcons, modelValue: 'a' }),
        h(Tabs, { items: fourWithIcons, modelValue: 'a', bar: false })
      ])
    })
    const w = mount(Host, { global })
    const tabs = w.findAllComponents(UTabs)
    expect(tabs).toHaveLength(2)
    expect(tabs.map(t => t.props('variant'))).toEqual(['pill', 'pill'])
  })
})
