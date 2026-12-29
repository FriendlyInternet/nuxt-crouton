// @vitest-environment happy-dom
/**
 * #5952 — the kassa's children pass a refused helper token (401) on to the
 * panel through `useHelperAuth().reportRejected`, instead of swallowing it.
 *
 * (a) `isUnauthorized` on the error shapes ofetch/H3 produce
 * (b) `usePosOrder().checkout()` reports the 401 and still rethrows (toast path)
 * (c) the real OrderHistory.vue and (d) the real Selector.vue, compiled and
 *     mounted, report the 401 from their own fetch
 * (e) `reportRejected` bumps the shared `rejected` signal only on a 401
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { ref, computed, reactive, watch, readonly, onMounted, onUnmounted, defineComponent, h, type Component } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import ts from 'typescript'
import { isUnauthorized, useHelperAuth } from '../app/composables/useHelperAuth'
import { usePosOrder } from '../app/composables/usePosOrder'

const cacheDir = resolve(__dirname, '.cache/helper-rejected')

async function compile(rel: string, name: string): Promise<Component> {
  const file = resolve(__dirname, rel)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const script = compileScript(descriptor, { id: name, inlineTemplate: true })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText
  mkdirSync(cacheDir, { recursive: true })
  const out = join(cacheDir, `${name}.mjs`)
  writeFileSync(out, js)
  return (await import(/* @vite-ignore */ out)).default
}

const err401 = () => Object.assign(new Error('Unauthorized'), { statusCode: 401 })

const fetchMock = vi.fn()
const reportRejected = vi.fn((err: unknown) => isUnauthorized(err))
const stub = (tag = 'div') => defineComponent({ setup: (_, { slots }) => () => h(tag, slots.default?.()) })

// The Nuxt useState store, so the real useHelperAuth shares `rejected`.
const states = new Map<string, any>()

let OrderHistory: Component
let Selector: Component

beforeAll(async () => {
  const g = globalThis as any
  g.ref = ref
  g.computed = computed
  g.reactive = reactive
  g.watch = watch
  g.readonly = readonly
  g.onMounted = onMounted
  g.onUnmounted = onUnmounted
  g.useT = () => ({ t: (k: string) => k })
  g.useNuxtApp = () => ({ hooks: { callHook: vi.fn() }, hook: () => () => {} })
  g.useSalesCurrency = () => ({ format: (n: number) => String(n) })
  g.useHelperHeaders = () => ({ helperHeaders: () => ({ 'x-scoped-token': 'tok' }) })
  g.useHelperAuth = () => ({ token: computed(() => 'tok'), reportRejected })
  g.$fetch = fetchMock
  OrderHistory = await compile('../app/components/Client/OrderHistory.vue', 'OrderHistory')
  Selector = await compile('../app/components/Client/Selector.vue', 'Selector')
})

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockReset()
})

describe('isUnauthorized (#5952)', () => {
  // covers: T4
  it('(a) is true for a 401 on statusCode, status or response.status', () => {
    expect(isUnauthorized({ statusCode: 401 })).toBe(true)
    expect(isUnauthorized({ status: 401 })).toBe(true)
    expect(isUnauthorized({ response: { status: 401 } })).toBe(true)
    expect(isUnauthorized(err401())).toBe(true)
  })

  // covers: T4
  it('(a) is false for 403, 500, a plain Error and nothing', () => {
    expect(isUnauthorized({ statusCode: 403 })).toBe(false)
    expect(isUnauthorized({ status: 500 })).toBe(false)
    expect(isUnauthorized(new Error('boom'))).toBe(false)
    expect(isUnauthorized(undefined)).toBe(false)
    expect(isUnauthorized('401')).toBe(false)
  })
})

describe('reportRejected — the real useHelperAuth (#5952)', () => {
  // covers: T4
  it('(e) bumps the shared rejected signal on a 401 only', () => {
    const g = globalThis as any
    const prev = g.useHelperAuth
    g.useState = (key: string, init: () => unknown) => {
      if (!states.has(key)) states.set(key, ref(init()))
      return states.get(key)
    }
    g.useScopedAccess = () => ({ session: ref(null), loadSession: () => null, clearSession: vi.fn() })
    g.useCookie = () => ref(null)
    try {
      const a = useHelperAuth()
      const b = useHelperAuth() // another component: same signal
      expect(a.rejected.value).toBe(0)
      expect(a.reportRejected({ statusCode: 500 })).toBe(false)
      expect(b.rejected.value).toBe(0)
      expect(a.reportRejected(err401())).toBe(true)
      expect(b.rejected.value).toBe(1)
    }
    finally {
      g.useHelperAuth = prev
    }
  })
})

describe('the children pass the 401 on (#5952)', () => {
  // covers: T4
  it('(b) checkout reports a 401 and still rethrows, so the order-failed toast is unchanged', async () => {
    const e = err401()
    fetchMock.mockRejectedValue(e)
    const pos = usePosOrder()
    pos.selectedEventId.value = 'ev1'
    pos.addToCart({ id: 'p1', title: 'Beer', price: 3, eventId: 'ev1' } as any)
    await expect(pos.checkout()).rejects.toBe(e)
    expect(reportRejected).toHaveBeenCalledWith(e)
    expect(pos.isCheckingOut.value).toBe(false)
  })

  // covers: T4
  it('(c) OrderHistory reports the 401 from its orders fetch', async () => {
    const e = err401()
    fetchMock.mockRejectedValue(e)
    const w = mount(OrderHistory, {
      props: { eventId: 'ev1' },
      global: { stubs: { USlideover: stub(), UButton: stub('button'), UIcon: stub('i'), UBadge: stub('span'), UAlert: stub() } }
    })
    await flushPromises()
    expect(reportRejected).toHaveBeenCalledWith(e)
    w.unmount()
  })

  // covers: T4
  it('(d) Selector reports the 401 when creating a client', async () => {
    const e = err401()
    fetchMock.mockRejectedValue(e)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const USelectMenu = defineComponent({
      emits: ['create'],
      setup: (_, { emit }) => () => h('button', { 'data-test': 'create', onClick: () => emit('create', 'New client') })
    })
    const w = mount(Selector, { props: { clients: [], eventId: 'ev1' }, global: { components: { USelectMenu } } })
    await w.find('[data-test="create"]').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/crouton-sales/events/ev1/clients', expect.objectContaining({ method: 'POST' }))
    expect(reportRejected).toHaveBeenCalledWith(e)
    errSpy.mockRestore()
    w.unmount()
  })
})
