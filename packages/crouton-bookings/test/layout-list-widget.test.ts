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
// The real date badge (not a stub), so a row shows what the user sees.
const stubs = { USkeleton: SkeletonStub, CroutonBookingsDateBadge: DateBadge }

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
    // opens nothing: no links, no buttons
    expect(w.findAll('a, button')).toHaveLength(0)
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
