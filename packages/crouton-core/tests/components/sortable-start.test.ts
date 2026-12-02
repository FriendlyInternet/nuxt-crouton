/**
 * Drag-to-reorder starts only on an element that exists (#4643).
 *
 * Rule: a tree or list that offers drag-to-reorder creates its drag handler
 * only on an element that exists, recreates it when that element is replaced,
 * and a failed start is an error the user notices — not a silent console.warn.
 *
 * Goes through the real TreeView / TreeNode SFCs and the real useSortableOn.
 * `sortablejs` is faked so the library load can be held open (to remove the
 * list "while the library is still loading"); the fake throws exactly like the
 * real constructor when handed something that isn't an HTMLElement.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, watchEffect } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

const ctor = vi.fn()
const destroySpy = vi.fn()
const notifyError = vi.fn()
let throwOnValid = false

class FakeSortable {
  destroy = destroySpy
  constructor(el: unknown, opts: unknown) {
    if (!(el instanceof HTMLElement)) {
      throw new TypeError(`Sortable: \`el\` must be an HTMLElement, not ${Object.prototype.toString.call(el)}`)
    }
    if (throwOnValid) throw new Error('boom')
    ctor(el, opts)
  }
}

// A held-open import: `release()` lets `await import('sortablejs')` resolve.
let release: () => void = () => {}
function holdImport(held: boolean) {
  const gate = held ? new Promise<void>((r) => { release = r }) : Promise.resolve()
  vi.doMock('sortablejs', async () => {
    await gate
    return { default: FakeSortable }
  })
}

const stateStore: Record<string, any> = {}
vi.stubGlobal('ref', ref)
vi.stubGlobal('readonly', (val: any) => val)
vi.stubGlobal('watchEffect', watchEffect)
vi.stubGlobal('useState', (key: string, init: () => any) => {
  if (!stateStore[key]) stateStore[key] = ref(init())
  return stateStore[key]
})
vi.stubGlobal('useCrouton', () => ({ open: vi.fn() }))
vi.stubGlobal('useNotify', () => ({ error: notifyError }))
vi.stubGlobal('useT', () => ({
  t: (k: string) => k
}))

async function loadSfcs() {
  const { useTreeDrag } = await import('../../app/composables/useTreeDrag')
  const { useTreeItemState } = await import('../../app/composables/useTreeItemState')
  vi.stubGlobal('useTreeDrag', useTreeDrag)
  vi.stubGlobal('useTreeItemState', useTreeItemState)
  const TreeView = (await import('../../app/components/TreeView.vue')).default
  const TreeNode = (await import('../../app/components/TreeNode.vue')).default
  return { TreeView, TreeNode, useTreeDrag }
}

const stubs = {
  ClientOnly: { template: '<div><slot /></div>' },
  CroutonTreeNode: true,
  UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
  UIcon: true,
  UBadge: true,
  UDropdownMenu: true
}

const page = (id: string) => ({ id, name: id, parentId: null, order: 0 })
const treeProps = (items: any[]) => ({ items, collection: 'pages', hierarchy: { enabled: true } })

let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.resetModules()
  ctor.mockReset()
  destroySpy.mockReset()
  notifyError.mockReset()
  throwOnValid = false
  Object.keys(stateStore).forEach(key => delete stateStore[key])
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.doUnmock('sortablejs')
  warn.mockRestore()
  error.mockRestore()
  document.body.innerHTML = ''
})

function sortableWarnings() {
  return warn.mock.calls.filter(c => String(c[0]).includes('Sortable'))
}

describe('TreeView drag start', () => {
  // covers: T1
  it('a tree that mounts empty and fills later gets exactly one drag instance on its root list', async () => {
    holdImport(false)
    const { TreeView } = await loadSfcs()
    const w = mount(TreeView as any, { props: treeProps([]), global: { stubs }, attachTo: document.body })
    await flushPromises()
    expect(ctor).toHaveBeenCalledTimes(0)

    await w.setProps({ items: [page('a'), page('b')] })
    await flushPromises()

    expect(ctor).toHaveBeenCalledTimes(1)
    const el = ctor.mock.calls[0]![0] as HTMLElement
    expect(el.dataset.parentId).toBe('')
    expect(el).toBe(w.find('[data-parent-id=""]').element)
    expect(sortableWarnings()).toHaveLength(0)
    w.unmount()
  })

  // covers: T2
  it('removing the list while the drag library loads builds nothing and logs nothing', async () => {
    holdImport(true)
    const { TreeView } = await loadSfcs()
    const w = mount(TreeView as any, { props: treeProps([page('a')]), global: { stubs }, attachTo: document.body })
    await flushPromises()

    await w.setProps({ items: [] })
    await flushPromises()
    release()
    await flushPromises()
    await flushPromises()

    expect(ctor).toHaveBeenCalledTimes(0)
    expect(sortableWarnings()).toHaveLength(0)
    expect(error).not.toHaveBeenCalled()
    expect(notifyError).not.toHaveBeenCalled()
    w.unmount()
  })

  // covers: T3
  it('a replaced list element gets its old instance destroyed and a new one built', async () => {
    holdImport(false)
    const { TreeView } = await loadSfcs()
    const w = mount(TreeView as any, { props: treeProps([page('a')]), global: { stubs }, attachTo: document.body })
    await flushPromises()
    expect(ctor).toHaveBeenCalledTimes(1)
    const first = ctor.mock.calls[0]![0]

    await w.setProps({ items: [] })
    await flushPromises()
    await w.setProps({ items: [page('a'), page('b')] })
    await flushPromises()

    expect(destroySpy).toHaveBeenCalledTimes(1)
    expect(ctor).toHaveBeenCalledTimes(2)
    const second = ctor.mock.calls[1]![0]
    expect(second).not.toBe(first)
    expect(second).toBe(w.find('[data-parent-id=""]').element)
    w.unmount()
  })

  // covers: T4
  it('a real start failure on a valid element is shown to the user', async () => {
    holdImport(false)
    throwOnValid = true
    const { TreeView } = await loadSfcs()
    const w = mount(TreeView as any, { props: treeProps([page('a')]), global: { stubs }, attachTo: document.body })
    await flushPromises()
    await flushPromises()

    expect(notifyError).toHaveBeenCalledTimes(1)
    expect(notifyError).toHaveBeenCalledWith('tree.dragUnavailable')
    expect(error).toHaveBeenCalled()
    w.unmount()
  })
})

describe('TreeNode drag start', () => {
  // covers: T5
  it('collapsing an open node while the drag library loads builds nothing and logs nothing', async () => {
    holdImport(true)
    const { TreeNode, useTreeDrag } = await loadSfcs()
    const item = { id: 'p1', name: 'About', children: [{ id: 'c1', name: 'Team' }] }
    const w = mount(TreeNode as any, { props: { item, collection: 'pages' }, global: { stubs }, attachTo: document.body })
    await flushPromises()
    expect(w.find('.tree-children').exists()).toBe(true)

    useTreeDrag().setExpanded('p1', false)
    await flushPromises()
    expect(w.find('.tree-children').exists()).toBe(false)

    release()
    await flushPromises()
    await flushPromises()

    expect(ctor).toHaveBeenCalledTimes(0)
    expect(sortableWarnings()).toHaveLength(0)
    expect(notifyError).not.toHaveBeenCalled()
    w.unmount()
  })
})
