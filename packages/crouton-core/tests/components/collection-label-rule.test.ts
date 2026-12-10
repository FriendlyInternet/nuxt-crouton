/**
 * Rule (#4452): a collection reads the same in the side menu as in its page
 * header. The real useFormatCollections, useCollectionLabel and
 * useCroutonCollectionsNav run over a stubbed registry; the real AdminSidebar
 * and the real CollectionViewer are mounted (UI primitives stubbed, as in
 * AdminSidebar.test.ts and page-header-rule.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, inject, onMounted, provide, ref, shallowRef, watch, watchEffect, type PropType } from 'vue'
import { activeTabLabel } from '../../app/utils/active-tab-label'
import { CROUTON_ITEM_ACTION_KEY } from '../../app/types/table'
import { useFormatCollections } from '../../app/composables/useFormatCollections'
import { useCollectionLabel } from '../../app/composables/useCollectionLabel'
import { useCroutonCollectionsNav } from '../../app/composables/useCroutonCollectionsNav'
import PageHeader from '../../app/components/PageHeader.vue'
import TableHeader from '../../app/components/TableHeader.vue'
import ImportButton from '../../app/components/ImportButton.vue'

const TEAM = 'test1'
let registry: Record<string, any> = {}
let translations: Record<string, string> = {}
const t = (k: string) => translations[k] ?? k

Object.assign(globalThis, {
  ref, computed, shallowRef, onMounted, watch, provide, inject, watchEffect,
  resolveComponent: (name: string) => name,
  activeTabLabel,
  useAppConfig: () => ({ croutonCollections: registry }),
  useT: () => ({ t, tString: t }),
  useRoute: () => ({ path: `/admin/${TEAM}/crouton/x`, meta: {} }),
  useTeamContext: () => ({ teamSlug: ref(TEAM), teamId: ref('t1'), hasTeamContext: ref(true) }),
  useCroutonApps: () => ({ topLevelApps: computed(() => []), getAppAllRoutes: () => [] }),
  useTeamAdminPages: () => computed(() => []),
  toSidebarItems: () => [],
  useFormatCollections,
  useCollectionLabel,
  useCroutonCollectionsNav,
  useCollections: () => ({ getConfig: () => undefined }),
  useCrouton: () => ({ open: vi.fn() }),
  provideCollectionSelections: () => ({
    get: () => ({
      attachEditor: () => () => {},
      itemId: ref(null),
      sessionKey: ref(0),
      mode: ref(null),
      act: vi.fn()
    })
  }),
  provideSelectionItemActions: () => {
    provide(CROUTON_ITEM_ACTION_KEY, () => {})
  }
})

interface Item { label?: string, to?: string, children?: Item[] }

// Renders every link, open or not — only the text matters here.
const NavigationMenuStub = defineComponent({
  props: { items: { type: Array as PropType<Item[]>, default: () => [] } },
  setup(props) {
    const render = (items: Item[]): any => h('ul', items.map(item => h('li', [
      item.to ? h('a', { href: item.to }, item.label) : h('span', item.label),
      item.children?.length ? render(item.children) : null
    ])))
    return () => render(props.items)
  }
})

const sidebarStubs = {
  UDashboardSidebar: { template: '<aside><slot name="header" :collapsed="false" /><slot :collapsed="false" /></aside>' },
  UNavigationMenu: NavigationMenuStub,
  UIcon: true
}

const viewerStubs = {
  UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
  UDashboardNavbar: {
    props: { toggle: { type: Boolean, default: true }, title: String },
    template: '<nav><slot name="leading" /><slot name="left" /><slot name="title" /><slot name="right" /></nav>'
  },
  UDashboardSidebarCollapse: true,
  UDashboardSidebarToggle: true,
  UDropdownMenu: { template: '<div><slot /></div>' },
  UIcon: true,
  CroutonImportPreviewModal: true,
  CroutonExportButton: true,
  CroutonWorkspace: true,
  CroutonWorkspaceEditor: true,
  CroutonCollectionSkeleton: true
}

async function labelsFor(name: string) {
  const navLabel = useCroutonCollectionsNav().adminCollections.value.find(c => c.name === name)?.label

  const AdminSidebar = (await import('../../app/components/AdminSidebar.vue')).default
  const sidebar = mount(AdminSidebar, { global: { stubs: sidebarStubs } })
  const menuText = sidebar.element.querySelector(`a[href="/admin/${TEAM}/crouton/${name}"]`)?.textContent

  const Viewer = (await import('../../app/components/CollectionViewer.vue')).default
  const viewer = mount(Viewer, {
    props: { collectionName: name },
    global: {
      stubs: viewerStubs,
      components: { CroutonPageHeader: PageHeader, CroutonTableHeader: TableHeader, CroutonImportButton: ImportButton }
    }
  })
  await flushPromises()
  const headerTitle = viewer.findComponent(PageHeader).props('title')

  return { navLabel, menuText, headerTitle }
}

beforeEach(() => {
  registry = {}
  translations = {}
})

describe('a collection reads the same in the menu and its page header', () => {
  // covers: T2
  it('(a) crouton-pages: a translation-key label → "Pages" everywhere, not the key or "Pages Pages"', async () => {
    registry = { pagesPages: { layer: 'pages', adminNav: { label: 'pages.collections.pages.title' } } }
    translations = { 'pages.collections.pages.title': 'Pages' }
    expect(await labelsFor('pagesPages')).toEqual({ navLabel: 'Pages', menuText: 'Pages', headerTitle: 'Pages' })
  })

  // covers: T2
  it('(b) no label: the layer prefix is dropped everywhere → "Events", not "Sales Events"', async () => {
    registry = { salesEvents: { layer: 'sales' } }
    expect(await labelsFor('salesEvents')).toEqual({ navLabel: 'Events', menuText: 'Events', headerTitle: 'Events' })
  })
})
