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
import CroutonActivityLineChanges from '../CroutonActivityLineChanges.vue'
import { agentLabel, eventCollectionLabel, eventItemTitle, formatRelativeTime } from '../../utils/event-display'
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
    }, [
      slots.title?.({ item }),
      h('div', { 'data-description': '' }, slots.description ? slots.description({ item }) : item.description),
      slots.date?.({ item })
    ])))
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
  CroutonActivityLineChanges,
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
  vi.stubGlobal('agentLabel', agentLabel)
  vi.stubGlobal('useCroutonEvents', (options: unknown) => {
    queries.push(toValue(options as any))
    return { ...result, refresh: vi.fn() }
  })
})

function mountHistory(slots?: Record<string, any>) {
  return mount(CroutonActivityItemHistory, {
    props: { collectionName: 'pagesPages', itemId: 'p1' },
    slots,
    global: { components }
  })
}

const actionSlot = (p: { event: CroutonEvent }) => h('button', { 'data-action': p.event.id }, `restore ${p.event.id}`)

describe('a caller can add actions under each line (#5070)', () => {
  const twoChanges = () => [
    event('e1', { changes: [{ field: 'translations', oldValue: 'a', newValue: 'b' }] as any }),
    event('e2', { timestamp: '2026-11-30T10:00:00Z' })
  ]

  // covers: T2
  it('the timeline renders item-actions once per line with that line\'s event, and the who-text still shows', () => {
    const wrapper = mount(CroutonActivityTimeline, {
      props: { events: twoChanges() },
      slots: { 'item-actions': actionSlot },
      global: { components }
    })
    const lines = wrapper.findAll('[data-line]')
    expect(lines.map(l => l.findAll('[data-action]').map(a => a.attributes('data-action')))).toEqual([['e1'], ['e2']])
    expect(lines[0]!.find('[data-description]').text()).toContain('Anna')
    // The local `translate` stub doesn't fill a plural's {n}, so check the "· … field" part only
    expect(lines[0]!.find('[data-description]').text()).toMatch(/Edited by Anna · .*field/)
  })

  // covers: T2
  it('without the slot there is no actions box and the description is as today', () => {
    const wrapper = mount(CroutonActivityTimeline, { props: { events: twoChanges() }, global: { components } })
    expect(wrapper.find('[data-item-actions]').exists()).toBe(false)
    const first = wrapper.findAll('[data-description]')[0]!
    expect(first.element.children).toHaveLength(0)
    expect(first.text()).toContain('Anna')
  })

  // covers: T2
  it('a click inside the slot emits no eventClick; a click on the line still does', async () => {
    const wrapper = mount(CroutonActivityTimeline, {
      props: { events: twoChanges() },
      slots: { 'item-actions': actionSlot },
      global: { components }
    })
    await wrapper.find('[data-action="e1"]').trigger('click')
    expect(wrapper.emitted('eventClick')).toBeUndefined()
    await wrapper.find('[data-line="e1"]').trigger('click')
    expect(wrapper.emitted('eventClick')).toHaveLength(1)
  })

  // covers: T2
  it('CroutonActivityItemHistory passes the slot through; a click in it opens no detail', async () => {
    result.data.value = twoChanges()
    const wrapper = mountHistory({ 'item-actions': actionSlot })
    expect(wrapper.findAll('[data-action]').map(a => a.attributes('data-action'))).toEqual(['e1', 'e2'])
    await wrapper.find('[data-action="e2"]').trigger('click')
    await nextTick()
    expect(wrapper.findComponent(CroutonEventDetail).exists()).toBe(false)
  })

  // covers: T2
  it('CroutonActivityItemHistory without the slot renders no actions box', () => {
    result.data.value = twoChanges()
    const wrapper = mountHistory()
    expect(wrapper.find('[data-item-actions]').exists()).toBe(false)
  })
})

describe('a change an AI connection saved names the app (#5100)', () => {
  // covers: T2
  it('a Claude line reads "Edited by Anna · ✧ via Claude Code"; a normal line has no "via"', () => {
    const wrapper = mount(CroutonActivityTimeline, {
      props: {
        events: [
          event('e1', { metadata: { mutationSource: 'claude', agent: { name: 'Claude Code' } } }),
          event('e2', { timestamp: '2026-11-30T10:00:00Z', metadata: { mutationSource: 'server' } })
        ]
      },
      global: { components }
    })
    const descriptions = wrapper.findAll('[data-description]').map(d => d.text())
    expect(descriptions[0]).toContain('Edited by Anna · ✧ via Claude Code')
    expect(descriptions[1]).toContain('Edited by Anna')
    expect(descriptions[1]).not.toContain('via')
  })
})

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
  it('a 403 (no activity:view) shows "You can\'t see this item\'s history" and no error alert', () => {
    result.error.value = { statusCode: 403, message: 'Forbidden' }
    const wrapper = mountHistory()

    expect(wrapper.find('[data-empty]').text()).toBe('You can\'t see this item\'s history')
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

describe('a line can name what its save changed (#5798)', () => {
  const titleSave = () => event('e1', {
    metadata: { itemTitle: 'Home', locales: ['fr', 'nl'] },
    changes: [{ fieldName: 'translations', oldValue: 'a', newValue: 'b' }]
  })
  const plainSave = () => event('e2', {
    timestamp: '2026-11-30T10:00:00Z',
    metadata: { itemTitle: 'Home', locales: ['fr'] },
    changes: [{ fieldName: 'translations', oldValue: 'a', newValue: 'b' }]
  })
  const lineChanges = (e: CroutonEvent) => e.id === 'e1'
    ? [{ label: 'Title', locale: 'fr', detail: '« Old » → « New »' }, { label: 'Status' }]
    : []

  // covers: T12
  it('ItemHistory with line-changes: labels, a badge per change locale and the detail; no count, no metadata.locales badge, no "<collection> · <title>"; who-text and actions remain', () => {
    result.data.value = [titleSave()]
    const wrapper = mount(CroutonActivityItemHistory, {
      props: { collectionName: 'pagesPages', itemId: 'p1', lineChanges },
      slots: { 'item-actions': actionSlot },
      global: { components }
    })
    const line = wrapper.find('[data-line="e1"]')
    expect(line.findAll('[data-change-label]').map(l => l.text())).toEqual(['Title', 'Status'])
    expect(line.findAll('[data-badge]').map(b => b.text())).toEqual(['FR'])
    expect(line.findAll('[data-change-detail]').map(d => d.text())).toEqual(['« Old » → « New »'])
    expect(line.text()).not.toContain('Home')
    const description = line.find('[data-description]').text()
    expect(description).toContain('Edited by Anna')
    expect(description).not.toMatch(/field/)
    expect(line.find('[data-action="e1"]').exists()).toBe(true)
  })

  // covers: T13
  it('in one timeline only the line with changes is named; a line given [] keeps its title, count and badges', () => {
    const wrapper = mount(CroutonActivityTimeline, {
      props: { events: [titleSave(), plainSave()], showLocales: true, lineChanges },
      global: { components }
    })
    const [named, plain] = wrapper.findAll('[data-line]')
    expect(named!.find('[data-line-changes]').exists()).toBe(true)
    expect(named!.text()).not.toContain('Home')
    expect(plain!.find('[data-line-changes]').exists()).toBe(false)
    expect(plain!.text()).toContain('Pages pages · Home')
    expect(plain!.findAll('[data-badge]').map(b => b.text())).toEqual(['FR'])
    expect(plain!.find('[data-description]').text()).toMatch(/Edited by Anna · .*field/)
  })

  // covers: T13
  it('without the prop (the Activité page) every line is as today', () => {
    const wrapper = mount(CroutonActivityTimeline, {
      props: { events: [titleSave()], showLocales: true },
      global: { components }
    })
    const line = wrapper.find('[data-line="e1"]')
    expect(line.find('[data-line-changes]').exists()).toBe(false)
    expect(line.text()).toContain('· Home')
    expect(line.findAll('[data-badge]').map(b => b.text())).toEqual(['FR', 'NL'])
    expect(line.find('[data-description]').text()).toMatch(/Edited by Anna · .*field/)
  })
})
