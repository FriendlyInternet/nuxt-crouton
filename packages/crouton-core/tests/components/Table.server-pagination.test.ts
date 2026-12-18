import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, defineComponent, h, ref, computed, watch, toRef, useTemplateRef } from 'vue'

// Rule (#5464): with server paging, the caller owns page, page size and total.
// The table shows what `paginationData` says and emits `update:page` /
// `update:pageCount` — it never fetches or writes global pagination state.
// Without server paging, the table pages its own rows as before.

const setPagination = vi.fn()
const refreshLists = vi.fn()

// The SFCs rely on Nuxt auto-imports
Object.assign(globalThis, {
  ref,
  computed,
  watch,
  toRef,
  useTemplateRef,
  useT: () => ({ t: (k: string) => k, tString: (k: string) => k }),
  useCrouton: () => ({ open() {}, setPagination, getPagination: () => ({}) }),
  useCollectionCacheKeys: () => ({ refreshLists }),
  useTreeMutation: () => ({}),
  useCollectionMutation: () => ({}),
  useCollections: () => ({ getConfig: () => undefined }),
  useFormatCollections: () => ({ toPascalCase: (s: string) => s.charAt(0).toUpperCase() + s.slice(1) }),
  getVariant: (v: string) => v
})

const CroutonTablePagination = defineComponent({
  name: 'CroutonTablePagination',
  props: ['page', 'pageCount', 'totalItems', 'loading'],
  emits: ['update:page', 'update:pageCount'],
  setup() {
    return () => h('div', { class: 'pager-stub' })
  }
})

const UTable = defineComponent({
  name: 'UTable',
  inheritAttrs: false,
  props: ['data', 'columns', 'ui', 'rowSelection', 'sort', 'columnVisibility'],
  setup() {
    return () => h('div', { class: 'utable-stub' })
  }
})

const CroutonTableActions = defineComponent({
  name: 'CroutonTableActions',
  inheritAttrs: false,
  props: ['selectedRows', 'collection', 'table'],
  setup() {
    return () => h('div')
  }
})

const tableStubs = {
  UTable,
  CroutonTableActions,
  CroutonTablePagination,
  CroutonTableSearch: true,
  UIcon: true
}

const serverRows = Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), title: `Row ${i + 1}` }))
const clientRows = Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1), title: `Row ${i + 1}` }))

function pageData(overrides: Record<string, unknown> = {}) {
  return { currentPage: 1, pageSize: 10, totalItems: 30, totalPages: 3, ...overrides }
}

async function mountTable(props: Record<string, unknown>) {
  const Table = (await import('../../app/components/Table.vue')).default
  const w = mount(Table, {
    props: { collection: 'items', ...props },
    global: { stubs: tableStubs }
  })
  await nextTick()
  return w
}

beforeEach(() => {
  setPagination.mockClear()
  refreshLists.mockClear()
})

describe('Table server pagination is controlled by the caller', () => {
  // covers: T1
  it('emits update:page and does not fetch or write global state', async () => {
    const w = await mountTable({ rows: serverRows, serverPagination: true, paginationData: pageData() })
    w.findComponent(CroutonTablePagination).vm.$emit('update:page', 2)
    await nextTick()
    await nextTick()
    expect(w.emitted('update:page')).toEqual([[2]])
    expect(setPagination).not.toHaveBeenCalled()
    expect(refreshLists).not.toHaveBeenCalled()
  })

  // covers: T2
  it('emits update:pageCount when the page size changes', async () => {
    const w = await mountTable({ rows: serverRows, serverPagination: true, paginationData: pageData() })
    w.findComponent(CroutonTablePagination).vm.$emit('update:pageCount', 20)
    await nextTick()
    expect(w.emitted('update:pageCount')).toEqual([[20]])
  })

  // covers: T4
  it('shows the page the caller sends after a re-render', async () => {
    const w = await mountTable({ rows: serverRows, serverPagination: true, paginationData: pageData() })
    expect(w.findComponent(CroutonTablePagination).props('page')).toBe(1)
    await w.setProps({ paginationData: pageData({ currentPage: 2 }) })
    expect(w.findComponent(CroutonTablePagination).props('page')).toBe(2)
  })

  // covers: T6
  it('shows the total the caller sends after a re-render', async () => {
    const w = await mountTable({ rows: serverRows, serverPagination: true, paginationData: pageData() })
    expect(w.findComponent(CroutonTablePagination).props('totalItems')).toBe(30)
    await w.setProps({ paginationData: pageData({ currentPage: 3, totalItems: 55 }) })
    expect(w.findComponent(CroutonTablePagination).props('totalItems')).toBe(55)
  })

  // covers: T5
  it('without server paging, pages its own rows and emits nothing', async () => {
    const w = await mountTable({ rows: clientRows })
    w.findComponent(CroutonTablePagination).vm.$emit('update:page', 2)
    await nextTick()
    const data = w.findComponent(UTable).props('data') as Array<{ id: string }>
    expect(data.map(r => r.id)).toEqual(['11', '12', '13', '14', '15', '16', '17', '18', '19', '20'])
    expect(w.emitted('update:page')).toBeUndefined()
    expect(w.emitted('update:pageCount')).toBeUndefined()
  })
})

describe('CroutonCollection forwards paging from the table layout', () => {
  // covers: T3
  it('re-emits update:page from the table branch', async () => {
    const CroutonTable = defineComponent({
      name: 'CroutonTable',
      emits: ['update:page', 'update:pageCount'],
      setup() {
        return () => h('div', { class: 'table-stub' })
      }
    })
    const Collection = (await import('../../app/components/Collection.vue')).default
    const w = mount(Collection, {
      props: { layout: 'table', collection: 'items', rows: serverRows, stateless: true, serverPagination: true, paginationData: pageData() },
      global: {
        stubs: {
          CroutonTable,
          CroutonTree: true,
          CroutonKanban: true,
          UButton: true,
          UDashboardPanel: true,
          CroutonTableHeader: true,
          CroutonTablePagination: true
        }
      }
    })
    await nextTick()
    w.findComponent(CroutonTable).vm.$emit('update:page', 2)
    w.findComponent(CroutonTable).vm.$emit('update:pageCount', 20)
    await nextTick()
    expect(w.emitted('update:page')).toEqual([[2]])
    expect(w.emitted('update:pageCount')).toEqual([[20]])
  })
})
