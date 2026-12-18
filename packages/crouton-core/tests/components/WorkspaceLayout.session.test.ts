/**
 * WorkspaceLayout — saving a new item starts a fresh editing session (#5463).
 *
 * The pages editor is keyed on the content slot's `sessionKey` and fixes its
 * live room when it mounts. Saving a new page used to switch to edit mode with
 * the new id but keep the same `sessionKey`, so the editor never remounted,
 * never joined the saved page's room and spun forever. Saving an existing item
 * must keep the session (no remount); a save with no id changes nothing.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref, computed, watch, onMounted, readonly, nextTick, defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

vi.mock('@vueuse/core', () => ({ breakpointsTailwind: {}, onKeyStroke: () => {} }))

Object.assign(globalThis, {
  ref,
  computed,
  watch,
  onMounted,
  readonly,
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: () => {} }),
  useBreakpoints: () => ({ smaller: () => ref(false) }),
})

const WorkspaceLayout = (await import('../../app/components/WorkspaceLayout.vue')).default

interface ContentProps {
  selectedId: string | null
  mode: 'view' | 'create' | 'edit'
  sessionKey: number
  onSave: (item?: any) => void
}

function mountLayout() {
  const state: { last: ContentProps | null } = { last: null }
  const wrapper = mount(WorkspaceLayout, {
    slots: {
      content: (props: ContentProps) => {
        state.last = props
        return h('div', 'content')
      },
    },
    global: {
      stubs: {
        UDashboardPanel: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
        UDashboardNavbar: defineComponent({
          setup: (_, { slots }) => () => h('div', [slots.leading?.(), slots.right?.()]),
        }),
        ClientOnly: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
        UDashboardSidebarCollapse: true,
        UIcon: true,
        UButton: true,
        USlideover: true,
      },
      mocks: { $t: (k: string) => k },
    },
  })
  return { wrapper: wrapper as any, state }
}

describe('WorkspaceLayout sessionKey on save (#5463)', () => {
  // covers: T1
  it('saving a new item starts a new session', async () => {
    const { wrapper, state } = mountLayout()
    wrapper.vm.create()
    await nextTick()
    const before = state.last!.sessionKey
    expect(state.last!.mode).toBe('create')

    state.last!.onSave({ id: 'p1' })
    await nextTick()

    expect(state.last!.sessionKey).toBeGreaterThan(before)
    expect(state.last!.selectedId).toBe('p1')
    expect(state.last!.mode).toBe('edit')
  })

  // covers: T1
  it('saving an existing item keeps the session', async () => {
    const { wrapper, state } = mountLayout()
    wrapper.vm.select('p0')
    await nextTick()
    const before = state.last!.sessionKey

    state.last!.onSave({ id: 'p0' })
    await nextTick()

    expect(state.last!.sessionKey).toBe(before)
    expect(state.last!.mode).toBe('edit')
  })

  // covers: T1
  it('a save with no id changes nothing', async () => {
    const { wrapper, state } = mountLayout()
    wrapper.vm.create()
    await nextTick()
    const before = state.last!.sessionKey

    state.last!.onSave(undefined)
    await nextTick()

    expect(state.last!.sessionKey).toBe(before)
    expect(state.last!.mode).toBe('create')
  })
})
