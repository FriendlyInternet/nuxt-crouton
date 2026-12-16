/**
 * Admin/EmailLogs.vue — `hideHeader` + exposed `refresh()` (#4929).
 *
 * Rule: with `hideHeader` the page draws its own CroutonPageHeader, so the
 * component drops its title and ↻ button but keeps the description line.
 * Without it the component looks as before. The page's "Vernieuwen" button
 * calls the exposed `refresh()`, which reloads both stats and the log list.
 * The list is a CroutonCollection (#5339), stubbed away in this first block.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

const statsFetch = { data: ref(null), pending: ref(false), refresh: vi.fn() }
const logsFetch = { data: ref(null), pending: ref(false), refresh: vi.fn() }

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
// keeps a named `count` so the problem-count pill's number is visible (#3509)
vi.stubGlobal('useT', () => ({
  t: (k: string, p?: { count?: number }) => (p?.count != null ? `${k}:${p.count}` : k)
}))
vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('t') }))
// the `query` ref the logs useFetch received (#3509)
type QueryRef = { value: Record<string, string> }
let logsQuery: QueryRef | undefined
const resolveUrl = (url: string | (() => string)) => (typeof url === 'function' ? url() : url)
vi.stubGlobal('useFetch', (url: string | (() => string), opts: { query?: QueryRef } = {}) => {
  if (resolveUrl(url).endsWith('/stats')) return statsFetch
  logsQuery = opts.query
  return logsFetch
})

const EmailLogs = (await import('../../../app/components/Admin/EmailLogs.vue')).default

const stubs = {
  UButton: { template: '<button data-refresh />' },
  UCard: true,
  USelectMenu: true,
  CroutonCollection: true,
  UModal: true,
  UBadge: true,
  UIcon: true
}

function mountLogs(props: Record<string, unknown> = {}) {
  return mount(EmailLogs as any, { props, global: { stubs } })
}

beforeEach(() => {
  statsFetch.refresh.mockClear()
  logsFetch.refresh.mockClear()
  statsFetch.data.value = null
  logsFetch.data.value = null
  logsQuery = undefined
})

describe('Admin/EmailLogs.vue (#4929)', () => {
  // covers: T1
  it('with hideHeader: no title h3, no refresh button, the description stays', () => {
    const w = mountLogs({ hideHeader: true })
    expect(w.find('h3').exists()).toBe(false)
    expect(w.find('[data-refresh]').exists()).toBe(false)
    expect(w.text()).toContain('emailLogs.description')
    expect(w.text()).not.toContain('emailLogs.title')
  })

  // covers: T1
  it('without hideHeader: the title and refresh button render as before', () => {
    const w = mountLogs()
    expect(w.find('h3').text()).toBe('emailLogs.title')
    expect(w.find('[data-refresh]').exists()).toBe(true)
    expect(w.text()).toContain('emailLogs.description')
  })

  // covers: T1
  it('exposed refresh() reloads both the stats and the log list', () => {
    const w = mountLogs({ hideHeader: true })
    ;(w.vm as any).refresh()
    expect(statsFetch.refresh).toHaveBeenCalledTimes(1)
    expect(logsFetch.refresh).toHaveBeenCalledTimes(1)
    expect((w.vm as any).pending).toBe(false)
  })
})

/**
 * Problem highlight (#3509).
 *
 * Rule: every delivery status has its own colour (none falls back to grey);
 * a row the server flags `problem` is highlighted and shows its reason — even
 * when its status looks healthy; the description carries an "N problems" pill
 * only when stats.problem > 0, and tapping it filters with `problem=true`.
 */
describe('problem highlight (#3509)', () => {
  const slotStubs = {
    // renders each row twice, like mobile-friendly does across breakpoints:
    // the phone card, and a table row with every cell slot (#5339)
    CroutonCollection: {
      props: ['rows', 'columns', 'cardComponent'],
      template: `<div>
        <ul><li v-for="(r, i) in rows" :key="'c' + i"><component :is="cardComponent" :item="r" layout="list" collection="" /></li></ul>
        <table><tr v-for="(r, i) in rows" :key="'r' + i" data-row><td v-for="c in columns" :key="c.accessorKey"><slot :name="c.accessorKey + '-cell'" :row="{ original: r }" /></td></tr></table>
      </div>`
    },
    UBadge: { props: ['color', 'variant'], template: '<span data-badge :data-color="color"><slot /></span>' },
    UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
    USelectMenu: {
      props: ['items', 'modelValue', 'valueKey'],
      template: '<ul data-status-items><li v-for="it in items" :key="it.value" :data-value="it.value" /></ul>'
    },
    UCard: true,
    UModal: true,
    UIcon: true
  }

  function isProblemRow(r: ReturnType<ReturnType<typeof mount>['find']>) {
    return r.findAll('[data-problem-cell]').some(c => c.classes().some(k => k.startsWith('bg-error')))
  }

  const STATUSES = ['sent', 'delivered', 'delayed', 'pending', 'failed', 'bounced', 'complained']

  function row(status: string, extra: Record<string, unknown> = {}) {
    return { emailType: 'invitation', recipientEmail: `${status}@x.test`, status, sentAt: null, createdAt: null, ...extra }
  }

  function mountWith(items: unknown[], stats: Record<string, number>) {
    logsFetch.data.value = { items } as any
    statsFetch.data.value = { total: items.length, delivered: 0, problem: 0, ...stats } as any
    return mount(EmailLogs as any, { props: { hideHeader: true }, global: { stubs: slotStubs } })
  }

  // covers: T1
  it('(a) seven statuses, two problem rows: 2 highlighted rows, count 2, no grey badge, a reason on each', () => {
    const items = STATUSES.map((s) => {
      if (s === 'bounced') return row(s, { problem: true, problemReason: 'bounced' })
      if (s === 'sent') return row(s, { problem: true, problemReason: 'no-answer' })
      return row(s, { problem: false, problemReason: null })
    })
    const w = mountWith(items, { problem: 2 })

    expect(w.findAll('[data-row]')).toHaveLength(7)
    expect(w.findAll('[data-email-card]')).toHaveLength(7)
    // table: rows whose cells carry the red tint
    expect(w.findAll('[data-row]').filter(r => isProblemRow(r))).toHaveLength(2)
    // phone: cards marked as a problem
    expect(w.findAll('[data-email-card][data-problem]')).toHaveLength(2)
    expect(w.find('[data-problem-count]').text()).toContain('2')

    // one badge per card + one per table row
    const colors = w.findAll('[data-badge]').map(b => b.attributes('data-color'))
    expect(colors).toHaveLength(14)
    for (const c of colors) expect(['info', 'success', 'warning', 'error']).toContain(c)

    const reasons = w.findAll('[data-problem-reason]').map(r => r.text())
    expect(reasons).toHaveLength(4)
    expect(reasons.filter(r => r === 'emailLogs.reasonBounced')).toHaveLength(2)
    expect(reasons.filter(r => r === 'emailLogs.reasonNoAnswer')).toHaveLength(2)
  })

  // covers: T1
  it('(b) problem 0 → no count pill', () => {
    const w = mountWith([row('delivered')], { problem: 0 })
    expect(w.find('[data-problem-count]').exists()).toBe(false)
  })

  // covers: T1
  it('(c) a delivered row flagged problem is still highlighted and shows a reason', () => {
    const w = mountWith([row('delivered', { problem: true, problemReason: null })], { problem: 1 })
    expect(isProblemRow(w.find('[data-row]'))).toBe(true)
    expect(w.find('[data-email-card][data-problem]').exists()).toBe(true)
    const reasons = w.findAll('[data-problem-reason]').map(r => r.text())
    expect(reasons).toEqual(['emailLogs.reasonFailed', 'emailLogs.reasonFailed'])
  })

  // covers: T1
  it('(d) tapping the count pill filters with problem=true and no status', async () => {
    const w = mountWith([row('bounced', { problem: true, problemReason: 'bounced' })], { problem: 1 })
    expect(logsQuery?.value).toEqual({})
    // native click: test-utils' trigger() hits a jsdom event-constructor quirk here
    ;(w.find('[data-problem-count]').element as HTMLElement).click()
    await nextTick()
    expect(logsQuery?.value).toEqual({ problem: 'true' })
    expect(logsQuery?.value.status).toBeUndefined()
  })

  // covers: T1
  it('(e) the status filter lists "problems only" plus the seven statuses', () => {
    const w = mountWith([], { problem: 0 })
    const lists = w.findAll('[data-status-items]')
    const values = lists[1]!.findAll('li').map(li => li.attributes('data-value') ?? '')
    expect(values).toEqual(['all', 'problems', ...STATUSES])
  })
})

/**
 * No empty-string filter values (#5339).
 *
 * Rule: reka's ComboboxItem (inside USelectMenu, Nuxt UI 4.13) throws on an
 * item whose value is '' — opening the dropdown broke the page. The "Alle …"
 * items use 'all', both filters start on 'all', and 'all' is left out of the
 * query so the default API call stays unfiltered.
 */
describe('filter values (#5339)', () => {
  const selectStubs = {
    USelectMenu: {
      props: ['items', 'modelValue', 'valueKey'],
      emits: ['update:modelValue'],
      template: '<ul data-select :data-model="modelValue"><li v-for="it in items" :key="it.value" :data-value="it.value" /></ul>'
    },
    UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
    CroutonCollection: true,
    UCard: true,
    UModal: true,
    UBadge: true,
    UIcon: true
  }

  function mountSelects() {
    statsFetch.data.value = { total: 0, delivered: 0, problem: 0 } as any
    return mount(EmailLogs as any, { props: { hideHeader: true }, global: { stubs: selectStubs } })
  }

  // covers: T1
  it('no item in either dropdown has an empty-string value, and both start on "all"', () => {
    const w = mountSelects()
    const selects = w.findAllComponents(selectStubs.USelectMenu as any)
    expect(selects).toHaveLength(2)
    for (const s of selects) {
      const items = s.props('items') as { value: unknown }[]
      expect(items.length).toBeGreaterThan(1)
      for (const it of items) {
        expect(typeof it.value).toBe('string')
        expect(it.value).not.toBe('')
      }
      expect(items[0]!.value).toBe('all')
      expect(s.props('modelValue')).toBe('all')
    }
  })

  // covers: T1
  it('the default query has no type / status, and picking "all" again drops them', async () => {
    const w = mountSelects()
    expect(logsQuery?.value).toEqual({})
    const [typeSel, statusSel] = w.findAllComponents(selectStubs.USelectMenu as any)
    typeSel!.vm.$emit('update:modelValue', 'invitation')
    statusSel!.vm.$emit('update:modelValue', 'bounced')
    await nextTick()
    expect(logsQuery?.value).toEqual({ type: 'invitation', status: 'bounced' })
    typeSel!.vm.$emit('update:modelValue', 'all')
    statusSel!.vm.$emit('update:modelValue', 'all')
    await nextTick()
    expect(logsQuery?.value).toEqual({})
  })
})

/**
 * Phone cards + count cards that add up (#5339).
 *
 * Rule: the four count cards read Totaal · Afgeleverd · Onderweg · Problemen,
 * Onderweg = total − delivered − problem, so they always add up and Problemen
 * equals the red "N problemen" pill. A `problem` row is marked with its reason
 * in both the phone card and the table row, whatever its status.
 */
describe('phone cards and count cards (#5339)', () => {
  const collectionStubs = {
    CroutonCollection: {
      props: ['rows', 'columns', 'cardComponent'],
      template: `<div>
        <ul><li v-for="(r, i) in rows" :key="'c' + i"><component :is="cardComponent" :item="r" layout="list" collection="" /></li></ul>
        <table><tr v-for="(r, i) in rows" :key="'r' + i" data-row><td v-for="c in columns" :key="c.accessorKey"><slot :name="c.accessorKey + '-cell'" :row="{ original: r }" /></td></tr></table>
      </div>`
    },
    UCard: { template: '<div><slot /></div>' },
    UBadge: { template: '<span data-badge><slot /></span>' },
    UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
    USelectMenu: true,
    UModal: true,
    UIcon: true
  }

  function mountWith(items: unknown[], stats: Record<string, number>) {
    logsFetch.data.value = { items } as any
    statsFetch.data.value = stats as any
    return mount(EmailLogs as any, { props: { hideHeader: true }, global: { stubs: collectionStubs } })
  }

  const stat = (w: ReturnType<typeof mountWith>, name: string) => w.find(`[data-stat="${name}"]`).text()

  // covers: T1
  it('the four cards read 5 / 2 / 1 / 2 and Problemen equals the pill', () => {
    const w = mountWith([], { total: 5, delivered: 2, problem: 2 })
    expect(w.findAll('[data-stat]').map(s => s.attributes('data-stat'))).toEqual(['total', 'delivered', 'inTransit', 'problem'])
    expect(stat(w, 'total')).toBe('5')
    expect(stat(w, 'delivered')).toBe('2')
    expect(stat(w, 'inTransit')).toBe('1')
    expect(stat(w, 'problem')).toBe('2')
    expect(w.find('[data-problem-count]').text()).toContain(`:${stat(w, 'problem')}`)
    expect(w.text()).toContain('emailLogs.cardTotal')
    expect(w.text()).toContain('emailLogs.cardInTransit')
    expect(w.text()).toContain('emailLogs.cardProblems')
  })

  // covers: T1
  it('a delivered row flagged problem is marked with its reason in the card and the table row', () => {
    const w = mountWith(
      [{ id: '1', emailType: 'invitation', recipientEmail: 'a.very.long.address@example.test', status: 'delivered', sentAt: null, createdAt: null, problem: true, problemReason: 'complained' }],
      { total: 1, delivered: 1, problem: 1 }
    )
    const card = w.find('[data-email-card][data-problem]')
    expect(card.exists()).toBe(true)
    expect(card.classes().some(c => c.startsWith('bg-error'))).toBe(true)
    expect(card.text()).toContain('a.very.long.address@example.test')
    expect(card.find('[data-problem-reason]').text()).toBe('emailLogs.reasonComplained')

    const tr = w.find('[data-row]')
    expect(tr.findAll('[data-problem-cell]').some(c => c.classes().some(k => k.startsWith('bg-error')))).toBe(true)
    expect(tr.find('[data-problem-reason]').text()).toBe('emailLogs.reasonComplained')
  })

  // covers: T1
  it('a healthy row is not marked in either view', () => {
    const w = mountWith(
      [{ id: '1', emailType: 'invitation', recipientEmail: 'ok@x.test', status: 'delivered', sentAt: null, createdAt: null, problem: false, problemReason: null }],
      { total: 1, delivered: 1, problem: 0 }
    )
    expect(w.find('[data-email-card]').exists()).toBe(true)
    expect(w.find('[data-email-card][data-problem]').exists()).toBe(false)
    expect(w.findAll('[data-problem-cell]').some(c => c.classes().some(k => k.startsWith('bg-error')))).toBe(false)
    expect(w.find('[data-problem-reason]').exists()).toBe(false)
  })

  // covers: T1
  it('no logs → the collection is not rendered, only the own empty state', () => {
    const w = mountWith([], { total: 0, delivered: 0, problem: 0 })
    expect(w.find('[data-row]').exists()).toBe(false)
    expect(w.text()).toContain('emailLogs.noLogs')
  })
})
