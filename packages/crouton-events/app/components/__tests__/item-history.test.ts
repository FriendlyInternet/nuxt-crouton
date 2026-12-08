// @vitest-environment happy-dom
/**
 * #4935 — one page's history: CroutonActivityItemHistory asks the Activité log for this item
 * only, lists its changes on the real CroutonActivityTimeline (with a language badge per
 * line from `metadata.locales`), opens the change's detail on tap, and shows a quiet
 * "can't see" empty state on a 403 instead of an error.
 * The real component + real timeline are mounted; `useCroutonEvents` (a Nuxt useFetch) is
 * stubbed to record its query and return fixed data, because there is no Nuxt app in a unit
 * test — the itemId filter's real query/server path is tested in event-display/event-filters
 * tests (#4933). Nuxt UI parts are stubbed to render only what the components wire to them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref, toValue, type Ref } from 'vue'
import en from '../../../i18n/locales/en.json'
import CroutonActivityItemHistory from '../CroutonActivityItemHistory.vue'
import CroutonActivityTimeline from '../CroutonActivityTimeline.vue'
import { eventCollectionLabel, eventItemTitle, formatRelativeTime } from '../../utils/event-display'
import type { CroutonEvent } from '../../types/events'

function translate(key: string, params?: Record<string, unknown>): string {
  const value = key.split('.').reduce<any>((node, part) => node?.[part], en)
  if (typeof value !== 'string') return key
  return value.split(' | ')[0]!.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? ''))
}

const UTimeline = defineComponent({
  name: 'UTimeline',
  props: { items: { type: Array as () => any[], default: () => [] } },
  emits: ['select'],
  setup(p, { slots, emit }) {
    return () => h('ol', { 'data-timeline': '' }, p.items.map(item => h('li', {
      'data-line': item.value,
      'onClick': (e: Event) => emit('select', e, item)
    }, [slots.title?.({ item }), slots.date?.({ item })])))
  }
})
const UEmpty = defineComponent({
  name: 'UEmpty',
  props: { title: { type: String, default: undefined } },
  setup(p) {
    return () => h('div', { 'data-empty': '' }, p.title)
  }
})
const UAlert = defineComponent({
  name: 'UAlert',
  props: { title: { type: String, default: undefined } },
  setup(p) {
    return () => h('div', { 'data-alert': '' }, p.title)
  }
})
const UBadge = defineComponent({
  name: 'UBadge',
  props: { label: { type: String, default: undefined } },
  setup(p, { attrs }) {
    return () => h('span', { ...attrs, 'data-badge': '' }, p.label)
  }
})
const CroutonEventDetail = defineComponent({
  name: 'CroutonEventDetail',
  props: { modelValue: { type: Boolean, default: false }, event: { type: Object, default: undefined } },
  setup() {
    return () => h('div', { 'data-detail': '' })
  }
})
const slotOnly = (name: string) => defineComponent({ name, setup: (_p, { slots }) => () => h('span', slots.default?.()) })

const components = {
  UTimeline,
  UEmpty,
  UAlert,
  UBadge,
  UTooltip: slotOnly('UTooltip'),
  USkeleton: slotOnly('USkeleton'),
  CroutonActivityTimeline,
  CroutonEventDetail
}

const event = (id: string, extra: Partial<CroutonEvent> = {}): CroutonEvent => ({
  id,
  timestamp: '2026-12-01T10:00:00Z',
  operation: 'update',
  collectionName: 'pagesPages',
  itemId: 'p1',
  userId: 'u1',
  userName: 'Anna',
  changes: [],
  ...extra
})

let queries: unknown[] = []
let result: { data: Ref<CroutonEvent[] | null>, pending: Ref<boolean>, error: Ref<unknown> }

beforeEach(() => {
  queries = []
  result = { data: ref([]), pending: ref(false), error: ref(null) }
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useI18n', () => ({ t: translate, locale: ref('en') }))
  vi.stubGlobal('useAppConfig', () => ({ croutonCollections: {} }))
  vi.stubGlobal('eventCollectionLabel', eventCollectionLabel)
  vi.stubGlobal('eventItemTitle', eventItemTitle)
  vi.stubGlobal('formatRelativeTime', formatRelativeTime)
  vi.stubGlobal('useCroutonEvents', (options: unknown) => {
    queries.push(toValue(options as any))
    return { ...result, refresh: vi.fn() }
  })
})

function mountHistory() {
  return mount(CroutonActivityItemHistory, {
    props: { collectionName: 'pagesPages', itemId: 'p1' },
    global: { components }
  })
}

describe('one page\'s history (#4935)', () => {
  // covers: T2
  it('asks the Activité log for this item only', () => {
    mountHistory()
    expect(queries).toEqual([{ filters: { collectionName: 'pagesPages', itemId: 'p1' } }])
  })

  // covers: T2
  it('lists each change on its own line; a line with metadata.locales shows an uppercased badge, one without shows none', () => {
    result.data.value = [
      event('e1', { metadata: { locales: ['fr'] } }),
      event('e2', { timestamp: '2026-11-30T10:00:00Z' })
    ]
    const wrapper = mountHistory()

    const lines = wrapper.findAll('[data-line]')
    expect(lines.map(l => l.attributes('data-line'))).toEqual(['e1', 'e2'])
    expect(lines[0]!.findAll('[data-badge]').map(b => b.text())).toEqual(['FR'])
    expect(lines[1]!.find('[data-badge]').exists()).toBe(false)
  })

  // covers: T2
  it('tapping a line opens that change\'s detail', async () => {
    result.data.value = [event('e1'), event('e2', { timestamp: '2026-11-30T10:00:00Z' })]
    const wrapper = mountHistory()
    expect(wrapper.findComponent(CroutonEventDetail).exists()).toBe(false)

    await wrapper.find('[data-line="e2"]').trigger('click')
    await nextTick()

    const detail = wrapper.findComponent(CroutonEventDetail)
    expect(detail.exists()).toBe(true)
    expect(detail.props('modelValue')).toBe(true)
    expect((detail.props('event') as CroutonEvent).id).toBe('e2')
  })

  // covers: T2
  it('a 403 (no activity:view) shows "You can\'t see this page\'s history" and no error alert', () => {
    result.error.value = { statusCode: 403, message: 'Forbidden' }
    const wrapper = mountHistory()

    expect(wrapper.find('[data-empty]').text()).toBe('You can\'t see this page\'s history')
    expect(wrapper.find('[data-alert]').exists()).toBe(false)
    expect(wrapper.find('[data-timeline]').exists()).toBe(false)
  })

  // covers: T2
  it('no changes yet shows "No changes yet"', () => {
    const wrapper = mountHistory()
    expect(wrapper.find('[data-empty]').text()).toBe('No changes yet')
    expect(wrapper.find('[data-alert]').exists()).toBe(false)
  })
})
