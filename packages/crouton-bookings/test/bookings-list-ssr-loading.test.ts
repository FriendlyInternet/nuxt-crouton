// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, reactive, watch, createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

// #5243: the three bookings fetches are `server: false`. On the server they never start
// (status 'idle', pending false), while during hydration Nuxt starts them in onBeforeMount,
// so the phone's first render sees them 'pending'. `loading` built from `pending` alone
// made the server draw "no bookings yet" and the phone draw the skeleton → hydration
// mismatch. "No answer yet" (idle or pending) must count as loading on both sides.

type Status = 'idle' | 'pending' | 'success' | 'error'

const currentTeam = ref<{ id: string } | null>({ id: 'team-1' })
let statusFor: (url: string) => Status = () => 'idle'

beforeEach(() => {
  currentTeam.value = { id: 'team-1' }
  statusFor = () => 'idle'
  const g = globalThis as any
  g.computed = computed; g.reactive = reactive; g.watch = watch; g.ref = ref
  g.useTeam = () => ({ currentTeam })
  g.useTeamState = () => ({ teamId: computed(() => null) })
  g.useFetch = (url: () => string | null, opts: any = {}) => {
    const status = statusFor(String(url() ?? ''))
    return {
      data: ref(opts.default ? opts.default() : null),
      pending: ref(status === 'pending'),
      error: ref(status === 'error' ? new Error('boom') : null),
      status: ref(status),
      refresh: async () => {},
    }
  }
})

async function load() {
  const { useBookingsList } = await import('../app/composables/useBookingsList')
  return useBookingsList
}

describe('useBookingsList loading on the server and during hydration (#5243)', () => {
  it('T1a — team known, fetches not started (server: status idle) counts as loading', async () => {
    const useBookingsList = await load()
    const { loading } = useBookingsList({ scope: 'personal' })
    expect(loading.value).toBe(true)
  })

  it('T1b — server render (idle) hydrates against a pending client with no mismatch', async () => {
    const useBookingsList = await load()
    const Comp = defineComponent({
      setup() {
        const { loading } = useBookingsList({ scope: 'personal' })
        return () => loading.value ? h('div', { class: 'skeleton' }, 'loading') : h('div', { class: 'empty' }, 'no bookings yet')
      },
    })

    statusFor = () => 'idle'
    const html = await renderToString(createSSRApp(Comp))

    const el = document.createElement('div')
    el.innerHTML = html
    document.body.appendChild(el)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    statusFor = () => 'pending'
    const client = createSSRApp(Comp)
    const warnings: string[] = []
    client.config.warnHandler = msg => { warnings.push(msg) }
    client.mount(el)
    const all = [...warnings, ...warn.mock.calls.flat(), ...error.mock.calls.flat()].map(String)
    expect(all.filter(m => /hydrat|mismatch/i.test(m))).toEqual([])
    expect(el.querySelector('.skeleton')).not.toBeNull()
    client.unmount(); el.remove(); warn.mockRestore(); error.mockRestore()
  })

  it('T1c — every fetch answered (success, empty) ends loading so the empty state shows', async () => {
    statusFor = () => 'success'
    const useBookingsList = await load()
    const { loading, bookings } = useBookingsList({ scope: 'personal' })
    expect(loading.value).toBe(false)
    expect(bookings.value).toEqual([])
  })

  it('T1d — a failed fetch ends loading and sets error', async () => {
    statusFor = url => url.includes('bookings-settings') ? 'error' : 'success'
    const useBookingsList = await load()
    const { loading, error } = useBookingsList({ scope: 'personal' })
    expect(loading.value).toBe(false)
    expect(error.value).toBeTruthy()
  })
})
