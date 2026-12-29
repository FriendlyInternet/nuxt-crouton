// @vitest-environment happy-dom
/**
 * #2599 (owner review on PR #5046) — Products and Order placed on one builder page
 * share ONE cart.
 *
 * The bug: the board renders every pane through its own `CroutonLayoutRenderer`
 * (BoardPane). A renderer with no `CroutonLayoutStoreScope` above it makes a private
 * store copy, so Products and Order each had their own `sales` cart — a tap on Koffie
 * showed in Products and Order still said "Your cart is empty".
 *
 * The fix: the builder page wraps the board in one `BoardStoreScope` built from
 * `boardLayoutStores(tree, blocks)`. It updates in place (no `:key`), so adding a block keeps
 * the copies that stay — and their cart (owner option B on PR #5046). This test mounts
 * that exact stack with the REAL
 * components — the scope, `BoardTree`, `BoardPane`, the package's `LayoutRenderer` and
 * its leaf binding — on a tree placed the way the builder places blocks (`makeLeaf`,
 * which seeds each block's declared `source` (#5206), then `applyPaneDrop` like a chip tap on a phone).
 *
 * The `sales` store is a small stand-in with the same feed shape (Products emits
 * `add`, Order reads the lines). The real store needs a Nuxt app (useFetch, auth,
 * helper session); its cart, total and "name set → Order on" logic are covered in
 * packages/crouton-sales/test/sales-layout-store.test.ts. What is under test here
 * is which COPY each placed block gets.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { computed, defineComponent, h, nextTick, ref, type Component, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { makeLeaf, applyPaneDrop } from '@fyit/crouton-layout/app/utils/layout-edit'
import LayoutRenderer from '../../../packages/crouton-layout/app/components/LayoutRenderer.vue'
import { LAYOUT_STORE_SCOPE_KEY, layoutStoreId } from '../../../packages/crouton-layout/app/composables/useLayoutStoreScope'
import BoardStoreScope from '../app/components/board/BoardStoreScope.vue'
import BoardTree from '../app/components/board/BoardTree.vue'
import { boardLayoutStores } from '../app/utils/block-sources'

const registry = {
  'sales-products': { id: 'sales-products', name: 'Products', description: '', icon: '', component: 'ProductsBlock', minWidth: 200, source: 'sales' },
  'sales-order': { id: 'sales-order', name: 'Order', description: '', icon: '', component: 'OrderBlock', minWidth: 200, source: 'sales' },
  'bookings-locations': { id: 'bookings-locations', name: 'Locations', description: '', icon: '', component: 'LocationsBlock', minWidth: 200, source: 'bookings' },
} as any

// Stand-in `sales` store: one cart + a name per copy; counts how many copies exist.
interface Cart { items: Ref<Record<string, number>>, name: Ref<string> }
let copies: number
let bookingsCopies: number
// Stand-in `bookings` store: a second source, so adding its block changes the list of copies.
const bookingsStore = {
  id: 'bookings',
  setup: () => { bookingsCopies++; return { label: 'Locations' } },
  feeds: { 'bookings-locations': { props: (s: { label: string }) => ({ label: s.label }) } },
}
const salesStore = {
  id: 'sales',
  setup: (): Cart => { copies++; return { items: ref({}), name: ref('') } },
  feeds: {
    'sales-products': {
      props: (s: Cart) => ({ quantities: s.items.value }),
      events: { add: (s: Cart, id: unknown) => { s.items.value = { ...s.items.value, [String(id)]: (s.items.value[String(id)] ?? 0) + 1 } } },
    },
    'sales-order': {
      props: (s: Cart) => ({
        lines: Object.entries(s.items.value),
        canPlace: Object.keys(s.items.value).length > 0 && !!s.name.value,
        setName: (v: string) => { s.name.value = v },
      }),
    },
  },
}

const ProductsBlock = defineComponent({
  props: { quantities: { type: Object, default: () => ({}) } },
  emits: ['add'],
  setup(props, { emit }) {
    return () => h('button', { 'data-product': 'koffie', onClick: () => emit('add', 'koffie') }, `Koffie ${(props.quantities as Record<string, number>).koffie ?? 0}`)
  },
})
const OrderBlock = defineComponent({
  props: { lines: { type: Array, default: () => [] }, canPlace: Boolean, setName: { type: Function, default: null } },
  setup(props) {
    return () => h('div', { 'data-order': '' }, [
      h('span', { 'data-lines': '' }, props.lines.length ? (props.lines as [string, number][]).map(([id, q]) => `${id}×${q}`).join(',') : 'Your cart is empty'),
      h('input', { 'data-name': '', onInput: (e: Event) => (props.setName as (v: string) => void)?.((e.target as HTMLInputElement).value) }),
      h('button', { 'data-place': '', disabled: !props.canPlace }, 'Order'),
    ])
  },
})

const LocationsBlock = defineComponent({
  props: { label: { type: String, default: '' } },
  setup: props => () => h('div', { 'data-locations': '' }, props.label),
})

let RealBoardPane: Component
let RealBoardGroupHandle: Component
beforeAll(async () => {
  // BoardPane imports `~/utils/board-drag`, which calls the auto-imported `ref` at load.
  ;(globalThis as Record<string, unknown>).ref = ref
  ;(globalThis as Record<string, unknown>).computed = computed
  RealBoardPane = (await import('../app/components/board/BoardPane.vue')).default
  RealBoardGroupHandle = (await import('../app/components/board/BoardGroupHandle.vue')).default
})

beforeEach(() => {
  copies = 0
  bookingsCopies = 0
  // Nuxt auto-imports these into BoardStoreScope; the real ones, so the renderer finds its scope.
  vi.stubGlobal('LAYOUT_STORE_SCOPE_KEY', LAYOUT_STORE_SCOPE_KEY)
  vi.stubGlobal('layoutStoreId', layoutStoreId)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  // The package renderer reads its labels through the auto-imported `useT` (crouton-i18n).
  vi.stubGlobal('useT', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useCroutonLayoutBlocks', () => ({
    blocks: ref(registry),
    resolveComponentName: (id: string) => registry[id]?.component ?? null,
    sanitizeConfig: () => ({}),
  }))
  vi.stubGlobal('useCroutonLayoutStoreRegistry', () => ({
    get: (id: string) => (id === 'sales' ? salesStore : id === 'bookings' ? bookingsStore : undefined),
    list: () => [salesStore, bookingsStore],
  }))
})
afterEach(() => vi.unstubAllGlobals())

/** Placed the way the builder's `newLeaf` + chip tap on a phone place blocks. */
function placedTree(): LayoutTree {
  const newLeaf = (blockId: string): LayoutNode => makeLeaf(blockId, registry[blockId])
  const root = applyPaneDrop(newLeaf('sales-products'), { path: [], edge: 'bottom' }, newLeaf('sales-order'))
  return { renderer: 'panes', root }
}

const components = {
  BoardTree,
  CroutonLayoutRenderer: LayoutRenderer,
  CroutonLayoutCollapseHandle: defineComponent({ render: () => null }),
  UIcon: defineComponent({ render: () => h('i') }),
  ProductsBlock,
  OrderBlock,
  LocationsBlock,
}

/** The builder page's stack; `tree` is a ref so a test can edit the page like the builder does. */
function mountBuilderBoard(tree: LayoutTree | Ref<LayoutTree>, withScope = true) {
  const page = ref(tree) as Ref<LayoutTree>
  const board = () => h(BoardTree, { node: page.value.root })
  const Page = defineComponent({
    render: () => (withScope ? h(BoardStoreScope, { stores: boardLayoutStores(page.value, registry) }, { default: board }) : board()),
  })
  return mount(Page, {
    attachTo: document.body,
    global: { components: { ...components, BoardPane: RealBoardPane, BoardGroupHandle: RealBoardGroupHandle } },
  })
}

describe('builder board: blocks on one page share one store copy (#2599)', () => {
  it('places Products and Order with `source: \'sales\'` and needs one `sales` copy', () => {
    const tree = placedTree()
    const leaves = (tree.root as any).children ?? [tree.root]
    expect(leaves.map((l: any) => [l.blockId, l.source])).toEqual([['sales-products', 'sales'], ['sales-order', 'sales']])
    expect(boardLayoutStores(tree, registry)).toEqual([{ source: 'sales' }])
  })

  it('a tap on a product in Products shows up in Order, and Order turns on once a name is set', async () => {
    const w = mountBuilderBoard(placedTree())
    await nextTick()
    expect(copies).toBe(1)
    expect(w.find('[data-lines]').text()).toBe('Your cart is empty')

    for (let i = 0; i < 3; i++) await w.find('[data-product]').trigger('click')
    expect(w.find('[data-product]').text()).toBe('Koffie 3')
    expect(w.find('[data-lines]').text()).toBe('koffie×3')
    expect(w.find('[data-place]').attributes('disabled')).toBeDefined()

    await w.find('[data-name]').setValue('hshs')
    expect(w.find('[data-place]').attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('without the page\'s scope each pane makes its own copy (the bug the owner saw)', async () => {
    const w = mountBuilderBoard(placedTree(), false)
    await nextTick()
    expect(copies).toBe(2)
    await w.find('[data-product]').trigger('click')
    expect(w.find('[data-product]').text()).toBe('Koffie 1')
    expect(w.find('[data-lines]').text()).toBe('Your cart is empty')
    w.unmount()
  })

  it('adding a block to the page keeps the items already in the cart', async () => {
    const tree = ref(placedTree())
    const w = mountBuilderBoard(tree)
    await nextTick()
    for (let i = 0; i < 2; i++) await w.find('[data-product]').trigger('click')
    expect(w.find('[data-lines]').text()).toBe('koffie×2')

    // Place a block with another source, the way the builder places blocks — the
    // list of store copies changes, which used to re-mount the scope and empty the cart.
    const added: LayoutNode = makeLeaf('bookings-locations', registry['bookings-locations'])
    tree.value = { ...tree.value, root: applyPaneDrop(tree.value.root, { path: [], edge: 'right' }, added) }
    await nextTick()
    await nextTick()

    expect(boardLayoutStores(tree.value, registry).map(s => s.source)).toEqual(['bookings', 'sales'])
    expect(w.find('[data-locations]').text()).toBe('Locations')
    expect(bookingsCopies).toBe(1)
    expect(copies).toBe(1)
    expect(w.find('[data-product]').text()).toBe('Koffie 2')
    expect(w.find('[data-lines]').text()).toBe('koffie×2')
    w.unmount()
  })

  it('the builder page wraps the board and the hidden-blocks layer in one scope from boardLayoutStores', () => {
    const page = readFileSync(resolve(__dirname, '../app/pages/builder/[pageId].vue'), 'utf8')
    expect(page).toMatch(/const stores = computed\(\(\) => boardLayoutStores\(tree\.value, blocks\.value\)\)/)
    // No `:key`: a re-mount would throw every copy away, and the cart with it.
    const open = page.indexOf('<BoardStoreScope :stores="stores">')
    const close = page.indexOf('</BoardStoreScope>')
    expect(open).toBeGreaterThan(-1)
    for (const inner of ['<BoardTree ', '<BoardHiddenBlocks ']) {
      const at = page.indexOf(inner)
      expect(at, `${inner} inside the scope`).toBeGreaterThan(open)
      expect(at, `${inner} inside the scope`).toBeLessThan(close)
    }
  })
})
