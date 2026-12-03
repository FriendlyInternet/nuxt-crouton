/**
 * CroutonCalendar weeks start on Monday (#2562).
 *
 * The small date picker on the bookings New booking card showed S M T W T F S while the big
 * calendar (CroutonCalendarMonth / Week) starts on Monday, so the columns sat one place apart
 * and a day was easy to mis-tap. The week start is now a CroutonCalendar setting
 * (`weekStartsOn`, Monday by default) handed to Nuxt UI's UCalendar in every mode.
 */
import { describe, it, expect } from 'vitest'
import { computed, defineComponent, h, useSlots } from 'vue'
import { mount } from '@vue/test-utils'
import Calendar from '../../app/components/Calendar.vue'

Object.assign(globalThis, {
  computed,
  useSlots,
  useT: () => ({ t: (k: string) => k })
})

const UCalendar = defineComponent({
  name: 'UCalendar',
  props: { weekStartsOn: { type: Number, default: undefined } },
  setup: props => () => h('div', { 'data-test': 'ucal', 'data-week-start': String(props.weekStartsOn) })
})
const stubs = {
  UCalendar,
  UButton: { template: '<button />' },
  // Render the popover's content inline so the picker's calendar is reachable.
  UPopover: { template: '<div><slot /><slot name="content" /></div>' }
}

function weekStarts(props: Record<string, unknown>): string[] {
  const w = mount(Calendar, { props, global: { stubs } })
  return w.findAll('[data-test="ucal"]').map(c => c.attributes('data-week-start')!)
}

describe('CroutonCalendar week start (#2562)', () => {
  it('the picker (New booking card) starts on Monday', () => {
    expect(weekStarts({ picker: true, date: null })).toEqual(['1'])
  })

  it('every mode starts on Monday by default', () => {
    expect(weekStarts({})).toEqual(['1'])
    expect(weekStarts({ range: true })).toEqual(['1'])
    const year = weekStarts({ year: 2027 })
    expect(year).toHaveLength(12)
    expect(new Set(year)).toEqual(new Set(['1']))
  })

  it('a caller can still choose another first day', () => {
    expect(weekStarts({ picker: true, weekStartsOn: 0 })).toEqual(['0'])
  })
})
