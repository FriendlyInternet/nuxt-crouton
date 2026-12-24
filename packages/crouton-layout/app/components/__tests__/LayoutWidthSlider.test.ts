/**
 * #5642 — `CroutonLayoutWidthSlider` mounted on its own: the same shortcuts, dots and green
 * range as the full-screen editor showed, the same `update:width` events, and sticking to a
 * point only while a pointer drags the slider below 960.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import LayoutWidthSlider from '../LayoutWidthSlider.vue'
import en from '../../../i18n/locales/en.json'

type Messages = Record<string, unknown>
const lookup = (messages: Messages, key: string): string | undefined => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Messages)[k] : undefined), messages)
  return typeof v === 'string' ? v : undefined
}
beforeEach(() => {
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(en, key)?.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? '')) ?? `[${key}]`,
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const UButton = defineComponent({
  props: { label: { type: String, default: '' }, block: { type: Boolean, default: false } },
  emits: ['click'],
  setup(p, { emit, slots }) {
    return () => h('button', { class: 'u-button', onClick: () => emit('click') }, [p.label, slots.default?.()])
  },
})
/** `USlider`: the test emits `update:modelValue` itself (a drag step, an arrow key). */
const USlider = defineComponent({
  name: 'USlider',
  props: { modelValue: { type: Number, default: 0 }, min: Number, max: Number, step: Number, ui: { type: Object, default: undefined } },
  emits: ['update:modelValue'],
  setup: () => () => h('div', { class: 'u-slider' }),
})

type Props = { width: number, points: number[], pointHere: number | null, range: { from: number, to: number } }
const mountAt = (props: Partial<Props> = {}) => mount(LayoutWidthSlider, {
  props: { width: 850, points: [560, 850], pointHere: 850, range: { from: 561, to: 850 }, ...props },
  global: { components: { UButton, USlider } },
})
type W = ReturnType<typeof mountAt>
const widths = (w: W) => (w.emitted('update:width') ?? []).map(e => e[0])
const slideTo = async (w: W, v: number) => {
  w.findComponent(USlider).vm.$emit('update:modelValue', v)
  await nextTick()
}

describe('LayoutWidthSlider (#5642)', () => {
  it('(T4) shows the four shortcuts; a click emits its width', async () => {
    const w = mountAt()
    const shortcuts = w.findAll('[data-testid="bp-shortcut"]')
    expect(shortcuts.map(s => s.findAll('span').map(x => x.text()).join(' '))).toEqual(['Narrow 479', 'Medium 719', 'Wide 959', 'Extra wide 960'])
    await shortcuts[1]!.trigger('click')
    expect(widths(w)).toEqual([719])
  })

  it('(T4) one dot per point, aria-current on the point here; a dot click emits its point', async () => {
    const w = mountAt()
    const dots = w.findAll('[data-testid="bp-point"]')
    expect(dots.map(d => Number(d.attributes('data-point')))).toEqual([560, 850])
    expect(dots[1]!.attributes('aria-current')).toBe('true')
    expect(dots[0]!.attributes('aria-current')).toBeUndefined()
    await dots[0]!.trigger('click')
    expect(widths(w)).toEqual([560])
  })

  it('(T4) the green part takes left and width from `range`', () => {
    const w = mountAt({ range: { from: 320, to: 960 } })
    const style = (w.find('[data-testid="bp-range"]').element as HTMLElement).style
    expect(style.left).toBe('0%')
    expect(style.width).toBe('50%')
  })

  it('(T4) a pointer drag sticks to a point within 8 px; after pointerup it does not; at 960+ nothing sticks', async () => {
    const w = mountAt()
    await w.find('.u-slider').trigger('pointerdown')
    await slideTo(w, 855)
    expect(widths(w)).toEqual([850])
    window.dispatchEvent(new Event('pointerup'))
    await slideTo(w, 855)
    expect(widths(w)).toEqual([850, 855])
    const wide = mountAt({ points: [959], pointHere: null, width: 1200 })
    await wide.find('.u-slider').trigger('pointerdown')
    await slideTo(wide, 962)
    expect(widths(wide)).toEqual([962])
    window.dispatchEvent(new Event('pointerup'))
  })

  it('(T4) a slider value is clamped to 320–1600', async () => {
    const w = mountAt()
    await slideTo(w, 100)
    await slideTo(w, 2000)
    expect(widths(w)).toEqual([320, 1600])
  })
})
