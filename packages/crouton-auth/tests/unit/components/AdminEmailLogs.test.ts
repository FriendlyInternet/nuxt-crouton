/**
 * Admin/EmailLogs.vue — `hideHeader` + exposed `refresh()` (#4929).
 *
 * Rule: with `hideHeader` the page draws its own CroutonPageHeader, so the
 * component drops its title and ↻ button but keeps the description line.
 * Without it the component looks as before. The page's "Vernieuwen" button
 * calls the exposed `refresh()`, which reloads both stats and the log list.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, watch } from 'vue'
import { mount } from '@vue/test-utils'

const statsFetch = { data: ref(null), pending: ref(false), refresh: vi.fn() }
const logsFetch = { data: ref(null), pending: ref(false), refresh: vi.fn() }

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('watch', watch)
vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
vi.stubGlobal('useTeamContext', () => ({ teamSlug: ref('t') }))
vi.stubGlobal('useFetch', (url: string | (() => string)) => {
  const u = typeof url === 'function' ? url() : url
  return u.endsWith('/stats') ? statsFetch : logsFetch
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
