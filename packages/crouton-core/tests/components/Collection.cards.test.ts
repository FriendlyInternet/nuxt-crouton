import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, defineComponent, h } from 'vue'

// Rule (#5174): the 'cards' layout is an alias for 'grid' with gridSize 'spacious'
// (an explicit gridSize wins). It used to render an empty container.

// The SFC relies on Nuxt auto-imports
Object.assign(globalThis, {
  useT: () => ({ t: (k: string) => k }),
  useCollections: () => ({ getConfig: () => undefined }),
  useFormatCollections: () => ({ toPascalCase: (s: string) => s.charAt(0).toUpperCase() + s.slice(1) }),
  useCrouton: () => ({ open: () => {} }),
  useTreeMutation: () => ({}),
  useCollectionMutation: () => ({}),
  getVariant: (v: string) => v
})

const CroutonDefaultCard = defineComponent({
  props: ['item', 'layout', 'collection', 'size', 'stateless'],
  setup(props) {
    return () => h('div', { class: 'card' }, String(props.item?.title ?? ''))
  }
})

const stubs = {
  CroutonTable: { template: '<div class="table-stub" />' },
  CroutonTree: { template: '<div class="tree-stub" />' },
  CroutonKanban: { template: '<div class="kanban-stub" />' },
  UButton: { template: '<button><slot /></button>' },
  UDashboardPanel: { template: '<div class="panel"><slot name="header" /><slot name="body" /></div>' },
  CroutonTableHeader: true,
  CroutonTablePagination: true
}

const rows = [
  { id: '1', title: 'One' },
  { id: '2', title: 'Two' }
]

const SPACIOUS = ['grid-cols-1', 'md:grid-cols-2', 'lg:grid-cols-3', 'gap-6', 'p-6']
const COMFORTABLE = ['grid-cols-1', 'sm:grid-cols-2', 'lg:grid-cols-3', 'gap-4', 'p-4']
const COMPACT = ['grid-cols-2', 'md:grid-cols-3', 'lg:grid-cols-4', 'gap-3', 'p-3']

async function mountCollection(props: Record<string, unknown>) {
  const Collection = (await import('../../app/components/Collection.vue')).default
  const w = mount(Collection, {
    props: { rows, stateless: true, ...props },
    global: { stubs, components: { CroutonDefaultCard } }
  })
  await nextTick()
  return w
}

function gridClasses(w: Awaited<ReturnType<typeof mountCollection>>) {
  const grid = w.find('.crouton-collection div.grid')
  return grid.exists() ? grid.classes() : null
}

describe('Collection cards layout', () => {
  // covers: T1
  it.each(['table', 'list', 'grid', 'cards', 'tree', 'kanban'])(
    'renders something for layout %s',
    async (layout) => {
      const w = await mountCollection({ layout })
      expect(w.find('.crouton-collection').element.children.length).toBeGreaterThan(0)
    }
  )

  // covers: T2
  it('renders both rows in the spacious grid for cards', async () => {
    const w = await mountCollection({ layout: 'cards' })
    expect(gridClasses(w)).toEqual(expect.arrayContaining(SPACIOUS))
    expect(w.findAll('.card')).toHaveLength(2)
  })

  // covers: T2
  it('keeps grid with no grid-size on the comfortable classes', async () => {
    const w = await mountCollection({ layout: 'grid' })
    expect(gridClasses(w)).toEqual(expect.arrayContaining(COMFORTABLE))
    expect(w.findAll('.card')).toHaveLength(2)
  })

  // covers: T3
  it('lets an explicit grid-size win over the cards alias', async () => {
    const w = await mountCollection({ layout: 'cards', gridSize: 'compact' })
    expect(gridClasses(w)).toEqual(expect.arrayContaining(COMPACT))
  })

  // covers: T4
  it('uses the spacious grid for base list + md cards at 1024px', async () => {
    const w = await mountCollection({ layout: { base: 'list', md: 'cards' } })
    expect(gridClasses(w)).toEqual(expect.arrayContaining(SPACIOUS))
  })

  // covers: T4
  it('uses the comfortable grid for base cards + lg grid at 1024px', async () => {
    const w = await mountCollection({ layout: { base: 'cards', lg: 'grid' } })
    expect(gridClasses(w)).toEqual(expect.arrayContaining(COMFORTABLE))
  })
})
