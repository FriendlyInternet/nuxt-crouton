// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, computed, reactive, watch, toValue, createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

// #5253: the bookings blocks used to load only in the browser (`server: false`), because the team
// was thought to be browser-only. crouton-auth's team middleware resolves the team id on the
// server before render (`useTeamState().teamId`, sent to the browser in the payload), so
// `useBookingsList` now loads on the server with that id and the browser reuses the answer.
//
// The fake `useFetch` below copies Nuxt 4.7's rules (nuxt/dist/app/composables/asyncData.js):
// - on the server it runs the request unless `server === false` (or the URL is empty) and stores
//   the data or the error in the payload under the key;
// - while hydrating, a key that has payload data or an error starts as 'success' / 'error' with NO
//   request (asyncData.js:139-141); otherwise the browser sends its own request ('pending').

type Answer = { status: number, body?: unknown }

const routeTeamId = ref<string | null>(null)
const currentTeam = ref<{ id: string } | null>(null)
let isServer = true
let api: (url: string) => Answer = () => ({ status: 200, body: [] })
let payload: Map<string, { data?: unknown, error?: unknown }>
let serverRequests: string[] = []
let browserRequests: string[] = []

beforeEach(() => {
  routeTeamId.value = 'seed:org:test1'
  currentTeam.value = null // the session's active org may not be known yet at render time
  isServer = true
  payload = new Map()
  serverRequests = []
  browserRequests = []
  api = url => answers[url.split('/').pop() ?? ''] ?? { status: 404 }
  const g = globalThis as any
  g.computed = computed; g.reactive = reactive; g.watch = watch; g.ref = ref
  g.useTeam = () => ({ currentTeam })
  g.useTeamState = () => ({ teamId: computed(() => routeTeamId.value) })
  g.useFetch = fakeUseFetch
})

const answers: Record<string, Answer> = {
  'customer-bookings': { status: 200, body: [{ id: 'b1', date: '2026-12-20', title: 'Booking at the Velodrome' }] },
  'calendar-bookings': { status: 200, body: [{ id: 'b1', date: '2026-12-20' }, { id: 'b2', date: '2026-12-21' }] },
  'customer-locations': { status: 200, body: [{ id: 'l1', title: 'Velodrome' }] },
  'bookings-settings': { status: 200, body: [{ id: 's1' }] },
}

type Status = 'idle' | 'pending' | 'success' | 'error'
type Entry = { status: Status, data?: unknown, error?: unknown }

const IDLE: Entry = { status: 'idle' }
const PENDING: Entry = { status: 'pending' }

function toEntry(a: Answer): Entry {
  return a.status >= 400 ? { status: 'error', error: { statusCode: a.status } } : { status: 'success', data: a.body }
}

// Server: run the request (unless server: false or no URL) and store data/error in the payload.
function serverEntry(url: string | null, opts: any, key: string): Entry {
  if (!url || opts.server === false) return IDLE
  serverRequests.push(url)
  const entry = toEntry(api(url))
  payload.set(key, entry)
  return entry
}

// Hydrating browser: a key the server answered (data or error) is reused with no request
// (asyncData.js:139-141); otherwise the browser sends its own request. Only server-run keys
// are ever in the payload, so `server: false` fetches always land in the request branch.
function browserEntry(url: string | null, key: string): Entry {
  const p = payload.get(key)
  if (p) return p
  if (!url) return IDLE
  browserRequests.push(url)
  return PENDING
}

function fakeUseFetch(url: () => string | null, opts: any) {
  const key = String(toValue(opts.key))
  const entry = isServer ? serverEntry(url(), opts, key) : browserEntry(url(), key)
  const data = ref(entry.status === 'success' ? entry.data : opts.default())
  const error = ref<unknown>(entry.error ?? null)
  const status = ref<Status>(entry.status)
  return { data, pending: computed(() => status.value === 'pending'), error, status, refresh: async () => {} }
}

async function renderAndHydrate() {
  const { useBookingsList } = await import('../app/composables/useBookingsList')
  const Comp = defineComponent({
    setup() {
      const { loading, error, bookings, calendarBookings } = useBookingsList({ scope: 'personal' })
      return () => loading.value
        ? h('div', { class: 'skeleton' }, 'loading')
        : error.value
          ? h('div', { class: 'error' }, 'could not load bookings')
          : h('ul', { class: 'bookings' }, [
              ...bookings.value.map(b => h('li', { key: b.id }, (b as any).title)),
              h('li', { class: 'marks' }, `marks: ${calendarBookings.value.length}`),
            ])
    },
  })

  isServer = true
  const html = await renderToString(createSSRApp(Comp))

  isServer = false
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.appendChild(el)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const client = createSSRApp(Comp)
  const warnings: string[] = []
  client.config.warnHandler = msg => { warnings.push(msg) }
  client.mount(el)
  const hydrationWarnings = [...warnings, ...warn.mock.calls.flat(), ...err.mock.calls.flat()]
    .map(String).filter(m => /hydrat|mismatch/i.test(m))
  const clientHtml = el.innerHTML
  client.unmount(); el.remove(); warn.mockRestore(); err.mockRestore()
  return { html, clientHtml, hydrationWarnings }
}

describe('useBookingsList loads on the server with the middleware team id (#5253)', () => {
  it('T1 — bookings are in the server HTML, the payload holds every key, and the browser sends no request', async () => {
    const { html, clientHtml, hydrationWarnings } = await renderAndHydrate()

    expect(serverRequests.sort()).toEqual([
      '/api/crouton-bookings/teams/seed:org:test1/calendar-bookings',
      '/api/crouton-bookings/teams/seed:org:test1/customer-bookings',
      '/api/crouton-bookings/teams/seed:org:test1/customer-locations',
      '/api/teams/seed:org:test1/bookings-settings',
    ])
    expect(html).toContain('Booking at the Velodrome')
    expect(html).toContain('marks: 2')
    expect(html).not.toContain('skeleton')
    expect([...payload.keys()].sort()).toEqual([
      'crouton-booking-calendar-all-seed:org:test1',
      'crouton-booking-list-locations-personal-seed:org:test1',
      'crouton-booking-list-settings-personal-seed:org:test1',
      'crouton-booking-sidebar-customer-bookings-seed:org:test1',
    ])
    expect(browserRequests).toEqual([])
    expect(hydrationWarnings).toEqual([])
    expect(clientHtml).toContain('Booking at the Velodrome')
  })

  it('T2 — a 401 on the server shows the same error state on both sides with no extra browser request', async () => {
    const ok = api
    api = url => url.endsWith('/customer-bookings') ? { status: 401 } : ok(url)

    const { html, clientHtml, hydrationWarnings } = await renderAndHydrate()

    expect(html).toContain('could not load bookings')
    expect(clientHtml).toContain('could not load bookings')
    expect(payload.get('crouton-booking-sidebar-customer-bookings-seed:org:test1')?.error).toBeTruthy()
    expect(browserRequests).toEqual([])
    expect(hydrationWarnings).toEqual([])
  })
})
