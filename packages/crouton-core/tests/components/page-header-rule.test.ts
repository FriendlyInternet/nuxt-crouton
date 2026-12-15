import { describe, it, expect, vi, beforeEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, inject, onMounted, provide, reactive, ref, Suspense, watch, watchEffect } from 'vue'
import { collectionForms } from '#build/crouton-collection-forms.mjs'
import { activeTabLabel } from '../../app/utils/active-tab-label'
import { CROUTON_ITEM_ACTION_KEY } from '../../app/types/table'
import PageHeader from '../../app/components/PageHeader.vue'
import TableHeader from '../../app/components/TableHeader.vue'
import ImportButton from '../../app/components/ImportButton.vue'
import RedirectsList from '../../app/components/RedirectsList.vue'
import AdminEmailLogs from '../../../crouton-auth/app/components/Admin/EmailLogs.vue'
import TeamDomainSettings from '../../../crouton-admin/app/components/TeamDomainSettings.vue'
import TeamSettings from '../../../crouton-auth/app/components/Team/Settings.vue'
import TeamFaviconSettings from '../../../crouton-admin/app/components/TeamFaviconSettings.vue'
import TeamSiteInfoSettings from '../../../crouton-admin/app/components/TeamSiteInfoSettings.vue'
import TeamThemeSettings from '../../../crouton-admin/app/components/TeamThemeSettings.vue'

// TeamThemeSettings' composable imports `#imports`, which crouton-core's vitest
// can't resolve (the import check runs before a `#imports` mock applies), so
// stand in for the whole module with the runtime values the component uses (#4982)
vi.mock('../../../crouton-admin/app/composables/useTeamTheme', async () => {
  const { computed } = await import('vue')
  return {
    PRIMARY_COLORS: ['red', 'green'],
    NEUTRAL_COLORS: ['slate'],
    DEFAULT_THEME: { preset: 'custom', primary: 'emerald', neutral: 'slate', radius: 0.25, allowUserThemes: true },
    useAvailableThemePresets: () => computed(() => ({ custom: { label: 'Custom', description: '' } }))
  }
})

/*
 * Rule (#4749): every page has exactly one ☰ and one bar per level — the section
 * bar (if any) plus the page's own bar, never a third. Checked on the three real
 * setups. No CSS here, so "one ☰" = at most one Collapse (lg+) and at most one
 * Toggle (below lg), both in the same bar. A navbar with data-toggle="true"
 * draws Nuxt UI's built-in ☰, so it counts as a Toggle.
 */
const route = { path: '/admin/t/x', meta: {} as Record<string, unknown> }
const act = vi.fn()

// The last useTeamTheme() the components built — (r) checks what save sent (#4982)
let lastTheme: any
function useTeamThemeStandIn() {
  const theme = ref<Record<string, unknown>>({ preset: undefined, primary: 'green', neutral: 'slate', radius: 0.25, allowUserThemes: true })
  lastTheme = {
    theme,
    isLoading: ref(false),
    error: ref(null),
    refresh: vi.fn(),
    applyTheme: vi.fn(),
    // stands in for the real refresh after save
    updateTheme: vi.fn(async (body: Record<string, unknown>) => {
      theme.value = { ...theme.value, ...body }
      return theme.value
    })
  }
  return lastTheme
}

// Nuxt auto-imports used by the real components
Object.assign(globalThis, {
  ref, computed, provide, inject, watch, watchEffect, reactive, onMounted,
  // TeamSettings, TeamFaviconSettings + TeamSiteInfoSettings (#4961)
  useState: (_k: string, init: () => unknown) => ref(init()),
  useTeam: () => ({
    currentTeam: ref({ id: 't', name: 'Acme', slug: 'acme', logo: '' }),
    isOwner: ref(true),
    updateTeam: vi.fn()
  }),
  useTeamTheme: useTeamThemeStandIn,
  useTeamFavicon: () => ({ faviconHref: ref('/favicon.ico') }),
  // AdminEmailLogs + TeamDomainSettings (#4929)
  useTeamContext: () => ({ teamSlug: ref('t'), teamId: ref('t') }),
  useFetch: () => ({ data: ref(null), pending: ref(false), refresh: vi.fn() }),
  useCan: () => ref(true),
  // Uiterlijk, site info, team settings + e-mail templates ask before leaving (#5244); tested in useLeaveGuard.test.ts
  useLeaveGuard: () => ({ confirmLeave: async () => true }),
  useNotify: () => ({ success: vi.fn(), error: vi.fn() }),
  $fetch: vi.fn().mockResolvedValue([]),
  useRoute: () => route,
  activeTabLabel,
  useT: () => ({ t: (k: string) => k, tString: (k: string) => k }),
  useFormatCollections: () => ({
    camelToTitleCase: (s: string) => s.charAt(0).toUpperCase() + s.slice(1),
    toPascalCase: (s: string) => s.charAt(0).toUpperCase() + s.slice(1),
    collectionWithCapitalSingular: (s: string) => s
  }),
  useCollectionLabel: () => ({ collectionLabel: (s: string) => s.charAt(0).toUpperCase() + s.slice(1) }),
  useCollections: () => ({ getConfig: () => undefined }),
  useCrouton: () => ({ open: vi.fn() }),
  // RedirectsList awaits this on load (#4836)
  useCollectionQuery: async () => ({ items: ref([]), pending: ref(false) }),
  provideCollectionSelections: () => ({
    get: () => ({
      attachEditor: () => () => {},
      itemId: ref(null),
      sessionKey: ref(0),
      mode: ref(null),
      act
    })
  }),
  provideSelectionItemActions: () => {
    provide(CROUTON_ITEM_ACTION_KEY, (...args: any[]) => act(...args))
  }
})

const stubs = {
  UButton: { inheritAttrs: false, template: '<button v-bind="$attrs"><slot /></button>' },
  UDashboardPanel: { template: '<div><slot name="header" /><div data-slot="body"><slot name="body" /></div></div>' },
  UDashboardNavbar: {
    props: { toggle: { type: Boolean, default: true }, title: String },
    template: '<nav :data-toggle="String(toggle)"><slot name="leading" /><slot name="left" /><slot name="title" /><slot name="right" /></nav>'
  },
  UDashboardSidebarCollapse: { template: '<button data-collapse />' },
  UDashboardSidebarToggle: { template: '<button data-sidebar-toggle />' },
  UDropdownMenu: { template: '<div><slot /></div>' },
  UIcon: true,
  CroutonImportPreviewModal: true,
  CroutonExportButton: true,
  CroutonWorkspace: true,
  CroutonWorkspaceEditor: true,
  CroutonCollectionSkeleton: true
}

const components = {
  CroutonPageHeader: PageHeader,
  CroutonTableHeader: TableHeader,
  CroutonImportButton: ImportButton
}

// The viewer's generated list, stubbed by one that renders the real TableHeader
collectionForms.LocationsList = defineComponent({
  props: ['layout'],
  setup: () => () => h(TableHeader, { collection: 'locations', title: 'Locations', createButton: true })
})

const TabsPanelP = import('../../app/components/TabsPanel.vue').then(m => m.default)
const ViewerP = import('../../app/components/CollectionViewer.vue').then(m => m.default)

function counts(w: ReturnType<typeof mount>) {
  const navs = w.findAll('nav')
  const navToggles = navs.filter(n => n.attributes('data-toggle') === 'true')
  return {
    navs,
    collapses: w.findAll('[data-collapse]'),
    toggles: [...w.findAll('[data-sidebar-toggle]'), ...navToggles]
  }
}

async function mountInPanel(child: any, extra: { stubs?: Record<string, any>, mocks?: Record<string, any> } = {}) {
  const TabsPanel = await TabsPanelP
  const w = mount(TabsPanel, {
    props: { title: 'Section', tabs: [{ label: 'Page', to: route.path }] },
    slots: { default: child },
    global: { stubs: { ...stubs, ...extra.stubs }, components, mocks: extra.mocks }
  })
  await flushPromises()
  return w
}

beforeEach(() => {
  route.meta = {}
  act.mockClear()
})

describe('one ☰, one bar per level', () => {
  // covers: T4
  it('(a) Team › Leden: TabsPanel + pageHeader meta + a CroutonPageHeader child → one bar, one ☰ pair, full width', async () => {
    route.meta = { pageHeader: true }
    const Leden = defineComponent({ setup: () => () => h('div', [h(PageHeader, { title: 'Leden', meta: '1 lid' })]) })
    const w = await mountInPanel(Leden)
    const { navs, collapses, toggles } = counts(w)
    expect(navs).toHaveLength(1)
    expect(collapses).toHaveLength(1)
    expect(toggles).toHaveLength(1)
    const nav = navs[0]!
    expect(nav.element.contains(collapses[0]!.element)).toBe(true)
    expect(nav.attributes('data-toggle')).toBe('true')
    expect(nav.element.closest('.max-w-5xl')).toBeNull()
  })

  // Team › Omleidingen (#4836): the page's own bar + the real RedirectsList (whose
  // #header draws the real CroutonTableHeader through this CroutonCollection stand-in)
  async function mountOmleidingen(hideHeader: boolean) {
    route.meta = { pageHeader: true }
    const Omleidingen = defineComponent({
      setup: () => () => h('div', [
        h(PageHeader, { title: 'Omleidingen' }),
        h(Suspense, null, { default: () => h(RedirectsList, { hideHeader }) })
      ])
    })
    return mountInPanel(Omleidingen, {
      stubs: {
        CroutonCollection: defineComponent({ setup: (_p, { slots }) => () => h('div', [slots.header?.()]) }),
        UBadge: true,
        CroutonBoolean: true
      },
      // TableHeader's template calls useFormatCollections() itself (an auto-import in Nuxt)
      mocks: { $t: (k: string) => k, useFormatCollections: (globalThis as any).useFormatCollections }
    })
  }

  // covers: T2
  it('(d) Team › Omleidingen with hideHeader: one bar, one ☰ pair inside it', async () => {
    const w = await mountOmleidingen(true)
    const { navs, collapses, toggles } = counts(w)
    expect(navs).toHaveLength(1)
    expect(collapses).toHaveLength(1)
    expect(toggles).toHaveLength(1)
    const nav = navs[0]!
    expect(nav.element.contains(collapses[0]!.element)).toBe(true)
    expect(nav.attributes('data-toggle')).toBe('true')
    expect(nav.text()).toContain('Omleidingen')
  })

  // covers: T2
  it('(e) Team › Omleidingen without hideHeader: the list\'s own bar is visible (2 bars)', async () => {
    const w = await mountOmleidingen(false)
    expect(counts(w).navs).toHaveLength(2)
  })

  // Team › E-mail logs and Team › Domeinen (#4929): the page's own bar + the real component
  async function mountTeamPage(title: string, Comp: any, hideHeader: boolean, extraStubs: Record<string, any>, mocks?: Record<string, any>) {
    route.meta = { pageHeader: true }
    const Page = defineComponent({
      setup: () => () => h('div', [h(PageHeader, { title }), h(Comp, { hideHeader })])
    })
    return mountInPanel(Page, { stubs: extraStubs, mocks })
  }

  function expectOneBar(w: ReturnType<typeof mount>, title: string) {
    const { navs, collapses, toggles } = counts(w)
    expect(navs).toHaveLength(1)
    expect(collapses).toHaveLength(1)
    expect(toggles).toHaveLength(1)
    expect(navs[0]!.element.contains(collapses[0]!.element)).toBe(true)
    expect(w.findAll('h1')).toHaveLength(1)
    expect(navs[0]!.text()).toContain(title)
  }

  const emailLogsStubs = { UCard: true, USelectMenu: true, UTable: true, UModal: true, UBadge: true }
  const domainsStubs = { USwitch: true, USeparator: true, UBadge: true, UInput: true, UAlert: true }

  // covers: T2
  it('(f) Team › E-mail logs with hideHeader: one bar, one ☰ pair, no second heading', async () => {
    const w = await mountTeamPage('E-mail logs', AdminEmailLogs, true, emailLogsStubs)
    expectOneBar(w, 'E-mail logs')
    expect(w.findAll('h3')).toHaveLength(0)
  })

  // covers: T2
  it('(g) Team › E-mail logs without hideHeader: the component\'s own heading is back', async () => {
    const w = await mountTeamPage('E-mail logs', AdminEmailLogs, false, emailLogsStubs)
    expectOneBar(w, 'E-mail logs')
    expect(w.findAll('h3')).toHaveLength(1)
  })

  // covers: T2
  it('(h) Team › Domeinen with hideHeader: one bar, one ☰ pair, no second heading', async () => {
    const w = await mountTeamPage('Domeinen', TeamDomainSettings, true, domainsStubs)
    expectOneBar(w, 'Domeinen')
    expect(w.findAll('h3')).toHaveLength(0)
  })

  // covers: T2
  it('(i) Team › Domeinen without hideHeader: the component\'s own heading is back', async () => {
    const w = await mountTeamPage('Domeinen', TeamDomainSettings, false, domainsStubs)
    expectOneBar(w, 'Domeinen')
    expect(w.findAll('h3')).toHaveLength(1)
  })

  // Team › Teaminstellingen and Site-info (#4961): the inputs must take v-model
  const VModelInput = {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">'
  }
  const settingsStubs = {
    UForm: { template: '<form><slot /></form>' },
    UFormField: { template: '<div><slot /></div>' },
    UInput: VModelInput,
    UAvatar: true,
    UAlert: true,
    USeparator: true,
    CroutonImageUpload: true
  }
  const tMocks = { $t: (k: string) => k }

  // covers: T1
  it('(j) Team › Teaminstellingen with hideHeader: one bar, one ☰ pair, no second heading', async () => {
    const w = await mountTeamPage('Teaminstellingen', TeamSettings, true, settingsStubs, tMocks)
    expectOneBar(w, 'Teaminstellingen')
    expect(w.findAll('h3')).toHaveLength(0)
  })

  // covers: T1
  it('(k) Team › Teaminstellingen without hideHeader: the component\'s own heading is back', async () => {
    const w = await mountTeamPage('Teaminstellingen', TeamSettings, false, settingsStubs, tMocks)
    expectOneBar(w, 'Teaminstellingen')
    expect(w.findAll('h3')).toHaveLength(1)
  })

  // Site-info has two children with different props, so it gets its own stand-in page
  async function mountSiteInfo(small: boolean) {
    route.meta = { pageHeader: true }
    const Page = defineComponent({
      setup: () => () => h('div', [
        h(PageHeader, { title: 'Site-info' }),
        h(TeamFaviconSettings, { sectionHeading: small }),
        h(TeamSiteInfoSettings, { hideHeader: small })
      ])
    })
    return mountInPanel(Page, { stubs: settingsStubs })
  }

  // covers: T1
  it('(l) Team › Site-info with section-heading + hide-header: one bar, only small headings', async () => {
    const w = await mountSiteInfo(true)
    expectOneBar(w, 'Site-info')
    expect(w.findAll('h3')).toHaveLength(0)
    expect(w.findAll('h4').length).toBeGreaterThanOrEqual(1)
  })

  // covers: T1
  it('(m) Team › Site-info without them: both big headings are back', async () => {
    const w = await mountSiteInfo(false)
    expectOneBar(w, 'Site-info')
    expect(w.findAll('h3')).toHaveLength(2)
  })

  // covers: T1
  it('(n) Site-info: canSave is false at load, true after a change, false again after save', async () => {
    const fetchMock = (globalThis as any).$fetch as ReturnType<typeof vi.fn>
    fetchMock.mockClear()
    const w = mount(TeamSiteInfoSettings as any, {
      props: { hideHeader: true },
      global: { stubs: { ...stubs, ...settingsStubs } }
    })
    await flushPromises()
    const vm = w.vm as any
    expect(vm.canSave).toBe(false)

    await w.find('input[type="email"]').setValue('hello@acme.test')
    expect(vm.canSave).toBe(true)

    await vm.save()
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/settings/site'), expect.objectContaining({ method: 'PATCH' }))
    expect(vm.canSave).toBe(false)
  })

  // Team › Uiterlijk (#4982)
  const themeStubs = {
    TeamColorSwatchPicker: {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      template: '<button data-swatch @click="$emit(\'update:modelValue\', \'red\')" />'
    },
    TeamRadiusPicker: true,
    USwitch: {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      template: '<input type="checkbox" data-switch :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)">'
    },
    UBadge: true,
    UAlert: true,
    USeparator: true,
    UInput: true,
    CroutonPillNotice: { template: '<div data-pill-notice />' }
  }

  function mountTheme() {
    return mount(TeamThemeSettings as any, {
      props: { hideHeader: true },
      global: { stubs: { ...stubs, ...themeStubs }, mocks: tMocks }
    })
  }

  // covers: T1
  it('(o) Team › Uiterlijk with hideHeader: one bar, one ☰ pair, no second heading', async () => {
    const w = await mountTeamPage('Uiterlijk', TeamThemeSettings, true, themeStubs, tMocks)
    expectOneBar(w, 'Uiterlijk')
    expect(w.findAll('h3')).toHaveLength(0)
  })

  // covers: T1
  it('(p) Team › Uiterlijk without hideHeader: the component\'s own heading is back', async () => {
    const w = await mountTeamPage('Uiterlijk', TeamThemeSettings, false, themeStubs, tMocks)
    expectOneBar(w, 'Uiterlijk')
    expect(w.findAll('h3')).toHaveLength(1)
  })

  // covers: T1
  it('(q) Uiterlijk: a colour change lights hasChanges/canSave with no pill notice; undo greys them again', async () => {
    const w = mountTheme()
    await flushPromises()
    const vm = w.vm as any
    expect(vm.hasChanges).toBe(false)
    expect(vm.canSave).toBe(false)

    await w.findAll('[data-swatch]')[0]!.trigger('click')
    expect(vm.hasChanges).toBe(true)
    expect(vm.canSave).toBe(true)
    expect(w.find('[data-pill-notice]').exists()).toBe(false)

    vm.undo()
    await flushPromises()
    expect(vm.hasChanges).toBe(false)
    expect(vm.canSave).toBe(false)
  })

  // covers: T1
  it('(r) Uiterlijk: the own-theme switch is saved, and the bar greys again after save', async () => {
    const w = mountTheme()
    await flushPromises()
    const vm = w.vm as any

    await w.find('[data-switch]').setValue(false)
    expect(vm.hasChanges).toBe(true)

    await vm.save()
    await flushPromises()
    expect(lastTheme.updateTheme).toHaveBeenCalledTimes(1)
    expect(lastTheme.updateTheme).toHaveBeenCalledWith(expect.objectContaining({ allowUserThemes: false }))
    expect(vm.hasChanges).toBe(false)
    expect(vm.canSave).toBe(false)
  })

  // covers: T4
  it('(b) Bookings › Locaties with pageHeader meta: the viewer\'s bar is the only bar, full width', async () => {
    route.meta = { pageHeader: true }
    const Viewer = await ViewerP
    const Locations = defineComponent({ setup: () => () => h(Viewer, { collectionName: 'locations' }) })
    const w = await mountInPanel(Locations)
    const { navs, collapses } = counts(w)
    expect(navs).toHaveLength(1)
    expect(collapses).toHaveLength(1)
    const nav = navs[0]!
    expect(nav.element.contains(collapses[0]!.element)).toBe(true)
    expect(nav.attributes('data-toggle')).toBe('true')
    expect(nav.text()).toContain('Locations')
    expect(nav.element.closest('.max-w-5xl')).toBeNull()
  })

  // covers: T4
  it('(c) admin collection page: #leading = UDashboardSidebarToggle → exactly one Toggle, viewer bar data-toggle=false', async () => {
    const Viewer = await ViewerP
    const w = mount(Viewer, {
      props: { collectionName: 'locations' },
      slots: { leading: '<UDashboardSidebarToggle />' },
      global: { stubs, components }
    })
    await flushPromises()
    const { navs, toggles } = counts(w)
    expect(navs).toHaveLength(1)
    expect(toggles).toHaveLength(1)
    expect(w.findAll('[data-sidebar-toggle]')).toHaveLength(1)
    expect(navs[0]!.attributes('data-toggle')).toBe('false')
    // Create in the bar runs the viewer's create action
    await w.find('button.hidden.sm\\:inline-flex').trigger('click')
    expect(act).toHaveBeenCalledWith('create', undefined, undefined)
  })

  // covers: T7
  it('the viewer\'s phone import button keeps its name for screen readers (sr-only, not hidden)', async () => {
    const Viewer = await ViewerP
    const w = mount(Viewer, {
      props: { collectionName: 'locations' },
      global: { stubs, components }
    })
    await flushPromises()
    const importBtn = w.find('button[icon="i-lucide-upload"]')
    expect(importBtn.exists()).toBe(true)
    expect(importBtn.text()).toContain('common.import')
    const label = importBtn.find('span')
    expect(label.classes()).toEqual(expect.arrayContaining(['sr-only', 'sm:not-sr-only']))
    expect(label.classes()).not.toContain('hidden')
  })
})

// Bookings section (#5003): every page under bookings.vue's TabsPanel draws one
// bar of its own — a CroutonPageHeader, or the CollectionViewer's on the two
// collection pages — so the section bar steps aside and no second title remains.
const bookingsPage = (f: string) => readFileSync(fileURLToPath(new URL('../../../crouton-bookings/app/pages/admin/[team]/bookings/' + f, import.meta.url)), 'utf8')
const BOOKINGS_PAGES = ['locations.vue', 'settings.vue', 'email-logs.vue', 'email-templates.vue', 'index.vue']

describe('Bookings pages: one bar each', () => {
  // covers: T1
  it.each(BOOKINGS_PAGES)('(s) %s declares pageHeader: true', (f) => {
    expect(bookingsPage(f)).toContain('pageHeader: true')
  })

  // covers: T2
  it.each(BOOKINGS_PAGES)('(t) %s has no second big title', (f) => {
    const src = bookingsPage(f)
    expect(src).not.toContain('<h1')
    expect(src).not.toContain('text-2xl font-bold')
  })

  // covers: T3
  it.each(['email-logs.vue', 'email-templates.vue', 'index.vue'])('(u) %s draws its own CroutonPageHeader', (f) => {
    expect(bookingsPage(f)).toContain('<CroutonPageHeader')
  })

  // covers: T3
  it.each(['locations.vue', 'settings.vue'])('(u) %s uses only the CollectionViewer\'s bar', (f) => {
    const src = bookingsPage(f)
    expect(src).toContain('<CroutonCollectionViewer')
    expect(src).not.toContain('<CroutonPageHeader')
  })
})

// Kassa section (#5026): kassa's own section page (the "Kassa" bar + link row) is
// gone, the seven list pages show their collection through the viewer's one bar,
// kassa's Evenementen draws its own bar, and the collections carry their menu name.
const salesPage = (f: string) => readFileSync(fileURLToPath(new URL('../../../crouton-sales/app/pages/admin/[team]/sales/' + f, import.meta.url)), 'utf8')
const kassaFile = (p: string) => fileURLToPath(new URL('../../../../apps/kassa/app/' + p, import.meta.url))
const SALES_LIST_PAGES = ['events/index.vue', 'products.vue', 'categories.vue', 'orders.vue', 'locations.vue', 'printers.vue', 'clients.vue']
const SALES_LABELS: Record<string, string> = {
  salesEvents: 'sales.sidebar.events',
  salesProducts: 'sales.sidebar.products',
  salesCategories: 'sales.sidebar.categories',
  salesOrders: 'sales.orders.title',
  salesLocations: 'sales.sidebar.locations',
  salesPrinters: 'sales.sidebar.printers',
  salesClients: 'sales.sidebar.clients'
}

describe('Kassa pages: one bar each', () => {
  // covers: T1
  it.each(SALES_LIST_PAGES)('(v) %s uses the viewer with its own bar', (f) => {
    const src = salesPage(f)
    expect(src).toContain('pageHeader: true')
    expect(src).toContain('<CroutonCollectionViewer')
    expect(src).not.toContain('<CroutonPageHeader')
    expect(src).not.toContain('<Sales')
  })

  // covers: T2
  it('(w) Kassa collections carry their menu name', async () => {
    (globalThis as any).defineAppConfig = (c: any) => c
    const { default: cfg } = await import('../../../crouton-sales/app/app.config')
    for (const [name, key] of Object.entries(SALES_LABELS))
      expect((cfg as any).croutonCollections[name].adminNav).toEqual({ label: key })
  })

  // covers: T3
  it('(x) kassa\'s events page draws its own bar', () => {
    const src = readFileSync(kassaFile('pages/admin/[team]/sales/events/index.vue'), 'utf8')
    expect(src).toContain('pageHeader: true')
    expect(src).toContain('<CroutonPageHeader')
    expect(src).toContain('<CroutonImportButton')
    expect(src).toContain('NuxtLink')
    expect(src).not.toContain('<h1')
  })

  // covers: T4
  it('(y) kassa uses the shared section page', () => {
    expect(existsSync(kassaFile('pages/admin/[team]/sales.vue'))).toBe(false)
  })

  // covers: T1 (#5041)
  it.each(['devices.vue', 'helpers.vue', 'events/[slug]/index.vue'])('(z1) %s draws one bar and no own heading', (f) => {
    const src = salesPage(f)
    expect(src).toContain('pageHeader: true')
    expect(src).toContain('<CroutonPageHeader')
    expect(src).not.toContain('<h1')
    expect(src).not.toContain('<h2')
  })

  // covers: T2 (#5041)
  it('(z2) devices hides the component heading; kassa\'s import button folds to its icon on a phone', () => {
    expect(salesPage('devices.vue')).toContain('hide-header')
    const src = readFileSync(kassaFile('pages/admin/[team]/sales/events/index.vue'), 'utf8')
    const start = src.indexOf('<CroutonImportButton')
    const end = src.indexOf('</CroutonImportButton>')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const slice = src.slice(start, end)
    expect(slice).toContain('sr-only sm:not-sr-only')
    expect(slice).toContain('variant="ghost"')
  })
})
