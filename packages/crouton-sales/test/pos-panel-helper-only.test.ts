// @vitest-environment happy-dom
/**
 * #5952 — SalesPosPanel `helperOnly`: a refused helper token (401) or a logout
 * always lands on the EMPTY PIN form (never the account login), and the panel
 * emits `session-ended` once. Without the prop, today's behaviour stays.
 *
 * Compiles and mounts the real Pos/Panel.vue (same way as
 * clients-panel-loading: this package's vitest has no Vue plugin).
 * Auto-imports are stubbed globals; useHelperAuth is faked with real refs.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, compileScript } from 'vue/compiler-sfc'
import { ref, computed, reactive, watch, onMounted, onUnmounted, defineComponent, h, type Component } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import ts from 'typescript'
import { isUnauthorized } from '../app/composables/useHelperAuth'

const file = resolve(__dirname, '../app/components/Pos/Panel.vue')
const cacheDir = resolve(__dirname, '.cache/pos-panel-helper-only')

async function compile(): Promise<Component> {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const script = compileScript(descriptor, { id: 'pos-panel-helper-only', inlineTemplate: true })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText
  mkdirSync(cacheDir, { recursive: true })
  const out = join(cacheDir, 'Panel.mjs')
  writeFileSync(out, js)
  return (await import(/* @vite-ignore */ out)).default
}

const passthrough = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h(tag, { 'data-stub': attrs['data-stub'] }, slots.default?.())
})
const components = {
  UAlert: defineComponent({ props: ['title'], setup: p => () => h('div', { 'data-test': 'alert' }, p.title) }),
  UIcon: defineComponent({ setup: () => () => h('i') }),
  UButton: defineComponent({
    props: ['to', 'label'],
    setup: (p, { slots }) => () => h('button', { 'data-to': p.to }, [p.label, slots.default?.()])
  }),
  UForm: defineComponent({
    emits: ['submit'],
    setup: (_, { slots, emit }) => () => h('form', {
      'data-test': 'pin-form',
      'onSubmit': (e: Event) => { e.preventDefault(); emit('submit') }
    }, slots.default?.())
  }),
  UFormField: passthrough('div'),
  UInput: defineComponent({
    props: ['modelValue'],
    setup: p => () => h('input', { 'data-test': 'name', value: p.modelValue })
  }),
  UPinInput: defineComponent({
    props: ['modelValue'],
    setup: p => () => h('input', { 'data-test': 'pin', value: (p.modelValue || []).join('') })
  }),
  SalesClientOrderInterface: defineComponent({ setup: () => () => h('div', { 'data-test': 'kassa' }) })
}

const EVENT = { id: 'ev1', teamId: 't1', title: 'Kermis', slug: 'kermis' }
const ORDER_DATA = {
  event: { ...EVENT, requiresClient: false },
  products: [], categories: [], clients: [], locations: [],
  helper: { id: 'h1', name: 'Jan' }
}
const err401 = () => Object.assign(new Error('Unauthorized'), { statusCode: 401, data: { message: 'Invalid or expired access token' } })

// ── fake useHelperAuth with real refs ───────────────────────────────────────
const session = ref<{ token: string, helperName: string, eventId: string, teamId: string } | null>(null)
const rejected = ref(0)
const loginSpy = vi.fn(async (o: any) => {
  session.value = { token: 'tok', helperName: o.helperName, eventId: o.eventId, teamId: o.teamId }
  return true
})
const logoutSpy = vi.fn(async () => { session.value = null })
const adoptSpy = vi.fn(() => false)
const adminSpy = vi.fn(async () => false)

const fetchMock = vi.fn()
let orderDataResponse: () => Promise<unknown>

let Panel: Component

beforeAll(async () => {
  const g = globalThis as any
  g.ref = ref
  g.computed = computed
  g.reactive = reactive
  g.watch = watch
  g.onMounted = onMounted
  g.onUnmounted = onUnmounted
  g.isUnauthorized = isUnauthorized
  g.useT = () => ({ t: (k: string) => k })
  g.useRoute = () => ({ params: { team: 't1' }, fullPath: '/' })
  g.useAuth = () => ({ loggedIn: ref(false) })
  g.useNuxtApp = () => ({ hook: () => () => {} })
  g.useHelperAuth = () => ({
    isHelper: computed(() => !!session.value),
    loadSession: () => session.value,
    token: computed(() => session.value?.token || ''),
    eventId: computed(() => session.value?.eventId || ''),
    teamId: computed(() => session.value?.teamId || ''),
    login: loginSpy,
    loginAsAdmin: adminSpy,
    adoptScopedSession: adoptSpy,
    logout: logoutSpy,
    rejected
  })
  g.$fetch = fetchMock
  Panel = await compile()
})

beforeEach(() => {
  vi.clearAllMocks()
  session.value = { token: 'tok', helperName: 'Jan', eventId: EVENT.id, teamId: EVENT.teamId }
  rejected.value = 0
  orderDataResponse = async () => ORDER_DATA
  fetchMock.mockImplementation((url: string) => {
    if (url.includes('/by-slug/')) return Promise.resolve(EVENT)
    if (url.endsWith('/order-data')) return orderDataResponse()
    return Promise.reject(new Error(`unexpected ${url}`))
  })
})

async function mountPanel(helperOnly: boolean) {
  const w = mount(Panel, { props: { eventSlug: 'kermis', teamParam: 't1', helperOnly }, global: { components } })
  await flushPromises()
  return w
}

const showsEmptyPinForm = (w: any) => {
  expect(w.find('[data-test="pin-form"]').exists()).toBe(true)
  expect(w.find('[data-test="kassa"]').exists()).toBe(false)
  expect((w.find('[data-test="name"]').element as HTMLInputElement).value).toBe('')
  expect((w.find('[data-test="pin"]').element as HTMLInputElement).value).toBe('')
}

describe('SalesPosPanel helperOnly (#5952)', () => {
  // covers: T3
  it('(a) a 401 on order-data shows the empty PIN form, logs out and emits session-ended once', async () => {
    orderDataResponse = () => Promise.reject(err401())
    const w = await mountPanel(true)
    showsEmptyPinForm(w)
    expect(w.find('[data-test="alert"]').exists()).toBe(false)
    expect(logoutSpy).toHaveBeenCalledTimes(1)
    expect(w.emitted('session-ended')).toHaveLength(1)
    // helperOnly never adopts a shared session or mints an admin token
    expect(adoptSpy).not.toHaveBeenCalled()
    expect(adminSpy).not.toHaveBeenCalled()
    w.unmount()
  })

  // covers: T3
  it('(b) a rejected bump from a child does the same and clears the typed name and PIN', async () => {
    const w = await mountPanel(true)
    expect(w.find('[data-test="kassa"]').exists()).toBe(true)

    rejected.value++
    await flushPromises()
    showsEmptyPinForm(w)
    expect(logoutSpy).toHaveBeenCalledTimes(1)
    expect(w.emitted('session-ended')).toHaveLength(1)

    // a polling child's repeated 401s while ended: no second emit
    rejected.value++
    await flushPromises()
    expect(w.emitted('session-ended')).toHaveLength(1)
    w.unmount()
  })

  // covers: T3
  it('(b2) after a new PIN login, a later rejection ends that session too (and clears what was typed)', async () => {
    const w = await mountPanel(true)
    rejected.value++
    await flushPromises()
    expect(w.emitted('session-ended')).toHaveLength(1)

    // Type a name + PIN and log in again — the panel's own submit path
    w.findComponent(components.UInput as any).vm.$emit('update:modelValue', 'Piet')
    w.findComponent(components.UPinInput as any).vm.$emit('update:modelValue', [1, 2, 3, 4])
    await flushPromises()
    expect((w.find('[data-test="name"]').element as HTMLInputElement).value).toBe('Piet')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(loginSpy).toHaveBeenCalledWith(expect.objectContaining({ helperName: 'Piet', pin: '1234' }))
    expect(w.find('[data-test="kassa"]').exists()).toBe(true)

    rejected.value++
    await flushPromises()
    showsEmptyPinForm(w)
    expect(w.emitted('session-ended')).toHaveLength(2)
    w.unmount()
  })

  // covers: T3
  it('(c) isHelper turning false after the page\'s logout() shows the empty form, no kassa, no previous name', async () => {
    const w = await mountPanel(true)
    expect(w.find('[data-test="kassa"]').exists()).toBe(true)

    session.value = null // the page called logout()
    await flushPromises()
    showsEmptyPinForm(w)
    expect(w.text()).not.toContain('Jan')
    // already revoked by the page — the panel does not log out again
    expect(logoutSpy).not.toHaveBeenCalled()
    expect(w.emitted('session-ended')).toHaveLength(1)
    w.unmount()
  })

  // covers: T3
  it('(d) the staff-login link is absent with helperOnly and present without it', async () => {
    session.value = null
    const on = await mountPanel(true)
    expect(on.find('[data-test="pin-form"]').exists()).toBe(true)
    expect(on.find('[data-to^="/auth/login"]').exists()).toBe(false)
    on.unmount()

    session.value = null
    const off = await mountPanel(false)
    expect(off.find('[data-to^="/auth/login"]').exists()).toBe(true)
    off.unmount()
  })

  // covers: T3
  it('(e) with the prop off, a 401 on order-data still shows today\'s error alert, and a rejected bump keeps the kassa', async () => {
    orderDataResponse = () => Promise.reject(err401())
    const w1 = await mountPanel(false)
    expect(w1.find('[data-test="alert"]').text()).toContain('Invalid or expired access token')
    expect(w1.find('[data-test="pin-form"]').exists()).toBe(false)
    expect(logoutSpy).not.toHaveBeenCalled()
    expect(w1.emitted('session-ended')).toBeUndefined()
    w1.unmount()

    orderDataResponse = async () => ORDER_DATA
    const w2 = await mountPanel(false)
    rejected.value++
    await flushPromises()
    expect(w2.find('[data-test="kassa"]').exists()).toBe(true)
    expect(logoutSpy).not.toHaveBeenCalled()
    expect(w2.emitted('session-ended')).toBeUndefined()
    w2.unmount()
  })
})
