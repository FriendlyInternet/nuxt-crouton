/**
 * CroutonPillNotice — a page notice in the user pill's slide-out (#4612).
 *
 * "The pill shows X" is asserted through `useCroutonPillNotice()`'s `shown` /
 * `menuGroups`: that is exactly what `CroutonUserPill` renders (crouton-auth,
 * which needs the full Nuxt runtime this suite does not boot). A small test host
 * takes the host slot with `useCroutonPillHost`, the same call the pill makes.
 * Nuxt globals (useState, useT, …) are stubbed; the status feed is the real one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, computed, defineComponent, h, nextTick, createSSRApp, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import { renderToString } from 'vue/server-renderer'
import * as feed from '../../app/utils/status-feed'
import PillNotice from '../../app/components/PillNotice.vue'
import { useCroutonPillNotice, useCroutonPillHost } from '../../app/composables/useCroutonPillNotice'
import { useCroutonStatus } from '../../app/composables/useCroutonStatus'
import { statusToNotice } from '../../app/utils/pill-notice'

let states: Map<string, Ref<any>>

Object.assign(globalThis, feed, {
  computed,
  useState: (key: string, init?: () => any) => {
    if (!states.has(key)) states.set(key, ref(init ? init() : undefined))
    return states.get(key)
  },
  useT: () => ({ t: (k: string) => k }),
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
  }
}

const hostOn = ref(true)

/** The shared host count the pill and notices read (0 when never set). */
function hostCount(): number {
  return (globalThis as any).useState('crouton-pill-hosts', () => 0).value
}

/** Stands in for the pill: hosts while `hostOn`, and exposes what the pill would show. */
function mountHost() {
  let api!: ReturnType<typeof useCroutonPillNotice>
  const Host = defineComponent({
    setup() {
      useCroutonPillHost(() => hostOn.value)
      api = useCroutonPillNotice()
      return () => h('div')
    }
  })
  const wrapper = mount(Host)
  return { wrapper, api: () => api }
}

function mountNotice(props: Record<string, unknown>) {
  return mount(PillNotice, { props, global: { stubs } })
}

beforeEach(() => {
  states = new Map()
  hostOn.value = true
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('CroutonPillNotice (#4612)', () => {
  it('T1: a mounted notice shows in the pill, not in place, and is gone after unmount', async () => {
    const { api } = mountHost()
    const notice = mountNotice({ title: 'Niet opgeslagen', actions: [{ label: 'Opslaan' }] })
    await nextTick()

    expect(api().shown.value?.title).toBe('Niet opgeslagen')
    expect(api().shown.value?.actions?.map(a => a.label)).toEqual(['Opslaan'])
    expect(notice.find('[data-testid="pill-notice-inline"]').exists()).toBe(false)

    notice.unmount()
    expect(api().shown.value).toBeUndefined()
  })

  it('T2: a page notice does not expire', async () => {
    const { api } = mountHost()
    mountNotice({ title: 'Niet opgeslagen' })
    await nextTick()
    vi.advanceTimersByTime(10_000)
    expect(api().shown.value?.title).toBe('Niet opgeslagen')
  })

  it('T3: a timed message shows over the page notice, then the page notice comes back', async () => {
    const { api } = mountHost()
    mountNotice({ title: 'Niet opgeslagen' })
    await nextTick()

    useCroutonStatus().push({ type: 'success', text: 'Opgeslagen' })
    expect(api().shown.value?.title).toBe('Opgeslagen')

    vi.advanceTimersByTime(feed.STATUS_EXPIRE_MS)
    expect(api().shown.value?.title).toBe('Niet opgeslagen')
  })

  it('T4: menu items are the first menu group while mounted, and gone after unmount', async () => {
    const { api } = mountHost()
    const undo = { label: 'Ongedaan maken' }
    const notice = mountNotice({ title: 'Niet opgeslagen', menuItems: [undo] })
    await nextTick()

    expect(api().menuGroups.value[0]).toEqual([undo])
    notice.unmount()
    expect(api().menuGroups.value).toEqual([])
  })

  it('T5: with no pill hosting, it renders its title and actions in place', async () => {
    const notice = mountNotice({ title: 'Niet opgeslagen', actions: [{ label: 'Opslaan' }] })
    await nextTick()
    const alert = notice.find('[data-testid="pill-notice-inline"]')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('Niet opgeslagen')
    expect(alert.text()).toContain('Opslaan')
  })

  it('T6: timed messages behave as before — success expires after 4 s, an error stays, retry calls back', async () => {
    const { api } = mountHost()
    const status = useCroutonStatus()

    status.push({ type: 'success', text: 'Opgeslagen' })
    expect(api().shown.value?.title).toBe('Opgeslagen')
    vi.advanceTimersByTime(feed.STATUS_EXPIRE_MS)
    expect(api().shown.value).toBeUndefined()

    status.push({ type: 'error', text: 'Mislukt', retry: () => {} })
    vi.advanceTimersByTime(10_000)
    expect(api().shown.value?.title).toBe('Mislukt')

    const onRetry = vi.fn()
    const msg = status.current.value!
    const n = statusToNotice(msg, { label: 'Opnieuw', onClick: onRetry })
    expect(n.actions).toHaveLength(1)
    ;(n.actions![0].onClick as () => void)()
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(statusToNotice({ ...msg, type: 'success' }, { label: 'Opnieuw', onClick: onRetry }).actions).toEqual([])
  })

  it('T9: when the pill stops hosting, the notice falls back to an alert in place, and back', async () => {
    const { api } = mountHost()
    const notice = mountNotice({ title: 'Niet opgeslagen', actions: [{ label: 'Opslaan' }] })
    await nextTick()
    expect(notice.find('[data-testid="pill-notice-inline"]').exists()).toBe(false)

    hostOn.value = false
    await nextTick()
    expect(api().hostActive.value).toBe(false)
    expect(notice.find('[data-testid="pill-notice-inline"]').text()).toContain('Opslaan')

    hostOn.value = true
    await nextTick()
    expect(notice.find('[data-testid="pill-notice-inline"]').exists()).toBe(false)
  })

  it('T10: server rendering does not take the host slot; client mount does and unmount gives it back', async () => {
    const Host = defineComponent({
      setup() {
        useCroutonPillHost(() => true)
        return () => h('div')
      }
    })
    await renderToString(createSSRApp(Host))
    expect(hostCount()).toBe(0)

    const w = mount(Host)
    await nextTick()
    expect(hostCount()).toBe(1)
    w.unmount()
    expect(hostCount()).toBe(0)
  })
})
