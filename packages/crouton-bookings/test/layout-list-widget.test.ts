// @vitest-environment happy-dom
/**
 * #6112 — the Bookings list widget's states, in order: loading (or `now` not set
 * yet) → three skeleton rows; error → failedToLoad; nothing upcoming → noUpcoming;
 * else at most three rows and one "N upcoming" line.
 *
 * Server-rendered it always draws the skeleton: `now` is only set after mount, so
 * the server's UTC clock never decides which day is today (hydration-safe).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { computed, createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { mount } from '@vue/test-utils'
import ListWidget from '../app/components/Layout/ListWidget.vue'
import DateBadge from '../app/components/DateBadge.vue'

const SkeletonStub = defineComponent({
  name: 'USkeleton',
  setup: () => () => h('div', { 'data-stub': 'skeleton' }),
})
// A real <button> rendering its default slot; onClick falls through $attrs.
const ButtonStub = defineComponent({
  name: 'UButton',
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h('button', { ...attrs, type: 'button' }, slots.default?.()),
})
const CardStub = defineComponent({
  name: 'CroutonBookingsBookingCreateCard',
  props: ['date', 'booking', 'activeLocationFilter'],
  emits: ['updated', 'cancelled', 'cancel'],
  setup: props => () => h('div', { 'data-stub': 'card', 'data-id': (props.booking as any)?.id }),
})
// The real date badge (not a stub), so a row shows what the user sees.
const stubs = {
  USkeleton: SkeletonStub,
  CroutonBookingsDateBadge: DateBadge,
  UButton: ButtonStub,
  CroutonBookingsBookingCreateCard: CardStub,
}

beforeAll(() => {
  // `useT` is a Nuxt auto-import; the stub echoes the key and the count.
  ;(globalThis as any).useT = () => ({
    t: (k: string, o?: { count?: number }) => (o?.count !== undefined ? `${k}:${o.count}` : k),
    locale: ref('en'),
  })
  // DateBadge uses the Nuxt auto-imports `computed` and `useI18n`.
  ;(globalThis as any).computed = computed
  ;(globalThis as any).useI18n = () => ({ locale: ref('en') })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2027, 0, 15, 12))
})
afterAll(() => {
  vi.useRealTimers()
})

const day = (offset: number) => new Date(2027, 0, 15 + offset)
const booking = (id: string, offset: number) => ({
  id,
  date: day(offset),
  locationData: { title: `Court ${id}` },
  ownerUser: { name: `Person ${id}` },
}) as any

describe('the Bookings list widget (#6112)', () => {
  it('loading → three skeleton rows, no empty text', async () => {
    const w = mount(ListWidget, { props: { loading: true, bookings: [] }, global: { stubs } })
    await w.vm.$nextTick()
    expect(w.findAll('[data-stub="skeleton"]')).toHaveLength(3)
    expect(w.text()).not.toContain('bookings.list.noUpcoming')
  })

  it('error → the failedToLoad text', async () => {
    const w = mount(ListWidget, { props: { error: new Error('boom') }, global: { stubs } })
    await w.vm.$nextTick()
    expect(w.text()).toContain('bookings.list.failedToLoad')
    expect(w.findAll('[data-part="row"]')).toHaveLength(0)
  })

  it('no upcoming bookings → the noUpcoming text', async () => {
    const w = mount(ListWidget, { props: { bookings: [booking('old', -2)] }, global: { stubs } })
    await w.vm.$nextTick()
    expect(w.text()).toContain('bookings.list.noUpcoming')
    expect(w.find('[data-part="count"]').exists()).toBe(false)
  })

  it('bookings → at most three rows (location + person) and the count of all upcoming', async () => {
    const list = [booking('5', 5), booking('1', 1), booking('past', -1), booking('3', 3), booking('0', 0), booking('9', 9)]
    const w = mount(ListWidget, { props: { bookings: list }, global: { stubs } })
    await w.vm.$nextTick()
    const rows = w.findAll('[data-part="row"]')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.text()).toContain('Court 0')
    expect(rows[0]!.text()).toContain('Person 0')
    // each row shows the booking's day (weekday, day, month) via the shared date badge
    expect(rows[0]!.text()).toContain('Fri')
    expect(rows[0]!.text()).toContain('15')
    expect(rows[0]!.text()).toContain('Jan')
    expect(rows[1]!.text()).toContain('16')
    expect(rows[2]!.text()).toContain('18')
    expect(rows[2]!.text()).toContain('Court 3')
    expect(w.find('[data-part="count"]').text()).toBe('bookings.list.upcomingCount:5')
    // each row is one button (#6138); no links, and the count line is not a button
    expect(w.findAll('button')).toHaveLength(3)
    expect(w.findAll('a')).toHaveLength(0)
    expect(w.find('[data-part="count"]').element.closest('button')).toBeNull()
  })

  it('server-rendered with bookings and loading false → skeleton only, no rows, no empty text', async () => {
    const App = defineComponent({
      setup: () => () => h(ListWidget, { loading: false, bookings: [booking('1', 1)] }),
    })
    const app = createSSRApp(App)
    app.component('USkeleton', SkeletonStub)
    const html = await renderToString(app)
    expect(html.match(/data-stub="skeleton"/g)).toHaveLength(3)
    expect(html).not.toContain('data-part="row"')
    expect(html).not.toContain('bookings.list.noUpcoming')
  })
})

describe('a tap on a widget row opens that booking in place (#6138)', () => {
  const three = () => [booking('a', 1), booking('b', 2), booking('c', 3), booking('d', 4)]
  const mountWidget = async (props: Record<string, unknown> = {}) => {
    const w = mount(ListWidget, {
      props: { bookings: three(), activeLocationFilter: ['loc-1'], ...props },
      global: { stubs },
    })
    await w.vm.$nextTick()
    return w
  }

  // covers: T1
  it('each row is a button holding the edit label, the location and the person', async () => {
    const w = await mountWidget()
    const buttons = w.findAll('button')
    expect(buttons).toHaveLength(w.findAll('[data-part="row"]').length)
    expect(w.findAll('a')).toHaveLength(0)
    expect(buttons[0]!.text()).toContain('bookings.card.editBooking')
    expect(buttons[0]!.text()).toContain('Court a')
    expect(buttons[0]!.text()).toContain('Person a')
    expect(buttons[0]!.attributes('aria-label')).toBeUndefined()
    expect(w.find('[data-part="count"]').element.closest('button')).toBeNull()
  })

  // covers: T1
  it('tapping the second row shows the card in that row only; the other rows and the count stay', async () => {
    const w = await mountWidget()
    await w.findAll('button')[1]!.trigger('click')
    const rows = w.findAll('[data-part="row"]')
    expect(rows).toHaveLength(3)
    const cards = w.findAllComponents(CardStub)
    expect(cards).toHaveLength(1)
    expect(rows[1]!.findComponent(CardStub).exists()).toBe(true)
    expect(cards[0]!.props('booking').id).toBe('b')
    expect(cards[0]!.props('activeLocationFilter')).toEqual(['loc-1'])
    expect(rows[0]!.text()).toContain('Court a')
    expect(rows[2]!.text()).toContain('Court c')
    expect(w.findAll('button')).toHaveLength(2)
    expect(w.find('[data-part="count"]').text()).toBe('bookings.list.upcomingCount:4')
  })

  // covers: T1
  it('a tap on another row leaves one card, for the tapped booking', async () => {
    const w = await mountWidget()
    await w.findAll('button')[1]!.trigger('click')
    await w.findAll('button')[1]!.trigger('click') // now the third row's button
    const cards = w.findAllComponents(CardStub)
    expect(cards).toHaveLength(1)
    expect(cards[0]!.props('booking').id).toBe('c')
  })

  // covers: T1
  it.each(['updated', 'cancelled'])('the card\'s %s closes it and emits updated once', async (event) => {
    const w = await mountWidget()
    await w.findAll('button')[0]!.trigger('click')
    w.findComponent(CardStub).vm.$emit(event)
    await w.vm.$nextTick()
    expect(w.findComponent(CardStub).exists()).toBe(false)
    expect(w.emitted('updated')).toHaveLength(1)
  })

  // covers: T1
  it('the card\'s cancel closes it and emits nothing', async () => {
    const w = await mountWidget()
    await w.findAll('button')[0]!.trigger('click')
    w.findComponent(CardStub).vm.$emit('cancel')
    await w.vm.$nextTick()
    expect(w.findComponent(CardStub).exists()).toBe(false)
    expect(w.findAll('button')).toHaveLength(3)
    expect(w.emitted('updated')).toBeUndefined()
  })

  // covers: T1 — a reload never unmounts or resets the open form (the card
  // resets its fields when its `booking` prop changes, so it must stay the same object)
  it.each([
    ['changed', () => [booking('a', 1), { ...booking('b', 2), locationData: { title: 'Court new' } }, booking('c', 3)], 'Court new'],
    ['no longer in the first three', () => [booking('x', 0), booking('y', 0), booking('z', 0), booking('b', 5)], 'Court x'],
  ] as const)('loading, then new bookings where the edited one is %s, keep the same card and booking', async (_, next, liveText) => {
    const w = await mountWidget()
    await w.findAll('button')[1]!.trigger('click')
    const card = w.findComponent(CardStub)
    const original = card.props('booking')

    await w.setProps({ loading: true })
    expect(w.find('[data-part="skeleton"]').exists()).toBe(false)
    expect(w.findComponent(CardStub).vm).toBe(card.vm)
    expect(w.findComponent(CardStub).props('booking')).toBe(original)

    await w.setProps({ loading: false, bookings: next() })
    expect(w.findComponent(CardStub).vm).toBe(card.vm)
    expect(w.findComponent(CardStub).props('booking')).toBe(original)
    expect(w.text()).toContain('Court a')

    w.findComponent(CardStub).vm.$emit('cancel')
    await w.vm.$nextTick()
    const live = w.findAll('[data-part="row"]').map(r => r.text()).join('|')
    expect(live).toContain(liveText)
    expect(w.findComponent(CardStub).exists()).toBe(false)
  })
})
