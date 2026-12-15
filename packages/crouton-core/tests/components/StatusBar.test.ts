/**
 * CroutonStatusBar — messages and page notices in their own bar on admin pages (#5193).
 *
 * Rule: on admin screens each message and notice shows in exactly one place. This file
 * pins the bar side (it shows them and is the only host) and the fallback (no pill
 * config → no bar, the notice stays in place). The pill side is
 * crouton-auth/tests/unit/components/UserPill.floatingStatus.test.ts.
 * Mounts the real StatusBar.vue + PillNotice.vue; Nuxt globals are stubbed, the
 * status feed is the real one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, computed, nextTick, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import * as feed from '../../app/utils/status-feed'
import StatusBar from '../../app/components/StatusBar.vue'
import PillNotice from '../../app/components/PillNotice.vue'
import { useCroutonStatus } from '../../app/composables/useCroutonStatus'

let states: Map<string, Ref<any>>
let appConfig: Record<string, any>

Object.assign(globalThis, feed, {
  computed,
  useState: (key: string, init?: () => any) => {
    if (!states.has(key)) states.set(key, ref(init ? init() : undefined))
    return states.get(key)
  },
  useT: () => ({ t: (k: string) => k }),
  useAppConfig: () => appConfig,
  useCroutonApps: () => ({ hasApp: () => false }),
  useNuxtApp: () => ({ hook: () => () => {} }),
  getCurrentInstance: () => null
})

const stubs = {
  UIcon: { props: ['name'], template: '<i :data-icon="name" />' },
  UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
  UAlert: {
    props: ['title', 'actions'],
    template: '<div><b>{{ title }}</b><button v-for="(a, i) in actions" :key="i">{{ a.label }}</button><slot name="description" /></div>'
  },
  UDropdownMenu: {
    props: ['items'],
    template: '<div data-testid="menu"><span v-for="(g, i) in items" :key="i"><em v-for="(it, j) in g" :key="j">{{ it.label }}</em></span><slot /></div>'
  }
}

const global = { stubs, components: { CroutonPillNotice: PillNotice } }

function mountBar() {
  return mount(StatusBar, { global })
}

function mountNotice(props: Record<string, unknown>) {
  return mount(PillNotice, { props, global })
}

function hostCount(): number {
  return (globalThis as any).useState('crouton-pill-hosts', () => 0).value
}

function buttons(w: ReturnType<typeof mount>) {
  return w.findAll('[data-testid="pill-notice"] button')
}

beforeEach(() => {
  states = new Map()
  appConfig = { crouton: { status: 'pill' } }
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('CroutonStatusBar (#5193)', () => {
  // covers: T1
  it('renders nothing with no message and no page notice', async () => {
    const bar = mountBar()
    await nextTick()
    expect(bar.find('[data-testid="status-bar"]').exists()).toBe(false)
  })

  // covers: T2
  it('shows a timed success message, gone after STATUS_EXPIRE_MS', async () => {
    const bar = mountBar()
    useCroutonStatus().push({ type: 'success', text: 'Paramètres enregistrés' })
    await nextTick()
    expect(bar.find('[data-testid="status-bar"]').text()).toContain('Paramètres enregistrés')

    vi.advanceTimersByTime(feed.STATUS_EXPIRE_MS)
    await nextTick()
    expect(bar.find('[data-testid="status-bar"]').exists()).toBe(false)
  })

  // covers: T3
  it('an error with retry shows Retry; clicking it retries and removes the message', async () => {
    const bar = mountBar()
    const onRetry = vi.fn()
    useCroutonStatus().push({ type: 'error', text: 'Mislukt', retry: onRetry })
    await nextTick()

    const retryBtn = buttons(bar).find(b => b.text() === 'common.retry')
    expect(retryBtn).toBeDefined()
    ;(retryBtn!.element as HTMLElement).click()
    await nextTick()
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(bar.find('[data-testid="status-bar"]').exists()).toBe(false)
  })

  // covers: T4
  it('a mounted page notice shows in the bar with Save and its Undo menu item, not in place, until it unmounts', async () => {
    const bar = mountBar()
    await nextTick()
    const notice = mountNotice({
      title: 'Unsaved changes',
      color: 'warning',
      actions: [{ label: 'Save' }],
      menuItems: [{ label: 'Undo' }]
    })
    await nextTick()

    const el = bar.find('[data-testid="status-bar"]')
    expect(el.exists()).toBe(true)
    expect(el.text()).toContain('Unsaved changes')
    expect(buttons(bar).map(b => b.text())).toEqual(['Save'])
    expect(bar.find('[data-testid="menu"]').text()).toContain('Undo')
    expect(notice.find('[data-testid="pill-notice-inline"]').exists()).toBe(false)

    notice.unmount()
    await nextTick()
    expect(bar.find('[data-testid="status-bar"]').exists()).toBe(false)
  })

  // covers: T5
  it('is the one host: the host count is 1 while mounted, 0 after unmount', async () => {
    const bar = mountBar()
    await nextTick()
    expect(hostCount()).toBe(1)
    bar.unmount()
    expect(hostCount()).toBe(0)
  })

  // covers: T8
  it('without the pill config: no bar, no host, the notice renders its alert in place', async () => {
    appConfig = {}
    const bar = mountBar()
    await nextTick()
    const notice = mountNotice({ title: 'Unsaved changes', actions: [{ label: 'Save' }] })
    await nextTick()

    expect(bar.find('[data-testid="status-bar"]').exists()).toBe(false)
    expect(hostCount()).toBe(0)
    expect(notice.find('[data-testid="pill-notice-inline"]').text()).toContain('Save')
  })

  // covers: T9
  it('errors get a close button (after Retry when there is one); timed success gets none', async () => {
    const bar = mountBar()
    const status = useCroutonStatus()

    status.push({ type: 'error', text: 'Mislukt' })
    await nextTick()
    let btns = buttons(bar)
    expect(btns).toHaveLength(1)
    expect(btns[0].attributes('aria-label')).toBe('common.close')
    ;(btns[0].element as HTMLElement).click()
    await nextTick()
    expect(bar.find('[data-testid="status-bar"]').exists()).toBe(false)

    status.push({ type: 'error', text: 'Mislukt', retry: () => {} })
    await nextTick()
    btns = buttons(bar)
    expect(btns.map(b => b.text() || b.attributes('aria-label'))).toEqual(['common.retry', 'common.close'])
    status.dismiss(status.current.value!.id)
    await nextTick()

    status.push({ type: 'success', text: 'Opgeslagen' })
    await nextTick()
    expect(bar.find('[data-testid="status-bar"]').text()).toContain('Opgeslagen')
    expect(buttons(bar)).toHaveLength(0)
  })
})
