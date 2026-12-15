/**
 * Rule (#4441): a collection with `adminNav.topLevel` is its own entry in the
 * app area — after the collection groups, before the app entries — in both the
 * admin sidebar and the "Manage site" menu, instead of inside its kind group.
 *
 * The real useFormatCollections, useCollectionLabel and useCroutonCollectionsNav
 * run over a stubbed registry (as in collection-label-rule.test.ts); the real
 * AdminSidebar is mounted (UI primitives stubbed) and the real
 * buildAdminMenuGroups from crouton-pages is fed the same `adminCollections`
 * Nav.vue passes it.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, onMounted, ref, shallowRef, watch, type PropType } from 'vue'
import { useFormatCollections } from '../../app/composables/useFormatCollections'
import { useCollectionLabel } from '../../app/composables/useCollectionLabel'
import { useCroutonCollectionsNav } from '../../app/composables/useCroutonCollectionsNav'
import { buildAdminMenuGroups } from '../../../crouton-pages/app/utils/admin-menu'

const TEAM = 'test1'
const PREFIX = `/admin/${TEAM}`
let registry: Record<string, any> = {}
let translations: Record<string, string> = {}
// Realistic translator: known keys translate, unknown keys come back as `[key]` like vue-i18n.
const t = (k: string) => translations[k] ?? `[${k}]`

const bookingsApp = {
  id: 'bookings',
  name: 'Bookings',
  icon: 'i-lucide-calendar',
  routes: [{ path: '/bookings', label: 'Overview' }]
}

Object.assign(globalThis, {
  ref, computed, shallowRef, onMounted, watch,
  resolveComponent: (name: string) => name,
  useAppConfig: () => ({ croutonCollections: registry }),
  useT: () => ({ t, tString: t }),
  useRoute: () => ({ path: `${PREFIX}/somewhere`, meta: {} }),
  useTeamContext: () => ({ teamSlug: ref(TEAM), teamId: ref('t1'), hasTeamContext: ref(true) }),
  useCroutonApps: () => ({ topLevelApps: computed(() => [bookingsApp]), getAppAllRoutes: () => bookingsApp.routes }),
  useTeamAdminPages: () => computed(() => []),
  toSidebarItems: () => [],
  useFormatCollections,
  useCollectionLabel,
  useCroutonCollectionsNav
})

interface Item { value?: string, label?: string, to?: string, children?: Item[] }

// Renders every link, open or not; top-level entries carry their `value`.
const NavigationMenuStub = defineComponent({
  props: {
    items: { type: Array as PropType<Item[]>, default: () => [] },
    modelValue: { type: Array as PropType<string[]>, default: undefined }
  },
  setup(props) {
    const render = (items: Item[]): any => h('ul', items.map(item => h('li', { 'data-value': item.value }, [
      item.to ? h('a', { href: item.to }, item.label) : h('span', item.label),
      item.children?.length ? render(item.children) : null
    ])))
    return () => render(props.items)
  }
})

const stubs = {
  UDashboardSidebar: { template: '<aside><slot name="header" :collapsed="false" /><slot :collapsed="false" /></aside>' },
  UNavigationMenu: NavigationMenuStub,
  UIcon: true
}

async function sidebarTopItems(): Promise<Item[]> {
  const AdminSidebar = (await import('../../app/components/AdminSidebar.vue')).default
  const w = mount(AdminSidebar, { global: { stubs } })
  return w.findAllComponents(NavigationMenuStub)[0]!.props('items') as Item[]
}

function manageSiteGroups() {
  const { adminCollections } = useCroutonCollectionsNav()
  return buildAdminMenuGroups({
    prefix: PREFIX,
    t,
    collections: adminCollections.value,
    appRoutes: [bookingsApp.routes]
  })
}

const linkTo = (name: string) => `${PREFIX}/crouton/${name}`

function countLinks(items: Item[], href: string): number {
  return items.reduce((n, item) => n + (item.to === href ? 1 : 0) + countLinks(item.children ?? [], href), 0)
}

beforeEach(() => {
  translations = { 'sales.sidebar.products': 'Products' }
  registry = {
    salesOrders: { layer: 'sales' },
    salesProducts: { layer: 'sales', adminNav: { label: 'sales.sidebar.products', topLevel: true, icon: 'i-lucide-package' } }
  }
})

describe('adminNav.topLevel puts a collection in the app area (#4441)', () => {
  // covers: T1
  it('T1 sidebar: one entry after the collection groups, before the first app, in no kind group', async () => {
    const items = await sidebarTopItems()
    const values = items.map(i => i.value)

    const collectionIdx = values.indexOf('collections:data')
    const promotedIdx = values.indexOf('top-collection:salesProducts')
    const appIdx = values.indexOf('app:bookings')
    expect(collectionIdx).toBeGreaterThanOrEqual(0)
    expect(promotedIdx).toBe(collectionIdx + 1)
    expect(appIdx).toBe(promotedIdx + 1)

    const promoted = items[promotedIdx]!
    expect(promoted).toMatchObject({ label: 'Products', icon: 'i-lucide-package', to: linkTo('salesProducts') })
    expect(promoted.children).toBeUndefined()

    for (const group of items.filter(i => i.value?.startsWith('collections:'))) {
      expect(countLinks(group.children ?? [], linkTo('salesProducts'))).toBe(0)
    }
    expect(countLinks(items, linkTo('salesProducts'))).toBe(1)
  })

  // covers: T2
  it('T2 a collection without the setting stays in its kind group', async () => {
    const { collectionsByKind, topLevelCollections } = useCroutonCollectionsNav()
    expect(collectionsByKind.value.map(g => [g.kind, g.items.map(c => c.name)])).toEqual([['data', ['salesOrders']]])
    expect(topLevelCollections.value.map(c => c.name)).toEqual(['salesProducts'])

    const items = await sidebarTopItems()
    const dataGroup = items.find(i => i.value === 'collections:data')!
    expect(dataGroup.children?.map(c => c.to)).toEqual([linkTo('salesOrders')])
    expect(items.some(i => i.value === 'top-collection:salesOrders')).toBe(false)
  })

  // covers: T3
  it('T3 both menus agree: Manage site has it as its own group among the app groups, not in Collections', async () => {
    const groups = manageSiteGroups()
    const hrefs = groups.map(g => g.map(i => i.to))

    const collectionsIdx = hrefs.findIndex(g => g.includes(linkTo('salesOrders')))
    const promotedIdx = hrefs.findIndex(g => g.includes(linkTo('salesProducts')))
    const appIdx = hrefs.findIndex(g => g.includes(`${PREFIX}/bookings`))
    expect(hrefs[collectionsIdx]).toEqual([linkTo('salesOrders')])
    expect(hrefs[promotedIdx]).toEqual([linkTo('salesProducts')])
    expect(promotedIdx).toBe(collectionsIdx + 1)
    expect(appIdx).toBe(promotedIdx + 1)

    // Same label, icon and link as the sidebar entry.
    const sidebarEntry = (await sidebarTopItems()).find(i => i.value === 'top-collection:salesProducts')!
    expect(groups[promotedIdx]![0]).toMatchObject({ label: sidebarEntry.label, icon: sidebarEntry.icon, to: sidebarEntry.to })
  })

  // covers: T4
  it('T4 no brackets: promoted labels read the same in sidebar and dropdown', async () => {
    registry = {
      salesProducts: { layer: 'sales', adminNav: { label: 'sales.sidebar.products', topLevel: true } },
      salesInvoices: { layer: 'sales', adminNav: { topLevel: true } }
    }

    const items = await sidebarTopItems()
    const groups = manageSiteGroups().flat()
    for (const [name, expected] of [['salesProducts', 'Products'], ['salesInvoices', 'Invoices']] as const) {
      const inSidebar = items.find(i => i.to === linkTo(name))?.label
      const inDropdown = groups.find(i => i.to === linkTo(name))?.label
      expect(inSidebar).toBe(expected)
      expect(inDropdown).toBe(expected)
      expect(String(inSidebar)).not.toMatch(/[[\]]/)
    }
  })
})
