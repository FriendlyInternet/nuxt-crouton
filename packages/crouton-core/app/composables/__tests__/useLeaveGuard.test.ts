/**
 * useLeaveGuard + CroutonLeaveConfirm — ask before leaving a screen with unsaved changes (#5244).
 *
 * Runs against a real vue-router memory router, so `onBeforeRouteLeave` and a
 * global `beforeEach` (like crouton-auth's team-context.global.ts) run in their
 * real order. T1/T2 stub `useOverlay` with a scripted answer; T5 uses Nuxt UI's
 * real OverlayProvider + useOverlay with a UDrawer/UModal stub that, like the
 * real drawer, emits only `update:open(false)` on a swipe (never `after:leave`).
 *
 * The composable keeps its overlay handle in a module variable, so every test
 * loads a fresh copy (vi.resetModules + dynamic import).
 *
 * Run: pnpm --filter @fyit/crouton-core exec vitest run app/composables/__tests__/useLeaveGuard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component, type Ref } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, RouterView, type Router } from 'vue-router'

type LeaveAnswer = 'save' | 'discard' | 'stay'
type GuardModule = typeof import('../useLeaveGuard')

let mounted: VueWrapper[] = []

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})

afterEach(() => {
  for (const w of mounted) w.unmount()
  mounted = []
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function loadGuard(): Promise<GuardModule> {
  vi.resetModules()
  return await import('../useLeaveGuard')
}

/** A scripted stand-in for useOverlay(): counts opens, answers from `answers` (one per open) */
function stubOverlay(answers: Array<LeaveAnswer | undefined | Promise<LeaveAnswer>>) {
  const calls = { opens: 0, labels: [] as string[] }
  vi.stubGlobal('useOverlay', () => ({
    create: () => ({
      open: (props: { label: string }) => {
        calls.opens++
        calls.labels.push(props.label)
        return Promise.resolve(answers.shift())
      }
    })
  }))
  return calls
}

interface ScreenOptions {
  hasChanges: Ref<boolean>
  save?: () => Promise<unknown>
  discard?: () => void
  /** Set the active team from the URL on every navigation, as team-context.global.ts does */
  activeTeam?: Ref<string>
  log?: string[]
  /** Passed through to useLeaveGuard (#5712) */
  routeGuard?: boolean
}

async function mountScreen(
  guard: GuardModule,
  o: ScreenOptions,
  extra: Record<string, unknown> = {},
  // test-utils applies the stubs of the latest mount app-wide, so share the overlay's stubs
  stubs: Record<string, Component> = {}
) {
  const Screen = defineComponent({
    setup() {
      const api = guard.useLeaveGuard({
        hasChanges: o.hasChanges,
        save: o.save ?? (async () => {}),
        discard: o.discard,
        label: 'Look and feel',
        ...(o.routeGuard === undefined ? {} : { routeGuard: o.routeGuard })
      })
      Object.assign(extra, api)
      return () => h('div', { class: 'screen' }, 'look')
    }
  })
  const Other = defineComponent({ setup: () => () => h('div', { class: 'other' }, 'other') })

  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/admin/:team/look', component: Screen },
      { path: '/admin/:team', component: Other },
      { path: '/pages', component: Other }
    ]
  })
  if (o.activeTeam) {
    router.beforeEach((to) => {
      o.log?.push('beforeEach')
      if ('team' in to.params && typeof to.params.team === 'string') o.activeTeam!.value = to.params.team
    })
  }
  await router.push('/admin/a/look')
  await router.isReady()

  const App = defineComponent({ setup: () => () => h(RouterView) })
  const wrapper = mount(App, { global: { plugins: [router], stubs }, attachTo: document.body })
  mounted.push(wrapper)
  await flushPromises()
  return { wrapper, router }
}

function fireBeforeUnload() {
  const e = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(e)
  return e.defaultPrevented
}

describe('useLeaveGuard (T1)', () => {
  it('lets you leave without a dialog when nothing changed', async () => {
    const guard = await loadGuard()
    const calls = stubOverlay([])
    const { router } = await mountScreen(guard, { hasChanges: ref(false) })

    const failure = await router.push('/pages')
    expect(failure).toBeUndefined()
    expect(router.currentRoute.value.path).toBe('/pages')
    expect(calls.opens).toBe(0)
  })

  it('leave without saving: calls discard, then leaves', async () => {
    const guard = await loadGuard()
    const calls = stubOverlay(['discard'])
    const discard = vi.fn()
    const save = vi.fn(async () => {})
    const { router } = await mountScreen(guard, { hasChanges: ref(true), discard, save })

    await router.push('/pages')
    expect(calls.opens).toBe(1)
    expect(calls.labels).toEqual(['Look and feel'])
    expect(discard).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/pages')
  })

  it('stay: cancels the navigation and keeps you on the screen', async () => {
    const guard = await loadGuard()
    stubOverlay(['stay'])
    const discard = vi.fn()
    const { router, wrapper } = await mountScreen(guard, { hasChanges: ref(true), discard })

    const failure = await router.push('/pages')
    expect(failure).toBeTruthy()
    expect(router.currentRoute.value.path).toBe('/admin/a/look')
    expect(wrapper.find('.screen').exists()).toBe(true)
    expect(discard).not.toHaveBeenCalled()
  })

  it('a dialog closed with no answer counts as stay', async () => {
    const guard = await loadGuard()
    stubOverlay([undefined])
    const { router } = await mountScreen(guard, { hasChanges: ref(true) })

    await router.push('/pages')
    expect(router.currentRoute.value.path).toBe('/admin/a/look')
  })

  it('save and continue: leaves when the save cleared the change', async () => {
    const guard = await loadGuard()
    stubOverlay(['save'])
    const hasChanges = ref(true)
    const save = vi.fn(async () => { hasChanges.value = false })
    const { router } = await mountScreen(guard, { hasChanges, save })

    await router.push('/pages')
    expect(save).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/pages')
  })

  it('save and continue: stays when the save did not go through', async () => {
    const guard = await loadGuard()
    stubOverlay(['save'])
    const hasChanges = ref(true)
    // Like today's handlers: the error is swallowed, the change stays
    const save = vi.fn(async () => {})
    const { router } = await mountScreen(guard, { hasChanges, save })

    const failure = await router.push('/pages')
    expect(save).toHaveBeenCalledOnce()
    expect(failure).toBeTruthy()
    expect(router.currentRoute.value.path).toBe('/admin/a/look')
  })

  it('warns on tab close/reload only while there are changes, and not after unmount', async () => {
    const guard = await loadGuard()
    stubOverlay([])
    const hasChanges = ref(false)
    const { wrapper } = await mountScreen(guard, { hasChanges })

    expect(fireBeforeUnload()).toBe(false)
    hasChanges.value = true
    await nextTick()
    expect(fireBeforeUnload()).toBe(true)
    hasChanges.value = false
    await nextTick()
    expect(fireBeforeUnload()).toBe(false)

    hasChanges.value = true
    await nextTick()
    expect(fireBeforeUnload()).toBe(true)
    wrapper.unmount()
    mounted = mounted.filter(w => w !== wrapper)
    expect(fireBeforeUnload()).toBe(false)
  })

  it('two asks while one dialog is open open one dialog and share its answer', async () => {
    const guard = await loadGuard()
    let resolve!: (a: LeaveAnswer) => void
    const calls = stubOverlay([new Promise<LeaveAnswer>((r) => { resolve = r })])
    const extra: { confirmLeave?: () => Promise<boolean> } = {}
    await mountScreen(guard, { hasChanges: ref(true) }, extra)

    const first = extra.confirmLeave!()
    const second = extra.confirmLeave!()
    await flushPromises()
    expect(calls.opens).toBe(1)
    resolve('stay')
    expect(await first).toBe(false)
    expect(await second).toBe(false)
  })
})

describe('useLeaveGuard outside a page: routeGuard false (#5712 T1)', () => {
  it('registers no route guard, still warns on unload only while changed, confirmLeave asks as before', async () => {
    const guard = await loadGuard()
    const calls = stubOverlay(['stay', 'discard'])
    const hasChanges = ref(true)
    const discard = vi.fn()
    const extra: { confirmLeave?: () => Promise<boolean> } = {}
    const { router } = await mountScreen(guard, { hasChanges, discard, routeGuard: false }, extra)

    // beforeunload only while there are changes
    expect(fireBeforeUnload()).toBe(true)
    hasChanges.value = false
    await nextTick()
    expect(fireBeforeUnload()).toBe(false)
    hasChanges.value = true
    await nextTick()
    expect(fireBeforeUnload()).toBe(true)

    // confirmLeave still asks and answers
    expect(await extra.confirmLeave!()).toBe(false)
    expect(await extra.confirmLeave!()).toBe(true)
    expect(discard).toHaveBeenCalledOnce()
    expect(calls.opens).toBe(2)

    // No route guard: a navigation with changes leaves with no dialog
    const failure = await router.push('/pages')
    expect(failure).toBeUndefined()
    expect(router.currentRoute.value.path).toBe('/pages')
    expect(calls.opens).toBe(2)
  })

  it('save that resolves after a delay: confirmLeave waits for it, then returns true', async () => {
    const guard = await loadGuard()
    stubOverlay(['save'])
    const hasChanges = ref(true)
    let saved = false
    const save = vi.fn(() => new Promise<void>((resolve) => {
      setTimeout(() => {
        saved = true
        hasChanges.value = false
        resolve()
      }, 50)
    }))
    const extra: { confirmLeave?: () => Promise<boolean> } = {}
    await mountScreen(guard, { hasChanges, save, routeGuard: false }, extra)

    const answer = await extra.confirmLeave!()
    expect(saved).toBe(true)
    expect(answer).toBe(true)
    expect(save).toHaveBeenCalledOnce()
  })
})

describe('team switch: the leave guard answers before the active team changes (T2)', () => {
  it('save and continue saves to team A, then team B becomes active', async () => {
    const guard = await loadGuard()
    stubOverlay(['save'])
    const activeTeam = ref('a')
    const log: string[] = []
    const hasChanges = ref(true)
    const save = vi.fn(async () => {
      log.push(`save to ${activeTeam.value}`)
      hasChanges.value = false
    })
    const { router } = await mountScreen(guard, { hasChanges, save, activeTeam, log })
    log.length = 0

    // The switcher now only navigates (#5244); the global middleware switches the team
    await router.push('/admin/b')
    expect(log).toEqual(['save to a', 'beforeEach'])
    expect(activeTeam.value).toBe('b')
    expect(router.currentRoute.value.path).toBe('/admin/b')
  })

  it('stay keeps team A active and no team switch happens', async () => {
    const guard = await loadGuard()
    stubOverlay(['stay'])
    const activeTeam = ref('a')
    const log: string[] = []
    const save = vi.fn(async () => {})
    const { router } = await mountScreen(guard, { hasChanges: ref(true), save, activeTeam, log })
    log.length = 0

    const failure = await router.push('/admin/b')
    expect(failure).toBeTruthy()
    expect(log).toEqual([])
    expect(activeTeam.value).toBe('a')
    expect(save).not.toHaveBeenCalled()
  })
})

describe('CroutonLeaveConfirm with the real Nuxt UI overlay (T5)', () => {
  // Like the real UModal/UDrawer: a swipe, Escape or tap outside emits only update:open(false)
  const OverlayRoot = defineComponent({
    props: { open: Boolean, title: String },
    emits: ['update:open', 'after:leave'],
    setup(props, { slots, emit }) {
      return () => props.open
        ? h('div', { class: 'overlay-root' }, [
            h('button', { class: 'swipe', onClick: () => emit('update:open', false) }),
            slots.body?.(),
            slots.footer?.()
          ])
        : null
    }
  })
  const UButton = defineComponent({
    props: ['label', 'color', 'variant', 'block'],
    emits: ['click'],
    setup: (props, { emit, attrs }) => () => h('button', { ...attrs, onClick: () => emit('click') }, props.label)
  })
  const stubs = { UModal: OverlayRoot, UDrawer: OverlayRoot, UButton }

  async function setupReal(wide: boolean) {
    vi.resetModules()
    vi.doMock('@vueuse/core', async (orig) => {
      const actual = await orig<typeof import('@vueuse/core')>()
      return { ...actual, useMediaQuery: () => ref(wide) }
    })
    const { useOverlay } = await import('#ui/composables/useOverlay')
    vi.stubGlobal('useOverlay', useOverlay)
    const OverlayProvider = (await import('#ui/components/OverlayProvider.vue')).default
    const provider = mount(OverlayProvider, { global: { stubs }, attachTo: document.body })
    mounted.push(provider)
    const guard = await import('../useLeaveGuard')
    const LeaveConfirm = (await import('../../components/LeaveConfirm.vue')).default
    return { useOverlay, provider, guard, LeaveConfirm }
  }

  afterEach(() => {
    vi.doUnmock('@vueuse/core')
  })

  for (const wide of [false, true]) {
    const kind = wide ? 'modal' : 'sheet'

    it(`${kind}: swiping/Escape answers stay, each button answers its value`, async () => {
      const { useOverlay, provider, LeaveConfirm } = await setupReal(wide)
      const overlay = useOverlay().create(LeaveConfirm)

      const swiped = overlay.open({ label: 'Look' })
      await flushPromises()
      await provider.find('.swipe').trigger('click')
      expect(await swiped).toBe('stay')
      expect(useOverlay().isOpen(overlay.id)).toBe(false)

      for (const value of ['save', 'discard', 'stay'] as const) {
        const answered = overlay.open({ label: 'Look' })
        await flushPromises()
        await provider.find(`[data-answer="${value}"]`).trigger('click')
        expect(await answered).toBe(value)
      }
    })
  }

  it('end to end: a swipe cancels the leave, and the next leave opens a fresh dialog', async () => {
    const { provider, guard } = await setupReal(false)
    const hasChanges = ref(true)
    const save = vi.fn(async () => { hasChanges.value = false })
    const { router } = await mountScreen(guard, { hasChanges, save }, {}, stubs)

    const firstPush = router.push('/pages')
    await flushPromises()
    expect(provider.find('.overlay-root').exists()).toBe(true)
    await provider.find('.swipe').trigger('click')
    expect(await firstPush).toBeTruthy()
    expect(router.currentRoute.value.path).toBe('/admin/a/look')

    const secondPush = router.push('/pages')
    await flushPromises()
    expect(provider.find('.overlay-root').exists()).toBe(true)
    await provider.find('[data-answer="save"]').trigger('click')
    expect(await secondPush).toBeUndefined()
    expect(save).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/pages')
  })
})
