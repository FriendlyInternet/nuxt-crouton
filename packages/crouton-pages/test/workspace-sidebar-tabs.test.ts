// @vitest-environment happy-dom
/**
 * P2 (#5060) — the pages workspace's left column: Pages · Blocks tabs at `lg`+, the page tree
 * kept mounted when hidden; below `lg` just the tree, as the wrapper's LAST element so the
 * pill-space hand-on reaches its list (#4571). Mounts the real SidebarTabs.vue; `useBreakpoints`
 * is stubbed (the viewport). The CSS rule itself is checked by e2e/pill-space.smoke.spec.ts T6 —
 * this checks the mechanism it relies on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref } from 'vue'

const smallerThanLg = ref(false)
vi.mock('@vueuse/core', () => ({
  breakpointsTailwind: { lg: 1024 },
  useBreakpoints: () => ({ smaller: (_bp: string) => computed(() => smallerThanLg.value) })
}))

// #5091 — the layout inserter (real behaviour in crouton-layout's useActiveLayoutInserter.test.ts)
const layoutActive = ref(false)
vi.mock('@fyit/crouton-layout/app/composables/useActiveLayoutInserter', () => ({
  useActiveLayoutInserter: () => ({ active: layoutActive })
}))

const SidebarTabs = (await import('../app/components/Workspace/SidebarTabs.vue')).default

const ClientOnly = defineComponent({ name: 'ClientOnly', setup: (_p, { slots }) => () => slots.default?.() })
const CroutonTabs = defineComponent({
  name: 'CroutonTabs',
  props: { modelValue: { type: [String, Number], default: undefined }, items: { type: Array, required: true }, bar: { type: Boolean, default: true } },
  emits: ['update:modelValue'],
  setup(p, { emit }) {
    return () => h('div', { 'data-tabs': '' }, (p.items as { label: string, value: string }[]).map(i =>
      h('button', { 'data-tab': i.value, 'onClick': () => emit('update:modelValue', i.value) }, i.label)))
  }
})
const CroutonPagesWorkspaceBlocksPanel = defineComponent({
  name: 'CroutonPagesWorkspaceBlocksPanel',
  setup: () => () => h('div', { 'data-blocks-panel': '' })
})
const treeMounts = vi.fn()
const CroutonPagesWorkspaceSidebar = defineComponent({
  name: 'CroutonPagesWorkspaceSidebar',
  props: { modelValue: { type: String, default: null } },
  emits: ['update:modelValue', 'select', 'create'],
  setup(_p, { emit }) {
    treeMounts()
    return () => h('div', { 'data-tree': '' }, [
      h('div', { class: 'flex-1 overflow-auto', 'data-tree-list': '' }),
      h('button', { 'data-tree-create': '', 'onClick': () => emit('create', 'parent-1') })
    ])
  }
})

beforeEach(() => {
  smallerThanLg.value = false
  layoutActive.value = false
  treeMounts.mockClear()
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
})

function mountTabs(props: Record<string, unknown> = {}) {
  return mount(SidebarTabs, {
    props,
    attachTo: document.body,
    global: { components: { ClientOnly, CroutonTabs, CroutonPagesWorkspaceBlocksPanel, CroutonPagesWorkspaceSidebar } }
  })
}

describe('P2 CroutonPagesWorkspaceSidebarTabs', () => {
  it('at lg the Pages · Blocks tabs render (bare, no sub-bar) with the page tree showing', () => {
    const wrapper = mountTabs()
    const tabs = wrapper.findComponent(CroutonTabs)
    expect(tabs.exists()).toBe(true)
    expect(tabs.props('bar')).toBe(false)
    expect(tabs.props('items')).toEqual([
      { label: 'pages.title', value: 'pages' },
      { label: 'pages.workspace.blocksPanel.tab', value: 'blocks' }
    ])
    expect((wrapper.find('[data-tree]').element as HTMLElement).style.display).toBe('')
    expect((wrapper.find('[data-blocks-panel]').element as HTMLElement).style.display).toBe('none')
  })

  it('choosing Blocks hides the tree without unmounting it, and Pages brings it back', async () => {
    const wrapper = mountTabs()
    await wrapper.find('[data-tab="blocks"]').trigger('click')
    await nextTick()
    const tree = wrapper.find('[data-tree]').element as HTMLElement
    expect(tree.isConnected).toBe(true)
    expect(tree.style.display).toBe('none')
    expect((wrapper.find('[data-blocks-panel]').element as HTMLElement).style.display).toBe('')

    await wrapper.find('[data-tab="pages"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-tree]').element).toBe(tree)
    expect(tree.style.display).toBe('')
    expect(treeMounts).toHaveBeenCalledTimes(1)
  })

  it('below lg: no tabs, no panel, the tree shows and is the wrapper\'s last element', () => {
    smallerThanLg.value = true
    const wrapper = mountTabs()
    expect(wrapper.findComponent(CroutonTabs).exists()).toBe(false)
    expect(wrapper.find('[data-blocks-panel]').exists()).toBe(false)
    const tree = wrapper.find('[data-tree]').element as HTMLElement
    expect(tree.style.display).toBe('')
    expect(wrapper.element.lastElementChild).toBe(tree)
  })

  it('at lg the tree is also the wrapper\'s last element', () => {
    const wrapper = mountTabs()
    expect(wrapper.element.lastElementChild).toBe(wrapper.find('[data-tree]').element)
  })

  it('the wrapper hands the pill space on one level (#4571)', () => {
    const cls = mountTabs().element.getAttribute('class')!.split(/\s+/)
    expect(cls).toContain('[&>:last-child]:!pb-0')
    expect(cls).toContain('[&>:last-child>:last-child]:pb-[var(--crouton-pill-space,0px)]')
  })

  it('#5091 — when a layout block becomes active, the Blocks tab is shown', async () => {
    const wrapper = mountTabs()
    const panel = () => wrapper.find('[data-blocks-panel]').element as HTMLElement
    expect(panel().style.display).toBe('none')
    layoutActive.value = true
    await nextTick()
    expect(panel().style.display).toBe('')
    expect((wrapper.find('[data-tree]').element as HTMLElement).style.display).toBe('none')
  })

  it('passes the selection and the tree\'s events through', async () => {
    const wrapper = mountTabs({ modelValue: 'page-7' })
    const tree = wrapper.findComponent(CroutonPagesWorkspaceSidebar)
    expect(tree.props('modelValue')).toBe('page-7')
    tree.vm.$emit('update:modelValue', 'page-8')
    tree.vm.$emit('select', { id: 'page-8' })
    await wrapper.find('[data-tree-create]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['page-8'])
    expect(wrapper.emitted('select')?.at(-1)).toEqual([{ id: 'page-8' }])
    expect(wrapper.emitted('create')?.at(-1)).toEqual(['parent-1'])
  })
})
