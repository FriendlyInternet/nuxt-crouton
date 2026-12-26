/**
 * WorkspaceLayout — saving a new item starts a fresh editing session (#5463).
 *
 * The pages editor is keyed on the content slot's `sessionKey` and fixes its
 * live room when it mounts. Saving a new page used to switch to edit mode with
 * the new id but keep the same `sessionKey`, so the editor never remounted,
 * never joined the saved page's room and spun forever. Saving an existing item
 * must keep the session (no remount); a save with no id changes nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, computed, watch, onMounted, onBeforeUnmount, readonly, nextTick, defineComponent, h, inject } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { workspaceLeaveGuardKey } from '../../app/utils/workspace-leave-guard'

vi.mock('@vueuse/core', () => ({ breakpointsTailwind: {}, onKeyStroke: () => {} }))

const routerReplace = vi.fn()
const isMobile = ref(false)

Object.assign(globalThis, {
  ref,
  computed,
  watch,
  onMounted,
  readonly,
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: routerReplace }),
  useBreakpoints: () => ({ smaller: () => isMobile }),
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

/*
 * #5740 T1 — the layout asks the content's leave guards before the shown item changes.
 * The content stub injects `workspaceLeaveGuardKey` and adds a scripted guard.
 */
interface Guard { answer: boolean | Promise<boolean>, calls: number }

function makeGuard(answer: boolean | Promise<boolean> = true): Guard {
  return { answer, calls: 0 }
}

/** Content that registers `guard` (when given) while mounted and copies `defaultParentId` at setup. */
const GuardedContent = defineComponent({
  props: { guard: { type: Object, default: null }, defaultParentId: { type: String, default: null } },
  setup(props) {
    const parentAtSetup = props.defaultParentId
    const scope = inject(workspaceLeaveGuardKey, null)
    if (scope && props.guard) {
      const g = props.guard as Guard
      const off = scope.add({ confirmLeave: () => { g.calls++; return Promise.resolve(g.answer) } })
      onBeforeUnmount(off)
    }
    return () => h('div', { class: 'content', 'data-parent': parentAtSetup ?? '' }, 'content')
  },
})

function gatedStubs(slideover: { last: any }) {
  return {
    UDashboardPanel: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
    UDashboardNavbar: defineComponent({
      setup: (_, { slots }) => () => h('div', [slots.leading?.(), slots.right?.()]),
    }),
    ClientOnly: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
    UDashboardSidebarCollapse: true,
    UIcon: true,
    UButton: true,
    // Records the v-model:open binding so a test can dismiss it like a swipe
    USlideover: defineComponent({
      name: 'USlideoverStub',
      props: { open: Boolean },
      emits: ['update:open'],
      setup(props, { emit }) {
        slideover.last = { props, close: () => emit('update:open', false) }
        return () => h('div', { class: 'slideover', 'data-open': String(props.open) })
      },
    }),
  }
}

// Unmounted after each gated test, so an old layout never reacts to the shared isMobile
let gatedMounted: any[] = []

function mountGated(opts: { guards?: Guard[] | { value: Guard[] }, modelValue?: string | null, parent?: { value: string | null } } = {}) {
  const list = Array.isArray(opts.guards) ? { value: opts.guards } : opts.guards
  const guardList = (): Array<Guard | null> => list?.value ?? [null]
  const parentFor = (mode: string) => (mode === 'create' ? opts.parent?.value ?? null : null)
  const state: { content: any, sidebar: any } = { content: null, sidebar: null }
  const slideover: { last: any } = { last: null }
  const wrapper = mount(WorkspaceLayout, {
    props: { modelValue: opts.modelValue ?? null },
    slots: {
      sidebar: (props: any) => {
        state.sidebar = props
        return h('div', 'list')
      },
      content: (props: any) => {
        state.content = props
        const defaultParentId = parentFor(props.mode)
        return guardList().map((guard, i) => h(GuardedContent, { key: `${props.sessionKey}-${i}`, guard, defaultParentId }))
      },
    },
    global: { stubs: gatedStubs(slideover), mocks: { $t: (k: string) => k } },
  })
  gatedMounted.push(wrapper)
  return { wrapper: wrapper as any, state, slideover }
}

/** Mount with `guards` and open p1 (no guard asked yet: nothing registered before the first item). */
async function openFirst(guards: Guard[]) {
  const m = mountGated({ guards })
  expect(await m.wrapper.vm.select('p1')).toBe(true)
  await flushPromises()
  for (const g of guards) g.calls = 0
  routerReplace.mockClear()
  return m
}

describe('WorkspaceLayout leave gate (#5740 T1)', () => {
  beforeEach(() => {
    routerReplace.mockClear()
    isMobile.value = false
  })

  afterEach(() => {
    for (const w of gatedMounted) w.unmount()
    gatedMounted = []
  })

  it('no guard: select, create, close and a v-model change act at once, as today', async () => {
    const { wrapper, state } = mountGated()

    const selected = wrapper.vm.select('p1')
    expect(wrapper.vm.selectedId).toBe('p1')
    expect(await selected).toBe(true)

    const created = wrapper.vm.create()
    expect(wrapper.vm.mode).toBe('create')
    expect(await created).toBe(true)

    await wrapper.vm.select('p2')
    await nextTick()
    const closed = state.content.onClose()
    expect(wrapper.vm.selectedId).toBe(null)
    expect(wrapper.vm.mode).toBe('view')
    expect(await closed).toBe(true)

    await wrapper.setProps({ modelValue: 'p3' })
    expect(wrapper.vm.selectedId).toBe('p3')
    expect(wrapper.vm.mode).toBe('edit')
  })

  it('guard says yes on select: the other item is shown', async () => {
    const g = makeGuard(true)
    const { wrapper } = await openFirst([g])

    expect(await wrapper.vm.select('p2')).toBe(true)
    expect(g.calls).toBe(1)
    expect(wrapper.vm.selectedId).toBe('p2')
  })

  it('guard says no on select: the first item stays, the old id is put back, the URL is not touched', async () => {
    const g = makeGuard(false)
    const { wrapper, state } = await openFirst([g])

    expect(await wrapper.vm.select('p2')).toBe(false)
    await flushPromises()
    expect(g.calls).toBe(1)
    expect(wrapper.vm.selectedId).toBe('p1')
    expect(state.content.selectedId).toBe('p1')
    expect(routerReplace).not.toHaveBeenCalled()

    // A parent v-model change (the list writes it) is refused and emitted back
    await wrapper.setProps({ modelValue: 'p2' })
    await flushPromises()
    expect(wrapper.vm.selectedId).toBe('p1')
    const emitted = wrapper.emitted('update:modelValue') as Array<[string | null]>
    expect(emitted[emitted.length - 1]).toEqual(['p1'])
    expect(routerReplace).not.toHaveBeenCalled()
  })

  it('guard says no on create, close and the slide-over dismissal: nothing changes, each resolves false', async () => {
    isMobile.value = true
    const g = makeGuard(false)
    const { wrapper, state, slideover } = await openFirst([g])

    expect(await wrapper.vm.create()).toBe(false)
    expect(wrapper.vm.mode).toBe('edit')
    expect(wrapper.vm.selectedId).toBe('p1')

    expect(await state.content.onClose()).toBe(false)
    expect(wrapper.vm.selectedId).toBe('p1')

    // This layout's own slide-over (an earlier test's layout may share the stub)
    expect(slideover.last).not.toBeNull()
    const sheet = wrapper.find('.slideover')
    expect(sheet.attributes('data-open')).toBe('true')
    wrapper.findComponent({ name: 'USlideoverStub' }).vm.$emit('update:open', false)
    await flushPromises()
    expect(g.calls).toBeGreaterThanOrEqual(3)
    expect(wrapper.vm.selectedId).toBe('p1')
    expect(wrapper.find('.slideover').attributes('data-open')).toBe('true')
    expect(routerReplace).not.toHaveBeenCalled()
  })

  it('two contents, one with changes: it is asked; unmounting one keeps the other guard', async () => {
    const clean = makeGuard(true)
    const dirty = makeGuard(false)
    const { wrapper } = await openFirst([clean, dirty])

    expect(await wrapper.vm.select('p2')).toBe(false)
    expect(dirty.calls).toBe(1)
    expect(wrapper.vm.selectedId).toBe('p1')

    // Unmount the clean content only: the dirty one still guards
    const list = ref<Guard[]>([dirty, clean])
    const m2 = mountGated({ guards: list })
    await m2.wrapper.vm.select('p1')
    await flushPromises()
    expect(m2.wrapper.findAllComponents(GuardedContent)).toHaveLength(2)
    list.value = [dirty]
    await m2.wrapper.vm.$forceUpdate()
    await flushPromises()
    expect(m2.wrapper.findAllComponents(GuardedContent)).toHaveLength(1)
    dirty.calls = 0
    clean.calls = 0
    expect(await m2.wrapper.vm.select('p2')).toBe(false)
    expect(dirty.calls).toBe(1)
    expect(clean.calls).toBe(0)
  })

  it('the parent value set before create() is what the new content reads at setup', async () => {
    const g = makeGuard(true)
    const parent = { value: null as string | null }
    const m = mountGated({ guards: [g], parent })
    await m.wrapper.vm.select('p1')
    await flushPromises()

    parent.value = 'parent-7'
    expect(await m.wrapper.vm.create()).toBe(true)
    await flushPromises()
    expect(g.calls).toBe(1)
    expect(m.wrapper.find('.content').attributes('data-parent')).toBe('parent-7')
  })

  it('a second exit while the first question is open asks the guards once', async () => {
    let answer!: (v: boolean) => void
    const g = makeGuard(new Promise<boolean>((r) => { answer = r }))
    const { wrapper } = await openFirst([g])

    const first = wrapper.vm.select('p2')
    const second = wrapper.vm.create()
    expect(await second).toBe(false)
    answer(true)
    expect(await first).toBe(true)
    expect(g.calls).toBe(1)
    expect(wrapper.vm.selectedId).toBe('p2')
    expect(wrapper.vm.mode).toBe('edit')
  })
})
