/**
 * #5642 — `CroutonLayoutPointControls` mounted on its own: the panel line, and at a point
 * the number field (`move`) and « Remove this breakpoint » (`remove`). A value that leaves
 * the host's `point` unchanged remounts the field, so it shows the point again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import LayoutPointControls from '../LayoutPointControls.vue'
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
/**
 * `UInputNumber` as Nuxt UI / reka behave: typing changes nothing until Enter or blur,
 * then it emits the typed value; − and + emit right away.
 */
const UInputNumber = defineComponent({
  name: 'UInputNumber',
  inheritAttrs: false,
  props: { modelValue: { type: Number, default: undefined }, min: Number, max: Number, step: Number },
  emits: ['update:modelValue'],
  setup(p, { emit, attrs }) {
    const commit = (e: Event) => emit('update:modelValue', Number((e.target as HTMLInputElement).value))
    return () => h('div', { class: 'u-input-number' }, [
      h('button', { class: 'dec', onClick: () => emit('update:modelValue', (p.modelValue ?? 0) - 1) }, '−'),
      h('input', { 'value': p.modelValue, 'aria-label': attrs['aria-label'], 'onKeydown': (e: KeyboardEvent) => e.key === 'Enter' && commit(e), 'onBlur': commit }),
      h('button', { class: 'inc', onClick: () => emit('update:modelValue', (p.modelValue ?? 0) + 1) }, '+'),
    ])
  },
})

const mountWith = (props: { text: string, point: number | null }) =>
  mount(LayoutPointControls, { props, global: { components: { UButton, UInputNumber } } })
const removeButton = (w: ReturnType<typeof mountWith>) => w.findAll('button').filter(b => b.text().trim() === 'Remove this breakpoint')
/** Type `v` into the field and press Enter. */
async function typeEnter(w: ReturnType<typeof mountWith>, v: number) {
  const input = w.find('input')
  ;(input.element as HTMLInputElement).value = String(v)
  await input.trigger('keydown', { key: 'Enter' })
}
const flush = async () => {
  await nextTick()
  await nextTick()
}

describe('LayoutPointControls (#5642)', () => {
  it('(T5) shows the text; with no point there is no field and no remove button', () => {
    const w = mountWith({ text: 'Changes here count everywhere.', point: null })
    expect(w.find('[data-testid="bp-panel-text"]').text()).toBe('Changes here count everywhere.')
    expect(w.find('.u-input-number').exists()).toBe(false)
    expect(removeButton(w)).toHaveLength(0)
  })

  it('(T5) at a point the field shows it; Enter emits move, the button emits remove', async () => {
    const w = mountWith({ text: 'x', point: 850 })
    const input = w.find('input')
    expect(input.attributes('aria-label')).toBe('Breakpoint width')
    expect((input.element as HTMLInputElement).value).toBe('850')
    await typeEnter(w, 800)
    expect(w.emitted('move')).toEqual([[800]])
    await removeButton(w)[0]!.trigger('click')
    expect(w.emitted('remove')).toEqual([[]])
  })

  it('(T5) NaN emits nothing', async () => {
    const w = mountWith({ text: 'x', point: 850 })
    w.findComponent(UInputNumber).vm.$emit('update:modelValue', Number.NaN)
    await flush()
    expect(w.emitted('move')).toBeUndefined()
  })

  it('(T5) a value that leaves the point unchanged remounts the field; one that moves it does not', async () => {
    // Like the host: on `move` it sets the new point right away (in the handler), or refuses (> 959).
    const w = mount(LayoutPointControls, {
      props: {
        text: 'x',
        point: 850 as number | null,
        onMove: (v: number) => {
          if (v <= 959) void w.setProps({ point: v })
        },
      },
      global: { components: { UButton, UInputNumber } },
    })
    const before = w.find('input').element
    // The host refused the move: `point` stays 850.
    await typeEnter(w, 2000)
    await flush()
    const remounted = w.find('input').element
    expect(remounted).not.toBe(before)
    expect((remounted as HTMLInputElement).value).toBe('850')
    // The host moved the point: `point` follows, the same field stays.
    await typeEnter(w, 800)
    await flush()
    expect(w.props('point')).toBe(800)
    expect(w.find('input').element).toBe(remounted)
  })
})
