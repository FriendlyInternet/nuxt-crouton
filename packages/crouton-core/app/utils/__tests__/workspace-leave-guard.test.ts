/**
 * useWorkspaceLeaveGuard — the content side of the workspace leave guard (#5740 T2).
 *
 * Real vue-router memory router and a real `WorkspaceLayout.vue` for the held-navigation
 * case; `useOverlay` is a scripted stand-in (as in useLeaveGuard.test.ts). useLeaveGuard
 * keeps its overlay handle in a module variable, so every test loads fresh modules.
 *
 * Run: pnpm --dir packages/crouton-core exec vitest run app/utils/__tests__/workspace-leave-guard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { computed, defineComponent, h, nextTick, onMounted, provide, readonly, ref, watch, type Ref } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, RouterView, useRoute, useRouter, type Router } from 'vue-router'

vi.mock('@vueuse/core', async (orig) => {
  const actual = await orig<typeof import('@vueuse/core')>()
  return { ...actual, breakpointsTailwind: {}, onKeyStroke: () => {} }
})

type LeaveAnswer = 'save' | 'discard' | 'stay'
type HelperModule = typeof import('../workspace-leave-guard')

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

async function loadHelper(): Promise<HelperModule> {
  vi.resetModules()
  return await import('../workspace-leave-guard')
}

function stubOverlay(answers: LeaveAnswer[]) {
  const calls = { opens: 0 }
  vi.stubGlobal('useOverlay', () => ({
    create: () => ({
      open: () => {
        calls.opens++
        return Promise.resolve(answers.shift())
      }
    })
  }))
  return calls
}

function fireBeforeUnload() {
  const e = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(e)
  return e.defaultPrevented
}

/** A content component inside a provided scope (what WorkspaceLayout does), on a real router. */
async function mountInScope(helper: HelperModule, hasChanges: Ref<boolean>, save: () => Promise<unknown>) {
  const { scope, request } = helper.createWorkspaceGuards()
  const extra: { confirmLeave?: () => Promise<boolean> } = {}
  const Content = defineComponent({
    setup() {
      const g = helper.useWorkspaceLeaveGuard({ hasChanges, save, label: 'Home' })
      Object.assign(extra, g)
      return () => h('div', { class: 'content' }, 'page')
    }
  })
  const Host = defineComponent({
    setup() {
      provide(helper.workspaceLeaveGuardKey, scope)
      const show = ref(true)
      return () => h('div', [show.value ? h(Content) : null])
    }
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/ws', component: Host }, { path: '/other', component: { render: () => h('div', 'other') } }]
  })
  await router.push('/ws')
  await router.isReady()
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), { global: { plugins: [router] }, attachTo: document.body })
  mounted.push(wrapper)
  await flushPromises()
  return { wrapper, request, extra }
}

describe('useWorkspaceLeaveGuard (#5740 T2)', () => {
  it('save and continue: the exit goes on only after a save that cleared the change settled', async () => {
    const helper = await loadHelper()
    stubOverlay(['save'])
    const hasChanges = ref(true)
    let saved = false
    const save = vi.fn(() => new Promise<void>((resolve) => {
      setTimeout(() => { saved = true; hasChanges.value = false; resolve() }, 20)
    }))
    const { request, extra } = await mountInScope(helper, hasChanges, save)
    expect(extra.confirmLeave).toBeTypeOf('function')

    const apply = vi.fn(() => { expect(saved).toBe(true) })
    expect(await request(apply)).toBe(true)
    expect(save).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledOnce()
  })

  it('save and continue with a save that leaves changes: stays, the content is still shown', async () => {
    const helper = await loadHelper()
    stubOverlay(['save'])
    const hasChanges = ref(true)
    const save = vi.fn(async () => {})
    const { request, wrapper } = await mountInScope(helper, hasChanges, save)

    const apply = vi.fn()
    expect(await request(apply)).toBe(false)
    expect(save).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
    expect(wrapper.find('.content').exists()).toBe(true)
  })

  it('outside a WorkspaceLayout: returns null, no error, no beforeunload listener', async () => {
    const helper = await loadHelper()
    const calls = stubOverlay([])
    let result: unknown = 'unset'
    const Lone = defineComponent({
      setup() {
        result = helper.useWorkspaceLeaveGuard({ hasChanges: ref(true), save: async () => {}, label: 'x' })
        return () => h('div')
      }
    })
    const w = mount(Lone)
    mounted.push(w)
    await nextTick()
    expect(result).toBeNull()
    expect(fireBeforeUnload()).toBe(false)
    expect(calls.opens).toBe(0)
  })

  it('a held menu-link navigation on a saved item: save and continue reaches the target, the save does not replace the URL', async () => {
    const helper = await loadHelper()
    const calls = stubOverlay(['save'])
    Object.assign(globalThis, { ref, computed, watch, onMounted, readonly })

    const router: Router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/admin/:team/workspace', component: { render: () => null } },
        { path: '/admin/:team/settings', component: { render: () => h('div', { class: 'settings' }, 'settings') } }
      ]
    })
    const replaceSpy = vi.spyOn(router, 'replace')
    vi.stubGlobal('useRoute', () => useRoute())
    vi.stubGlobal('useRouter', () => useRouter())
    vi.stubGlobal('useBreakpoints', () => ({ smaller: () => ref(false) }))

    const WorkspaceLayout = (await import('../../components/WorkspaceLayout.vue')).default
    const hasChanges = ref(false)
    let sidebarProps: any = null
    const Editor = defineComponent({
      props: { onSaveSlot: { type: Function, required: true } },
      setup(props) {
        helper.useWorkspaceLeaveGuard({
          hasChanges,
          // Like the pages editor: the save calls the slot's onSave with the existing item
          save: async () => { props.onSaveSlot({ id: 'p1' }); hasChanges.value = false },
          label: 'Home'
        })
        return () => h('div', { class: 'editor' })
      }
    })
    const stubs = {
      UDashboardPanel: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
      UDashboardNavbar: defineComponent({ setup: (_, { slots }) => () => h('div', [slots.leading?.(), slots.right?.()]) }),
      ClientOnly: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
      UDashboardSidebarCollapse: true,
      UIcon: true,
      UButton: true,
      USlideover: true
    }
    const Page = defineComponent({
      setup: () => () => h(WorkspaceLayout as any, null, {
        sidebar: (p: any) => {
          sidebarProps = p
          return h('div', 'list')
        },
        content: (p: any) => h(Editor, { key: p.sessionKey, onSaveSlot: p.onSave })
      })
    })
    router.addRoute({ path: '/admin/:team/ws', component: Page })
    await router.push('/admin/a/ws')
    await router.isReady()
    const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
      global: { plugins: [router], stubs, mocks: { $t: (k: string) => k } },
      attachTo: document.body
    })
    mounted.push(wrapper)
    await flushPromises()

    expect(await sidebarProps.onSelect('p1')).toBe(true)
    await flushPromises()
    expect(wrapper.find('.editor').exists()).toBe(true)

    hasChanges.value = true
    await nextTick()
    replaceSpy.mockClear()

    const failure = await router.push('/admin/a/settings')
    await flushPromises()
    expect(calls.opens).toBe(1)
    expect(hasChanges.value).toBe(false)
    expect(failure).toBeUndefined()
    expect(router.currentRoute.value.path).toBe('/admin/a/settings')
    expect(replaceSpy).not.toHaveBeenCalled()
  })
})
