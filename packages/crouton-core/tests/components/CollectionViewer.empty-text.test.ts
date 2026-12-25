import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, inject, onMounted, provide, ref, Suspense, toRef, useTemplateRef, watch, watchEffect } from 'vue'
import { collectionForms } from '#build/crouton-collection-forms.mjs'
import Collection from '../../app/components/Collection.vue'
import Table from '../../app/components/Table.vue'

/*
 * Rule (#5310): a CollectionViewer's `emptyText` replaces the general
 * "nothing here yet" text of its own collection's list — in list and table
 * layouts — and only when there are no rows at all. Anything else keeps the
 * general text: no emptyText, rows present, a search with no matches, a
 * different collection nested inside, a CroutonCollection on its own.
 *
 * Real path: CollectionViewer → generated List (stub, as in page-header-rule) →
 * real CroutonCollection → real CroutonTable → UTable stub that prints what
 * Nuxt UI 4 prints (`props.empty || t('table.noData')`).
 */

// Nuxt auto-imports used by the real components
Object.assign(globalThis, {
  ref, computed, provide, inject, watch, watchEffect, toRef, useTemplateRef,
  useT: () => ({ t: (k: string) => k, tString: (k: string) => k }),
  useFormatCollections: () => ({ toPascalCase: (s: string) => s.charAt(0).toUpperCase() + s.slice(1) }),
  useCollectionLabel: () => ({ collectionLabel: (s: string) => s }),
  useCollections: () => ({ getConfig: () => undefined }),
  useCrouton: () => ({ open: vi.fn(), setPagination: vi.fn(), getPagination: () => ({}) }),
  useCollectionCacheKeys: () => ({ refreshLists: vi.fn() }),
  useTreeMutation: () => ({}),
  useCollectionMutation: () => ({}),
  getVariant: (v: string) => v,
  provideCollectionSelections: () => ({
    get: () => ({
      attachEditor: () => () => {},
      itemId: ref(null),
      sessionKey: ref(0),
      mode: ref(null),
      act: vi.fn()
    })
  }),
  provideSelectionItemActions: () => {}
})

// Prints Nuxt UI's empty row exactly as @nuxt/ui 4 does
const UTable = defineComponent({
  name: 'UTable',
  inheritAttrs: false,
  props: ['data', 'columns', 'ui', 'rowSelection', 'sort', 'columnVisibility', 'empty'],
  setup(props) {
    return () => h('div', { class: 'utable-stub' }, props.data?.length ? 'rows' : (props.empty || 'table.noData'))
  }
})

// Types a search term into the table's search box once mounted
let searchTerm = ''
const CroutonTableSearch = defineComponent({
  props: ['modelValue', 'placeholder', 'debounceMs'],
  emits: ['update:modelValue'],
  setup(_p, { emit }) {
    onMounted(() => { if (searchTerm) emit('update:modelValue', searchTerm) })
    return () => h('input')
  }
})

const CroutonDefaultCard = defineComponent({
  props: ['item', 'layout', 'collection', 'size', 'stateless'],
  setup: props => () => h('div', { class: 'card' }, String(props.item?.title ?? ''))
})

const stubs = {
  UTable,
  CroutonTable: Table,
  CroutonTableSearch,
  UDashboardPanel: { template: '<div><slot name="header" /><slot name="body" /></div>' },
  UButton: true,
  UDropdownMenu: true,
  UIcon: true,
  CroutonPageHeader: true,
  CroutonImportButton: true,
  CroutonCollectionSkeleton: true,
  CroutonTableActions: defineComponent({ inheritAttrs: false, props: ['selectedRows', 'collection', 'table'], setup: () => () => h('div') }),
  CroutonTablePagination: true,
  CroutonTableHeader: true,
  CroutonWorkspace: true,
  CroutonTree: true,
  CroutonKanban: true,
  CroutonWorkspaceEditor: true
}

const items = [{ id: '1', title: 'Grote zaal' }]

// What the generated List renders for each case; it declares `layout` so the
// viewer's responsive layout does not fall through onto CroutonCollection.
let listRender: () => any = () => null
collectionForms.LocationsList = defineComponent({
  props: ['layout'],
  setup: () => () => listRender()
})

const ViewerP = import('../../app/components/CollectionViewer.vue').then(m => m.default)

async function mountViewer(viewerProps: Record<string, unknown>, render: () => any) {
  listRender = render
  const Viewer = await ViewerP
  const w = mount(defineComponent({
    setup: () => () => h(Suspense, null, { default: () => h(Viewer, { collectionName: 'locations', ...viewerProps }) })
  }), { global: { stubs, components: { CroutonDefaultCard } } })
  await flushPromises()
  return w
}

const locations = (layout: string, rows: any[] = []) =>
  () => h(Collection, { collection: 'locations', layout, rows, stateless: true })

describe('CollectionViewer emptyText', () => {
  // covers: T1
  it('list layout, no items: shows the viewer text, not the general lines', async () => {
    const w = await mountViewer({ emptyText: 'X' }, locations('list'))
    expect(w.text()).toContain('X')
    expect(w.text()).not.toContain('collection.noItemsYet')
    expect(w.text()).not.toContain('collection.createFirstItem')
  })

  // covers: T2
  it('table layout, no items: the table empty row shows the viewer text', async () => {
    const w = await mountViewer({ emptyText: 'X' }, locations('table'))
    expect(w.find('.utable-stub').text()).toBe('X')
  })

  // covers: T3
  it('no emptyText, list layout: keeps the general two lines', async () => {
    const w = await mountViewer({}, locations('list'))
    expect(w.text()).toContain('collection.noItemsYet')
    expect(w.text()).toContain('collection.createFirstItem')
  })

  // covers: T4
  it('no emptyText, table layout: keeps the table default text', async () => {
    const w = await mountViewer({}, locations('table'))
    expect(w.find('.utable-stub').text()).toBe('table.noData')
  })

  // covers: T5
  it.each(['table', 'list'])('items present, %s layout: the viewer text is not shown', async (layout) => {
    const w = await mountViewer({ emptyText: 'X' }, locations(layout, items))
    expect(w.text()).not.toContain('X')
    expect(w.text()).toContain(layout === 'table' ? 'rows' : 'Grote zaal')
  })

  // covers: T7
  it('a different collection nested in the viewer keeps the general text', async () => {
    const w = await mountViewer({ emptyText: 'X' }, () => h(Collection, { collection: 'settings', layout: 'list', rows: [], stateless: true }))
    expect(w.text()).not.toContain('X')
    expect(w.text()).toContain('collection.noItemsYet')
  })
})

describe('emptyText outside the viewer', () => {
  // covers: T6
  it('table: items exist but the search matches none → general text, not the own text', async () => {
    searchTerm = 'zzz-no-match'
    try {
      const w = mount(Table, {
        props: { collection: 'locations', rows: items, emptyText: 'X' },
        global: { stubs }
      })
      await flushPromises()
      expect(w.find('.utable-stub').text()).toBe('table.noData')
    } finally {
      searchTerm = ''
    }
  })

  // covers: T8
  it('a CroutonCollection on its own keeps the general text', async () => {
    const w = mount(Collection, {
      props: { collection: 'locations', layout: 'list', rows: [], stateless: true },
      global: { stubs, components: { CroutonDefaultCard } }
    })
    await flushPromises()
    expect(w.text()).toContain('collection.noItemsYet')
    expect(w.text()).toContain('collection.createFirstItem')
  })
})
