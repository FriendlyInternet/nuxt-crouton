/**
 * #2599 — the `sales` layout store: one cart per source, the event from the
 * source's options (else the team's newest event), sign-in before the till data,
 * and the order placed only through the wrapped `usePosOrder().checkout()` with
 * the helper headers — off while offline and until a name or client is set.
 *
 * The REAL `usePosOrder` and `calculateItemPrice` run. Nuxt auto-imports
 * (`useFetch`, `useHelperAuth`, `useAuth`, `useTeam`, `useOnline`, …) and `$fetch`
 * are stubbed on globalThis, as in the bookings store test — they need a Nuxt app.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { computed, effectScope, readonly, ref, watch } from 'vue'
import {
  salesLayoutStore, hasClientOf, canPlaceOrder, eventRows, fetchErrorMessage, optionEventIdOf, pickCategory, teamOfEvent,
  cartLinesByProduct, type SalesLayoutStore,
} from '../app/utils/sales-layout-store'
import { calculateItemPrice } from '../app/composables/usePosOrder'

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

const PRODUCTS = [
  { id: 'p-beer', title: 'Beer', price: 3, eventId: 'ev-first', categoryId: 'c-drinks', isActive: true },
  {
    id: 'p-fries', title: 'Fries', price: '4.50', eventId: 'ev-first', categoryId: 'c-food', isActive: true,
    hasOptions: true, options: [{ id: 'mayo', label: 'Mayo', priceModifier: 0.5 }],
  },
]

const ORDER_DATA = {
  event: { id: 'ev-first', teamId: 'team-1', requiresClient: false, currency: 'EUR' },
  products: PRODUCTS,
  categories: [{ id: 'c-food', title: 'Food', displayOrder: 1 }, { id: 'c-drinks', title: 'Drinks', displayOrder: 0 }],
  clients: [],
  locations: [{ id: 'l1', title: 'Bar' }],
}

let calls: string[]
let fetchCalls: Array<{ url: string, opts: any }>
let fetchedUrls: Array<string | null>
let fetchKeys: string[]
let online: ReturnType<typeof ref<boolean>>
let helperToken: ReturnType<typeof ref<string | null>>
let helperEventId: ReturnType<typeof ref<string | null>>
let loginAsAdmin: ReturnType<typeof vi.fn>
let notifyErrors: string[]

beforeEach(() => {
  calls = []
  fetchCalls = []
  fetchedUrls = []
  fetchKeys = []
  notifyErrors = []
  online = ref(true)
  helperToken = ref<string | null>(null)
  helperEventId = ref<string | null>(null)
  loginAsAdmin = vi.fn(async (ids: { teamId: string, eventId: string }) => {
    calls.push(`loginAsAdmin:${ids.teamId}:${ids.eventId}`)
    helperToken.value = `tok-${ids.eventId}`
    helperEventId.value = ids.eventId
    return true
  })

  const g = globalThis as any
  // usePosOrder uses these Vue auto-imports without importing them.
  g.ref = ref
  g.computed = computed
  g.readonly = readonly
  g.watch = watch
  g.useNuxtApp = () => ({ hooks: { callHook: vi.fn(async () => {}) }, hook: () => () => {} })
  g.useHelperAuth = () => ({
    token: helperToken,
    eventId: helperEventId,
    loadSession: vi.fn(() => { calls.push('loadSession') }),
    adoptScopedSession: vi.fn(() => { calls.push('adopt'); return false }),
    loginAsAdmin,
  })
  // The real shape (useHelperHeaders.ts).
  g.useHelperHeaders = () => ({
    helperToken,
    helperHeaders: () => (helperToken.value ? { 'x-scoped-token': helperToken.value } : {}),
  })
  g.useAuth = () => ({ loggedIn: ref(true) })
  g.useTeam = () => ({ currentTeam: ref({ id: 'team-1' }) })
  g.useFetch = (url: () => string | null, opts: { key: () => string }) => {
    fetchedUrls.push(url())
    fetchKeys.push(opts.key())
    return { data: ref([{ id: 'ev-first', teamId: 'team-1' }, { id: 'ev-2', teamId: 'team-1' }]) }
  }
  g.useOnline = () => online
  g.useNotify = () => ({ error: (m: string) => notifyErrors.push(m) })
  g.useT = () => ({ t: (k: string) => k })
  g.$fetch = vi.fn(async (url: string, opts: any) => {
    fetchCalls.push({ url, opts })
    if (url.endsWith('/order-data')) {
      calls.push(`order-data:${url}`)
      return structuredClone(ORDER_DATA)
    }
    if (url.endsWith('/orders')) return { order: { id: 'o1' }, eventOrderNumber: '1', items: [] }
    throw new Error(`unexpected ${url}`)
  })
})

/** One copy, created the way the scope does it (inside a setup-like effect scope). */
async function copy(source: string, options: Record<string, unknown> = {}): Promise<SalesLayoutStore> {
  let s!: SalesLayoutStore
  effectScope().run(() => {
    s = salesLayoutStore.setup({ key: `layout-store:t:${source}`, source, options })
  })
  await flush()
  return s
}

const feed = (block: string) => salesLayoutStore.feeds[block]!
const props = (block: string, s: SalesLayoutStore) => feed(block).props!(s)
const fire = (block: string, event: string, s: SalesLayoutStore, ...args: unknown[]) => feed(block).events![event]!(s, ...args)
const orderPosts = () => fetchCalls.filter(c => c.url.endsWith('/orders'))

describe('sales layout store (#2599)', () => {
  // covers: T1
  it('adding a product puts it in the order; a second tap raises its quantity to 2 (one line)', async () => {
    const s = await copy('sales')
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    expect(props('sales-order', s).items).toHaveLength(1)
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    const items = props('sales-order', s).items as any[]
    expect(items).toHaveLength(1)
    expect(items[0].quantity).toBe(2)
    expect(props('sales-products', s).quantities).toEqual({ 'p-beer': 2 })
  })

  // covers: T1
  it('the sales-order total equals Σ calculateItemPrice × quantity, options included', async () => {
    const s = await copy('sales')
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    fire('sales-products', 'add-product', s, PRODUCTS[1], ['mayo'])
    const p = props('sales-order', s)
    const expected = (p.items as any[]).reduce((sum, item) => sum + calculateItemPrice(item) * item.quantity, 0)
    expect(p.total).toBe(expected)
    expect(p.total).toBe(3 * 2 + 5)
    expect(p.currency).toBe('EUR')
  })

  // covers: T1
  it('offline: the order button is off and checkout posts nothing; back online it is on and posts', async () => {
    const s = await copy('sales')
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    fire('sales-order', 'update-client-name', s, 'Tafel 3')
    online.value = false
    expect(props('sales-order', s).disabled).toBe(true)
    fire('sales-order', 'checkout', s)
    await flush()
    expect(orderPosts()).toHaveLength(0)
    // the cart stays
    expect(props('sales-order', s).items).toHaveLength(1)

    online.value = true
    expect(props('sales-order', s).disabled).toBe(false)
    fire('sales-order', 'checkout', s)
    await flush()
    expect(orderPosts()).toHaveLength(1)
  })

  // covers: T1
  it('two copies (sales and sales#2) never share a cart, and their useFetch keys differ', async () => {
    const one = await copy('sales')
    const two = await copy('sales#2')
    fire('sales-products', 'add-product', one, PRODUCTS[0])
    expect(props('sales-order', one).items).toHaveLength(1)
    expect(props('sales-order', two).items).toHaveLength(0)
    expect(fetchKeys).toHaveLength(2)
    expect(fetchKeys[0]).not.toBe(fetchKeys[1])
  })

  // covers: T1 (rule)
  it('checkout posts once to the event\'s orders route with the helper headers; loginAsAdmin runs before order-data', async () => {
    const s = await copy('sales')
    expect(loginAsAdmin).toHaveBeenCalledWith({ teamId: 'team-1', eventId: 'ev-first' })
    const login = calls.indexOf('loginAsAdmin:team-1:ev-first')
    const data = calls.indexOf('order-data:/api/crouton-sales/events/ev-first/order-data')
    expect(login).toBeGreaterThanOrEqual(0)
    expect(data).toBeGreaterThan(login)
    // order-data is fetched with the helper token, too
    expect(fetchCalls.find(c => c.url.endsWith('/order-data'))!.opts.headers).toEqual({ 'x-scoped-token': 'tok-ev-first' })

    fire('sales-products', 'add-product', s, PRODUCTS[0])
    fire('sales-order', 'update-client-name', s, 'Tafel 3')
    fire('sales-order', 'checkout', s)
    await flush()
    const posts = orderPosts()
    expect(posts).toHaveLength(1)
    expect(posts[0]!.url).toBe('/api/crouton-sales/events/ev-first/orders')
    expect(posts[0]!.opts.method).toBe('POST')
    expect(posts[0]!.opts.headers).toEqual({ 'x-scoped-token': 'tok-ev-first' })
    expect(posts[0]!.opts.body.clientName).toBe('Tafel 3')
    // the wrapped checkout cleared the cart
    expect(props('sales-order', s).items).toHaveLength(0)
  })

  // covers: T1 (rule)
  it('with items and no name the order button is off and checkout posts nothing; a name turns it on; a blank name does not', async () => {
    const s = await copy('sales')
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    expect(props('sales-order', s).hasClient).toBe(false)
    fire('sales-order', 'checkout', s)
    await flush()
    expect(orderPosts()).toHaveLength(0)

    fire('sales-order', 'update-client-name', s, 'Tafel 3')
    expect(props('sales-order', s).hasClient).toBe(true)

    fire('sales-order', 'update-client-name', s, '  ')
    expect(props('sales-order', s).hasClient).toBe(false)
    expect(hasClientOf('client-1', null)).toBe(true)
  })

  // covers: T1 (rule)
  it('the event id comes from options.eventId when given, else the team\'s first sales event', async () => {
    const opt = await copy('sales#opt', { eventId: 'ev-opt' })
    expect(opt.eventId.value).toBe('ev-opt')
    expect(fetchedUrls).toEqual([null])
    expect(fetchCalls.some(c => c.url === '/api/crouton-sales/events/ev-opt/order-data')).toBe(true)
    fire('sales-products', 'add-product', opt, PRODUCTS[0])
    fire('sales-order', 'update-client-name', opt, 'Tafel 3')
    fire('sales-order', 'checkout', opt)
    await flush()
    expect(orderPosts().map(c => c.url)).toEqual(['/api/crouton-sales/events/ev-opt/orders'])

    const plain = await copy('sales')
    expect(fetchedUrls[1]).toBe('/api/teams/team-1/sales-events')
    expect(plain.eventId.value).toBe('ev-first')
  })

  // covers: T1
  it('a failed order-data load sets the error and a failed order shows the kassa error toast', async () => {
    ;(globalThis as any).$fetch = vi.fn(async (url: string, opts: any) => {
      fetchCalls.push({ url, opts })
      throw Object.assign(new Error('boom'), { data: { message: 'nope' } })
    })
    const s = await copy('sales')
    expect(s.error.value).toBe('nope')
    expect(s.loading.value).toBe(false)
    fire('sales-products', 'add-product', s, PRODUCTS[0])
    fire('sales-order', 'update-client-name', s, 'Tafel 3')
    fire('sales-order', 'checkout', s)
    await flush()
    expect(notifyErrors).toEqual(['sales.orders.error'])
    // the cart stays after a failed order
    expect(props('sales-order', s).items).toHaveLength(1)
  })
})

describe('sales layout store helpers (#2599)', () => {
  // covers: T1
  it('reads the option event id, the event rows and an event\'s team', () => {
    expect(optionEventIdOf({ eventId: 'e1' })).toBe('e1')
    expect(optionEventIdOf({ eventId: '' })).toBeNull()
    expect(optionEventIdOf({ eventId: 3 })).toBeNull()
    expect(eventRows(null)).toEqual([])
    expect(teamOfEvent([{ id: 'e1', teamId: 't1' }], 'e1')).toBe('t1')
    expect(teamOfEvent([{ id: 'e1', teamId: 't1' }], 'e2')).toBeNull()
  })

  // covers: T1
  it('keeps a present category, else picks the first; gates the order button; reads fetch errors', () => {
    const cats = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] as any
    expect(pickCategory(null, cats)).toBe('a')
    expect(pickCategory('b', cats)).toBe('b')
    expect(pickCategory('gone', cats)).toBe('a')
    expect(pickCategory(null, [])).toBeNull()
    expect(canPlaceOrder(true, true, 1)).toBe(true)
    expect(canPlaceOrder(false, true, 1)).toBe(false)
    expect(canPlaceOrder(true, false, 1)).toBe(false)
    expect(canPlaceOrder(true, true, 0)).toBe(false)
    expect(fetchErrorMessage({ statusMessage: 'Forbidden' })).toBe('Forbidden')
    expect(fetchErrorMessage(undefined)).toBe('error')
  })

  // covers: T1
  it('lists option/remark lines and configurable products by index, not plain lines', () => {
    const lines = cartLinesByProduct([
      { product: PRODUCTS[0], quantity: 1 },
      { product: PRODUCTS[1], quantity: 2 },
      { product: PRODUCTS[0], quantity: 1, remarks: 'no ice' },
    ] as any)
    expect(Object.keys(lines).sort()).toEqual(['p-beer', 'p-fries'])
    expect(lines['p-beer']!.map(l => l.index)).toEqual([2])
    expect(lines['p-fries']!.map(l => l.index)).toEqual([1])
  })
})
