/**
 * The `sales` layout store (#2599) — what a composed till's blocks are fed from.
 * Registered by `plugins/layout-stores.ts`, the same pattern as the bookings store.
 *
 * One copy per source a layout names (`sales`, `sales#2`, …), so one source on a
 * page is one cart: two sources never share a cart, and no block holds the order.
 * `setup` runs once per copy inside the layout store scope's own setup.
 *
 * - **Event:** `options.eventId` from the layout's `sources` map, else the team's
 *   newest sales event (`/api/teams/:id/sales-events` orders by createdAt desc).
 * - **Sign-in:** the order route only takes a helper token for the event, so on the
 *   client it does what the till (`Pos/Panel.vue`) and the kitchen display do:
 *   load the session, adopt the page gate's session, else `loginAsAdmin` for a
 *   signed-in team member. Then it loads `order-data` with the helper headers.
 * - **Order:** wraps `usePosOrder()` (not copied) — the order is placed only by its
 *   `checkout()`, the same path as kassa. The order button is off while offline
 *   (owner, 2026-12-09: no offline queue) and until a name or client is set.
 *
 * The three blocks (`Layout/Products.vue`, `Layout/Order.vue`, `Layout/Offline.vue`)
 * take props and emit events; the feeds below map this store to them.
 *
 * The small pure helpers below copy `Client/OrderInterface.vue` (that file stays as
 * it is, owner 2026-10-26).
 */
import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { CroutonLayoutStoreDefinition } from '@fyit/crouton-core/app/types/layout'
import type { SalesCategory, SalesClient, SalesLocation } from '../types'
import { usePosOrder, type CartItem, type SalesProduct } from '../composables/usePosOrder'

export interface SalesLayoutEvent {
  id?: string
  teamId: string
  requiresClient: boolean
  currency?: string
}

interface OrderData {
  event: SalesLayoutEvent
  products: SalesProduct[]
  categories: SalesCategory[]
  clients: SalesClient[]
  locations: SalesLocation[]
}

export type CartLine = { index: number, selectedOptions?: string | string[], remarks?: string, quantity: number }

export interface SalesLayoutStore {
  eventId: ComputedRef<string | null>
  teamId: ComputedRef<string | null>
  event: Ref<SalesLayoutEvent | null>
  products: Ref<SalesProduct[]>
  categories: Ref<SalesCategory[]>
  clients: Ref<SalesClient[]>
  locations: Ref<SalesLocation[]>
  selectedCategory: Ref<string | null>
  sortedCategories: ComputedRef<SalesCategory[]>
  online: Ref<boolean>
  hasClient: ComputedRef<boolean>
  loading: Ref<boolean>
  error: Ref<string | null>
  /** The wrapped `usePosOrder()` — the cart for this copy. */
  order: ReturnType<typeof usePosOrder>
  reload: () => Promise<void>
  /** Place the order (no-op offline, without a name/client, or with an empty cart). */
  checkout: () => Promise<void>
  decrementProduct: (product: SalesProduct) => void
}

// ── Pure helpers (copied from Client/OrderInterface.vue) ──

/** A client id or a non-blank name — every ticket needs a name at pickup. */
export function hasClientOf(clientId: string | null | undefined, clientName: string | null | undefined): boolean {
  return !!clientId || !!clientName?.trim()
}

/** Categories in the admin-arranged order: displayOrder, then title. */
export function sortCategories(categories: SalesCategory[]): SalesCategory[] {
  return [...categories].sort((a, b) =>
    ((a as any).displayOrder ?? 0) - ((b as any).displayOrder ?? 0) || a.title.localeCompare(b.title))
}

/** Active products in the selected category, in the admin order (order, then title). */
export function visibleProducts(products: SalesProduct[], categoryId: string | null): SalesProduct[] {
  const active = products
    .filter(p => p.isActive !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title))
  return categoryId === null ? active : active.filter(p => p.categoryId === categoryId)
}

/** Total quantity in the cart per product id (all variants). */
export function productQuantities(items: readonly CartItem[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) counts[item.product.id] = (counts[item.product.id] || 0) + item.quantity
  return counts
}

/** A line with options or a remark is always its own variant. */
const hasVariant = (item: CartItem) => !!(item.selectedOptions || item.remarks)
/** Lines the product list steps by index: variants, and every line of a configurable product. */
const listsLine = (item: CartItem) => hasVariant(item) || isConfigurable(item.product)

function isConfigurable(product: SalesProduct): boolean {
  const hasOptions = !!product.hasOptions && Array.isArray(product.options) && product.options.length > 0
  return hasOptions || !!product.requiresRemark
}

/** Cart lines of configurable products (or lines with options/remark), by product id, with their cart index. */
export function cartLinesByProduct(items: readonly CartItem[]): Record<string, CartLine[]> {
  const map: Record<string, CartLine[]> = {}
  items.forEach((item, index) => {
    if (!listsLine(item)) return
    ;(map[item.product.id] ||= []).push({ index, selectedOptions: item.selectedOptions, remarks: item.remarks, quantity: item.quantity })
  })
  return map
}

/** Cart quantity per category id — the badge on each category tab. */
export function cartCountsByCategory(items: readonly CartItem[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) {
    const catId = item.product.categoryId
    if (catId) counts[catId] = (counts[catId] || 0) + item.quantity
  }
  return counts
}

type EventRow = { id: string, teamId: string }

/** The fetched events list, or [] while it hasn't loaded. */
export const eventRows = (data: unknown): EventRow[] => (Array.isArray(data) ? data : [])

/** `options.eventId` when it is a non-empty string, else null. */
export function optionEventIdOf(options: Record<string, unknown>): string | null {
  const id = options.eventId
  return typeof id === 'string' && id ? id : null
}

/** The team of one event in the list, or null. */
export function teamOfEvent(rows: EventRow[], id: string | null): string | null {
  return rows.find(e => e.id === id)?.teamId ?? null
}

/** The category to select: keep a still-present selection, else the first one. */
export function pickCategory(selected: string | null, cats: SalesCategory[]): string | null {
  // a null selection matches no category id
  if (cats.some(c => c.id === selected)) return selected
  return cats[0]?.id ?? selected
}

/** A list from the payload, or [] when it is missing. */
const listOr = <T>(list: T[] | undefined): T[] => list ?? []

/** A readable message from a failed `$fetch`. */
export function fetchErrorMessage(err: unknown): string {
  const e = (err ?? {}) as { data?: { message?: string }, statusMessage?: string, message?: string }
  return [e.data?.message, e.statusMessage, e.message].find(Boolean) || 'error'
}

/** The order button may place an order: online, a name or client, and something in the cart. */
export function canPlaceOrder(online: boolean, hasClient: boolean, itemCount: number): boolean {
  return online && hasClient && itemCount > 0
}

/** Re-fetch the till data when the catalog changes, as Pos/Panel.vue does. */
const CATALOG_COLLECTIONS = ['salesProducts', 'salesCategories', 'salesLocations', 'salesEvents', 'salesClients']

export const salesLayoutStore: CroutonLayoutStoreDefinition<SalesLayoutStore> = {
  id: 'sales',
  setup(ctx) {
    const { currentTeam } = useTeam()
    const optionEventId = optionEventIdOf(ctx.options)
    const teamIdNow = () => currentTeam.value?.id ?? null

    // Keyed per copy + team; not awaited (setup runs synchronously inside the scope).
    const events = useFetch<Array<{ id: string, teamId: string }>>(
      () => (optionEventId || !teamIdNow() ? null : `/api/teams/${teamIdNow()}/sales-events`) as any,
      {
        key: () => `${ctx.key}:sales-events:${teamIdNow() ?? 'none'}`,
        default: () => [],
        server: false,
        dedupe: 'defer',
      } as any,
    )

    const rows = computed(() => eventRows(events.data.value))
    const eventId = computed<string | null>(() => optionEventId ?? rows.value[0]?.id ?? null)
    const teamId = computed<string | null>(() => teamOfEvent(rows.value, eventId.value) ?? teamIdNow())

    const order = usePosOrder()
    watch(eventId, (id) => { order.selectedEventId.value = id }, { immediate: true })

    const event = ref<SalesLayoutEvent | null>(null)
    const products = ref<SalesProduct[]>([])
    const categories = ref<SalesCategory[]>([])
    const clients = ref<SalesClient[]>([])
    const locations = ref<SalesLocation[]>([])
    const loading = ref(false)
    const error = ref<string | null>(null)

    const helper = useHelperAuth()
    const { helperHeaders } = useHelperHeaders()
    const { loggedIn } = useAuth()

    /** Same as KitchenDisplayRender's ensureSession: load → adopt → loginAsAdmin. */
    async function ensureSession(id: string, team: string) {
      const ids = { teamId: team, eventId: id }
      helper.loadSession()
      if (helper.eventId.value !== id) helper.adoptScopedSession(ids)
      if (helper.eventId.value !== id && loggedIn.value) await helper.loginAsAdmin(ids)
    }

    // Newest request wins (Panel.vue's guard against out-of-order refetches).
    let req = 0
    function applyOrderData(data: OrderData) {
      event.value = data.event
      products.value = listOr(data.products)
      categories.value = listOr(data.categories)
      clients.value = listOr(data.clients)
      locations.value = listOr(data.locations)
      order.syncCartProducts(products.value)
    }

    /** Runs only when `mine` is still the newest request. */
    const ifNewest = (mine: number, fn: () => void) => { if (mine === req) fn() }

    async function loadOrderData() {
      const id = eventId.value
      if (!id) return
      const mine = ++req
      loading.value = true
      error.value = null
      try {
        const data = await $fetch<OrderData>(`/api/crouton-sales/events/${id}/order-data`, { headers: helperHeaders() })
        ifNewest(mine, () => applyOrderData(data))
      }
      catch (err: any) {
        ifNewest(mine, () => { error.value = fetchErrorMessage(err) })
      }
      ifNewest(mine, () => { loading.value = false })
    }

    watch([eventId, teamId], async ([id, team]) => {
      if (import.meta.server || !id || !team) return
      await ensureSession(id, team)
      await loadOrderData()
    }, { immediate: true })

    const unhook = useNuxtApp().hook('crouton:mutation', (payload: any) => {
      if (event.value && CATALOG_COLLECTIONS.includes(payload?.collection)) loadOrderData()
    })
    onScopeDispose(() => { unhook?.() })

    const online = useOnline() as Ref<boolean>

    const sortedCategories = computed(() => sortCategories(categories.value))
    const selectedCategory = ref<string | null>(null)
    watch(sortedCategories, (cats) => {
      selectedCategory.value = pickCategory(selectedCategory.value, cats)
    }, { immediate: true })

    const hasClient = computed(() => hasClientOf(order.selectedClientId.value, order.selectedClientName.value))

    const notify = useNotify()
    const { t } = useT()

    // Same wording as OrderInterface.handleCheckout; no success toast (kassa has none).
    const orderFailed = (err: unknown) =>
      notify.error(t('sales.orders.error'), { description: err instanceof Error ? err.message : t('sales.orders.failedToCreate') })

    async function checkout() {
      if (!canPlaceOrder(online.value, hasClient.value, order.cartItems.value.length)) return
      await order.checkout().catch(orderFailed)
    }

    /** Row "−" on a plain product: its single plain line (as OrderInterface.handleProductDecrement). */
    function decrementProduct(product: SalesProduct) {
      const items = order.cartItems.value
      const index = items.findIndex(item => item.product.id === product.id && !item.selectedOptions && !item.remarks)
      if (index !== -1) order.updateQuantity(index, items[index]!.quantity - 1)
    }

    return {
      eventId,
      teamId,
      event,
      products,
      categories,
      clients,
      locations,
      selectedCategory,
      sortedCategories,
      online,
      hasClient,
      loading,
      error,
      order,
      reload: loadOrderData,
      checkout,
      decrementProduct,
    }
  },
  feeds: {
    'sales-products': {
      props: s => ({
        categories: s.sortedCategories.value,
        products: visibleProducts(s.products.value, s.selectedCategory.value),
        selectedCategory: s.selectedCategory.value,
        currency: s.event.value?.currency,
        quantities: productQuantities(s.order.cartItems.value),
        cartLines: cartLinesByProduct(s.order.cartItems.value),
        counts: cartCountsByCategory(s.order.cartItems.value),
      }),
      events: {
        'select-category': (s, id: string | null) => { s.selectedCategory.value = id },
        'add-product': (s, product: SalesProduct, options?: string | string[], remark?: string) => s.order.addToCart(product, remark, options),
        'decrement-product': (s, product: SalesProduct) => s.decrementProduct(product),
        'variant-quantity': (s, index: number, quantity: number) => s.order.updateQuantity(index, quantity),
      },
    },
    'sales-order': {
      props: s => ({
        items: s.order.cartItems.value,
        total: s.order.cartTotal.value,
        currency: s.event.value?.currency,
        requiresClient: !!s.event.value?.requiresClient,
        clients: s.clients.value,
        eventId: s.eventId.value,
        clientId: s.order.selectedClientId.value,
        clientName: s.order.selectedClientName.value,
        hasClient: s.hasClient.value,
        disabled: !s.online.value,
        locations: s.locations.value,
        categories: s.categories.value,
        locationRemarks: s.order.locationRemarks.value,
        isPersonnel: s.order.isPersonnel.value,
        submitting: s.order.isCheckingOut.value,
      }),
      events: {
        'update-quantity': (s, index: number, quantity: number) => s.order.updateQuantity(index, quantity),
        'checkout': (s) => { s.checkout() },
        'update-location-remark': (s, locationId: string, value: string) => { s.order.locationRemarks.value[locationId] = value },
        'update-personnel': (s, value: boolean) => { s.order.isPersonnel.value = value },
        'update-client-id': (s, id: string | null) => { s.order.selectedClientId.value = id },
        'update-client-name': (s, name: string | null) => { s.order.selectedClientName.value = name },
      },
    },
    // Registered so the leaf binding doesn't warn; the banner reads useOnline() itself.
    'sales-offline': {
      props: () => ({}),
    },
  },
}
