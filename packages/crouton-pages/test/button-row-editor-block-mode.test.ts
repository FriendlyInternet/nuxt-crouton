// @vitest-environment happy-dom
/**
 * #5532 — ButtonRowEditor's « Bloc » mode. Mounts the real ButtonRowEditor.vue
 * (vitest.config.ts compiles it). Nuxt UI pieces are small stand-ins: UButton draws a
 * button with its label, USelectMenu lists its items and emits a pick. The layout block
 * registry comes from a stubbed `useAppConfig`, the same read PaneBlock.vue does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref, watch } from 'vue'
import ButtonRowEditor from '../app/components/Blocks/Properties/ButtonRowEditor.vue'
import type { ButtonRowItem } from '../app/types/blocks'

const UButton = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: undefined }, icon: { type: String, default: undefined } },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { 'data-icon': p.icon, 'onClick': () => emit('click') }, p.label ?? slots.default?.())
  }
})
const USelectMenu = defineComponent({
  name: 'USelectMenu',
  props: { items: { type: Array, default: () => [] }, modelValue: { type: null, default: undefined }, placeholder: { type: String, default: undefined } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('div', { 'data-select': '', 'data-placeholder': p.placeholder },
      (p.items as { label: string, value: string }[]).map(i =>
        h('button', { 'data-option': i.value, 'onClick': () => emit('update:modelValue', i.value) }, i.label)
      ))
  }
})
const plain = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('div', {}, slots.default?.()) })

const registry = {
  'bookings-map': { id: 'bookings-map', name: 'Map', description: '', icon: 'i-lucide-map', component: 'X', openable: true },
  'bookings-chart': { id: 'bookings-chart', name: 'Bookings chart', description: '', icon: 'i-lucide-chart-bar', component: 'X', openable: true },
  'bookings-list': { id: 'bookings-list', name: 'Bookings list', description: '', icon: 'i-lucide-list', component: 'X' },
  'stats': { id: 'stats', name: 'Stats', description: '', icon: 'i-lucide-hash', component: 'X', openable: false }
}

const wrappers: VueWrapper[] = []
beforeEach(() => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('usePageLink', () => ({ pageOptions: ref([{ label: 'About', value: 'page-1' }]) }))
  vi.stubGlobal('useAppConfig', () => ({ croutonLayoutBlocks: registry }))
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.unstubAllGlobals()
})

function mountEditor(modelValue: ButtonRowItem[]) {
  const w = mount(ButtonRowEditor, {
    props: {
      modelValue,
      'onUpdate:modelValue': (v: ButtonRowItem[]) => w.setProps({ modelValue: v })
    },
    global: {
      components: {
        UButton,
        USelectMenu,
        UFieldGroup: plain('UFieldGroup'),
        UInput: plain('UInput'),
        USelect: plain('USelect'),
        USwitch: plain('USwitch'),
        UIcon: plain('UIcon'),
        CroutonIconPicker: plain('CroutonIconPicker')
      }
    }
  })
  wrappers.push(w)
  return w
}

const lastEmit = (w: VueWrapper) => {
  const e = w.emitted('update:modelValue') as ButtonRowItem[][][] | undefined
  return e?.at(-1)?.[0]?.[0]
}
const modeButton = (w: VueWrapper, key: string) => w.findAll('button').find(b => b.text() === key)!

describe('ButtonRowEditor « Bloc » mode (#5532)', () => {
  // covers: T6
  it('page button → « Bloc » + a block: blockId (and its icon), no to/pageId/file/download; back to « Lien » drops blockId; picker lists only openable blocks', async () => {
    const w = mountEditor([{ label: 'Carte', pageId: 'page-1', to: '/about', color: 'primary', variant: 'solid' }])

    await modeButton(w, 'pages.blocks.buttonRow.modeBlock').trigger('click')
    await nextTick()
    const select = w.find('[data-select]')
    expect(select.attributes('data-placeholder')).toBe('pages.blocks.buttonRow.selectBlock')
    expect(select.findAll('[data-option]').map(o => o.attributes('data-option'))).toEqual(['bookings-map', 'bookings-chart'])

    await select.find('[data-option="bookings-map"]').trigger('click')
    await nextTick()
    const picked = lastEmit(w)!
    expect(picked.blockId).toBe('bookings-map')
    expect(picked.icon).toBe('i-lucide-map')
    for (const k of ['to', 'pageId', 'file', 'download'] as const) expect(picked[k]).toBeUndefined()
    expect(picked.label).toBe('Carte')

    await modeButton(w, 'pages.blocks.buttonRow.modeLink').trigger('click')
    await nextTick()
    const back = lastEmit(w)!
    expect('blockId' in back).toBe(false)
    expect(w.find('[data-select] [data-option="bookings-map"]').exists()).toBe(false)
  })

  // covers: T6
  it('a button that already has an icon keeps it when a block is picked', async () => {
    const w = mountEditor([{ label: 'Plan', blockId: '', icon: 'i-lucide-star' }])
    await w.find('[data-option="bookings-chart"]').trigger('click')
    await nextTick()
    expect(lastEmit(w)).toMatchObject({ blockId: 'bookings-chart', icon: 'i-lucide-star' })
  })

  // covers: T6
  it('switching to « Téléchargement » clears blockId and pageId', async () => {
    const w = mountEditor([{ label: 'X', blockId: 'bookings-map', pageId: 'page-1' }])
    await modeButton(w, 'pages.blocks.buttonRow.modeDownload').trigger('click')
    await nextTick()
    const item = lastEmit(w)!
    expect(item.download).toBe(true)
    expect('blockId' in item).toBe(false)
    expect('pageId' in item).toBe(false)
  })
})
