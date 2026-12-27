/**
 * useRecordFormGuard — a form inside Form.vue's modal / side panel registers its leave guard
 * with the scope Form.vue provides (#5911).
 *
 * Mounts a host component that calls the real composable inside a real `recordFormGuardKey`
 * scope (a provider component), so `inject`, `onMounted` / `onUnmounted` and the real
 * `useLeaveGuard` run. `useOverlay` is a scripted stand-in (as in useLeaveGuard.test.ts).
 * The guard keeps its overlay handle in a module variable, so every test loads fresh modules.
 *
 * Run: pnpm --filter @fyit/crouton-core exec vitest run app/composables/__tests__/useRecordFormGuard.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, provide, ref, type Ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import type { RecordFormGuard, RecordFormGuardScope } from '../../utils/record-form-guard'

type LeaveAnswer = 'save' | 'discard' | 'stay'
type Api = { register: () => void, unregister: () => void }

beforeEach(() => {
  vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

function stubOverlay(answers: LeaveAnswer[]) {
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

interface HostOptions {
  hasChanges: Ref<boolean>
  save?: () => Promise<unknown>
  auto?: boolean
  /** false: mount without a scope */
  scoped?: boolean
}

async function mountHost(o: HostOptions) {
  vi.resetModules()
  const { useRecordFormGuard } = await import('../useRecordFormGuard')
  const { recordFormGuardKey } = await import('../../utils/record-form-guard')

  const registered: { current: RecordFormGuard | null, calls: Array<RecordFormGuard | null> } = { current: null, calls: [] }
  const scope: RecordFormGuardScope = {
    label: () => 'Edit picture',
    register: (guard) => {
      registered.calls.push(guard)
      registered.current = guard
    }
  }
  let api!: Api

  const Host = defineComponent({
    setup() {
      api = useRecordFormGuard({
        hasChanges: o.hasChanges,
        save: o.save ?? (async () => {}),
        ...(o.auto === undefined ? {} : { auto: o.auto })
      })
      return () => h('div')
    }
  })
  const Scope = defineComponent({
    setup() {
      if (o.scoped !== false) provide(recordFormGuardKey, scope)
      return () => h(Host)
    }
  })

  const wrapper = mount(Scope, { attachTo: document.body })
  return { wrapper, registered, api: () => api }
}

describe('useRecordFormGuard', () => {
  it('with changes: the registered guard asks, and "save" awaits save', async () => {
    const calls = stubOverlay(['save'])
    const hasChanges = ref(true)
    let saved = false
    const save = vi.fn(async () => {
      await new Promise(r => setTimeout(r, 5))
      saved = true
      hasChanges.value = false
    })
    const { wrapper, registered } = await mountHost({ hasChanges, save })

    expect(registered.current).not.toBeNull()
    const result = await registered.current!.confirmLeave()
    expect(calls.opens).toBe(1)
    expect(calls.labels).toEqual(['Edit picture'])
    expect(save).toHaveBeenCalledTimes(1)
    expect(saved).toBe(true)
    expect(result).toBe(true)
    wrapper.unmount()
  })

  it('without changes: resolves true and never opens the dialog', async () => {
    const calls = stubOverlay([])
    const { wrapper, registered } = await mountHost({ hasChanges: ref(false) })

    await expect(registered.current!.confirmLeave()).resolves.toBe(true)
    expect(calls.opens).toBe(0)
    wrapper.unmount()
  })

  it('auto (default): registered after mount, register(null) after unmount', async () => {
    stubOverlay([])
    const { wrapper, registered } = await mountHost({ hasChanges: ref(false) })

    expect(registered.calls).toHaveLength(1)
    expect(registered.current).not.toBeNull()
    wrapper.unmount()
    await flushPromises()
    expect(registered.calls).toHaveLength(2)
    expect(registered.calls[1]).toBeNull()
  })

  it('auto: false: nothing registered until register(), unregister() removes it', async () => {
    stubOverlay([])
    const { wrapper, registered, api } = await mountHost({ hasChanges: ref(false), auto: false })

    expect(registered.calls).toHaveLength(0)
    api().register()
    expect(registered.current).not.toBeNull()
    api().unregister()
    expect(registered.current).toBeNull()
    const count = registered.calls.length
    wrapper.unmount()
    await flushPromises()
    // Unmount does not unregister by itself in manual mode
    expect(registered.calls).toHaveLength(count)
  })

  it('no scope: registers nothing, and both functions are harmless no-ops', async () => {
    stubOverlay([])
    const addSpy = vi.spyOn(window, 'addEventListener')
    const { wrapper, registered, api } = await mountHost({ hasChanges: ref(true), scoped: false })

    expect(registered.calls).toHaveLength(0)
    expect(() => api().register()).not.toThrow()
    expect(() => api().unregister()).not.toThrow()
    expect(registered.calls).toHaveLength(0)
    // No useLeaveGuard → no beforeunload listener even with changes
    expect(addSpy.mock.calls.some(([type]) => String(type) === 'beforeunload')).toBe(false)
    addSpy.mockRestore()
    wrapper.unmount()
  })
})
