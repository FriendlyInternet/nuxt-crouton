/**
 * Admin/EmailLogs.vue — `hideHeader` + exposed `refresh()` (#4929).
 *
 * Rule: with `hideHeader` the page draws its own CroutonPageHeader, so the
 * component drops its title and ↻ button but keeps the description line.
 * Without it the component looks as before. The page's "Vernieuwen" button
 * calls the exposed `refresh()`, which reloads both stats and the log list.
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
  UTable: true,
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
    UTable: {
      props: ['data', 'columns', 'loading', 'meta'],
      template: `<table><tr v-for="(r, i) in data" :key="i" data-row :class="meta?.class?.tr?.({ original: r })"><td><slot name="status-cell" :row="{ original: r }" /></td></tr></table>`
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

  const STATUSES = ['sent', 'delivered', 'delayed', 'pending', 'failed', 'bounced', 'complained']

  function row(status: string, extra: Record<string, unknown> = {}) {
    return { emailType: 'invitation', recipientEmail: `${status}@x.test`, status, sentAt: null, createdAt: null, ...extra }
  }

  function mountWith(items: unknown[], stats: Record<string, number>) {
    logsFetch.data.value = { items } as any
    statsFetch.data.value = { total: items.length, sent: 0, pending: 0, failed: 0, ...stats } as any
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
    expect(w.findAll('[data-row]').filter(r => r.classes().some(c => c.startsWith('bg-error')))).toHaveLength(2)
    expect(w.find('[data-problem-count]').text()).toContain('2')

    const colors = w.findAll('[data-badge]').map(b => b.attributes('data-color'))
    expect(colors).toHaveLength(7)
    for (const c of colors) expect(['info', 'success', 'warning', 'error']).toContain(c)

    const reasons = w.findAll('[data-problem-reason]').map(r => r.text())
    expect(reasons).toHaveLength(2)
    expect(reasons).toContain('emailLogs.reasonBounced')
    expect(reasons).toContain('emailLogs.reasonNoAnswer')
  })

  // covers: T1
  it('(b) problem 0 → no count pill', () => {
    const w = mountWith([row('delivered')], { problem: 0 })
    expect(w.find('[data-problem-count]').exists()).toBe(false)
  })

  // covers: T1
  it('(c) a delivered row flagged problem is still highlighted and shows a reason', () => {
    const w = mountWith([row('delivered', { problem: true, problemReason: null })], { problem: 1 })
    const tr = w.find('[data-row]')
    expect(tr.classes().some(c => c.startsWith('bg-error'))).toBe(true)
    expect(w.find('[data-problem-reason]').text()).toBe('emailLogs.reasonFailed')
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
    expect(values).toEqual(['', 'problems', ...STATUSES])
  })
})
