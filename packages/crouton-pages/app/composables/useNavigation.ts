/**
 * Navigation Composable
 *
 * Builds navigation from published pages in the pagesPages collection.
 * Supports hierarchical navigation with parent-child relationships.
 * A collection binder's items are loaded with useAsyncData (key
 * `crouton-pages:nav-binders:<team>`), so they are in the server's HTML (#5723).
 *
 * @example
 * ```vue
 * <script setup>
 * const { navigation, flatNavigation, isLoading } = useNavigation()
 * </script>
 *
 * <template>
 *   <nav v-if="!isLoading">
 *     <template v-for="item in navigation" :key="item.id">
 *       <NuxtLink :to="item.path">{{ item.title }}</NuxtLink>
 *       <template v-if="item.children?.length">
 *         <NuxtLink
 *           v-for="child in item.children"
 *           :key="child.id"
 *           :to="child.path"
 *         >
 *           {{ child.title }}
 *         </NuxtLink>
 *       </template>
 *     </template>
 *   </nav>
 * </template>
 * ```
 */
export interface NavigationItem {
  id: string
  title: string
  slug: string
  path: string
  icon?: string
  pageType: string
  depth: number
  order: number
  children?: NavigationItem[]
  /** True for virtual items generated from collection binder pages */
  isVirtual?: boolean
}

import { buildBinderItemPath, buildPagePath, buildSlugPath, type MinimalPage } from '../utils/page-path'
import { binderListParams, binderShowsItem, listOf, navBinderRow } from '../utils/binder-groups'

// Published pages that should show in navigation.
// Footer pages are excluded — they are rendered separately via useFooterPage().
// Note: 'admin' visibility is NOT excluded here — the server only returns
// admin pages to admins (see pages.get.ts), so when they reach the client
// they're meant to appear in the front nav for that admin.
function isNavPage(p: any): boolean {
  return p.status === 'published' &&
    p.showInNavigation !== false &&
    p.visibility !== 'hidden' &&
    p.pageType !== 'pages:footer'
}

// A published binder page with a collection that shows in navigation.
function isNavBinder(p: any): boolean {
  return p.pageType === 'pages:collection-binder' && !!p.config?.collection && isShownPublished(p)
}

function isShownPublished(p: any): boolean {
  return p.status === 'published' && p.showInNavigation !== false
}

// Binder pages whose collection items show in the menu.
function navBinders(pages: unknown): any[] {
  return Array.isArray(pages) ? pages.filter(isNavBinder) : []
}

// The binder filter's field, when it names one.
function filterFieldOf(config: any): string | undefined {
  const field = config?.filter?.field
  return typeof field === 'string' ? field : undefined
}

// Build the tree. A page whose parent isn't in the nav set is excluded
// (its parent was hidden from navigation).
function buildTree(items: Array<NavigationItem & { parentId?: string }>) {
  const rootItems: NavigationItem[] = []
  const itemMap = new Map<string, NavigationItem>(items.map(item => [item.id, { ...item, children: [] }]))
  for (const item of items) placeInTree(itemMap.get(item.id)!, item.parentId, itemMap, rootItems)
  return { rootItems, itemMap }
}

function placeInTree(current: NavigationItem, parentId: string | undefined, itemMap: Map<string, NavigationItem>, rootItems: NavigationItem[]) {
  const parent = parentId ? itemMap.get(parentId) : undefined
  if (parent) parent.children!.push(current)
  else if (!parentId?.trim()) rootItems.push(current)
  // else: parentId is set but parent not in nav — exclude this child
}

// Sort real pages by order at each level
function sortByOrder(items: NavigationItem[]) {
  items.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  for (const item of items) {
    if (item.children) sortByOrder(item.children)
  }
}

// A collection row's menu title: the translated display field, then title/name/id.
function binderItemTitle(item: any, translated: string): string {
  return String(translated || item.title || item.name || item.id)
}

export function useNavigation(teamSlug?: MaybeRef<string | null>) {
  const route = useRoute()
  // Use the safe useT() wrapper rather than raw useI18n(): on public routes the
  // i18n auto-import can be unavailable (SSR), which throws "useI18n is not
  // defined". useT() catches that internally and still exposes a locale ref.
  const { locale: i18nLocale, tContent } = useT()
  const collections = useCollections()
  const { teamId } = useTeamContext()
  const { hideTeamInLinks, hideLocaleInUrl } = useDomainContext()

  // Detect public context: not in admin route
  const isPublicContext = computed(() => !route.path.includes('/admin/'))

  // Pages config
  const runtimeConfig = useRuntimeConfig()
  const pagesConfig = (runtimeConfig.public?.croutonPages as any) as { defaultLocale?: string } | undefined

  // Default team slug from auth config (for locale/custom routing modes without auth)
  const defaultTeamSlug = (runtimeConfig.public?.crouton as any)?.auth?.teams?.defaultTeamSlug as string | undefined

  // Locale with fallback — i18n locale may be empty during hydration
  const locale = computed(() => i18nLocale.value || pagesConfig?.defaultLocale || 'en')

  // Resolve team from prop, route, or domain context
  // Prefer route param (slug) over teamId for API calls — teamId may switch from slug
  // to UUID after auth loads during hydration, causing useFetch payload mismatch and
  // an empty navigation flash (or permanent loss when no setLocale retrigger occurs).
  const routeTeam = computed(() => {
    const param = route.params.team
    if (typeof param !== 'string') return null
    return param
  })
  const team = computed(() => {
    const teamValue = toValue(teamSlug)
    if (teamValue) return teamValue
    return routeTeam.value || teamId.value || defaultTeamSlug || null
  })

  // Forward the auth cookie on SSR so the endpoint can see the session and return
  // members/admin pages for a logged-in user. Without this the server-side fetch
  // is anonymous (public pages only), and the client reuses that payload — so an
  // admin's members/admin pages never reach the nav.
  const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

  // Fetch published pages for the team with locale for translated titles/slugs.
  // The whole return is kept so the binder lists can wait for it (#5723).
  const pagesFetch = useFetch(() => {
    if (!team.value || RESERVED_PREFIXES.includes(team.value)) return null as any
    return `/api/teams/${team.value}/pages`
  }, {
    query: { locale },
    headers: requestHeaders,
    default: () => [],
    transform: (data: any) => data?.data || data || []
  })
  const { data: pages, pending: isLoading, refresh } = pagesFetch

  // Binder pageId → trimmed list rows, loaded with useAsyncData so the server waits
  // for them and the browser reuses the result (#5723). The key holds the team only:
  // the page list isn't loaded yet when the key is made on the server, so binder ids
  // (or the language) would give the browser another key. Every useNavigation() on a
  // page shares one entry: `dedupe: 'defer'` joins a running load, and getCachedData
  // hands back the stored result for the first load on the server or while
  // hydrating — never for a manual refresh. Titles and paths are built in the
  // `navigation` computed so they follow the current language (#4450).
  const binderKey = computed(() => `crouton-pages:nav-binders:${team.value ?? ''}`)
  const { data: binderData, refresh: refreshBinders } = useAsyncData(binderKey, loadAllBinders, {
    default: () => ({}),
    dedupe: 'defer',
    getCachedData: (key: string, nuxtApp: any, ctx: { cause: string }) =>
      ctx.cause === 'initial' && (import.meta.server || nuxtApp.isHydrating) ? nuxtApp.payload.data[key] : undefined
  })
  const binderRawItems = computed<Record<string, any[]>>(() => (binderData.value as Record<string, any[]> | null) ?? {})

  // Refresh navigation when pages collection is mutated (reorder, move, create, update, delete):
  // first the page list, then the binder lists.
  useMutationListener(async (event) => {
    if (event?.collection === 'pagesPages') {
      await refresh()
      await refreshBinders()
    }
  })

  // In the browser, a binder that only shows up later (the team became known, a page
  // was published) gets its items then. A language switch keeps the same ids → no fetch.
  watchLateBinders()
  function watchLateBinders() {
    // Checks `import.meta.server`, not `import.meta.client`: vitest only defines the former
    if (import.meta.server) return
    watch(() => navBinders(pages.value).map(b => b.id).join(','), (ids) => {
      if (ids && ids.split(',').some(id => !(id in binderRawItems.value))) refreshBinders()
    })
  }

  // All of the team's binder lists: { [binderId]: rows }. No team or a reserved prefix → no request.
  async function loadAllBinders(): Promise<Record<string, any[]>> {
    const t = team.value
    if (!t || RESERVED_PREFIXES.includes(t)) return {}
    await pagesFetch
    const binders = navBinders(pages.value)
    const lists = await Promise.all(binders.map(loadBinderRows))
    return Object.fromEntries(binders.map((b, i) => [b.id, lists[i]!]))
  }

  // Fetch one binder's list, trimmed to the fields the menu reads. A failed list → no items.
  async function loadBinderRows(binder: any): Promise<any[]> {
    const apiPath = collections.getConfig(binder.config.collection)?.apiPath
    if (!apiPath) return []

    const url = binderListUrl(binder, apiPath)
    const titleField = titleFieldOf(binder.config.collection)
    const filterField = filterFieldOf(binder.config)
    try {
      const response = await $fetch<any>(url, binderRequestOptions(binder, url))
      return listOf(response).map(item => navBinderRow(item, titleField, filterField))
    } catch {
      return []
    }
  }

  // Same sort/order as the binder page's own list, so the menu matches it (#4450).
  // A non-public binder's team request carries the visitor's cookie on the server.
  function binderRequestOptions(binder: any, url: string): Record<string, any> {
    const opts: Record<string, any> = { query: binderListParams(binder.config) }
    if (requestHeaders && url.startsWith('/api/teams/')) opts.headers = requestHeaders
    return opts
  }

  // Use public endpoint when binder page visibility is public and we're on a public route
  function binderListUrl(binder: any, apiPath: string): string {
    const usePublicEndpoint = isPublicContext.value && binder.visibility === 'public'
    return usePublicEndpoint
      ? `/api/public/${team.value}/${binder.config.collection}`
      : `/api/teams/${team.value}/${apiPath}`
  }

  // One page row → NavigationItem; path is the nested slug chain
  // (/{team}/{locale}/{parent}/{child}), resolved via the shared helper.
  function pageToItem(p: any, pagesById: Map<string, MinimalPage>): NavigationItem & { parentId?: string } {
    return {
      id: p.id,
      title: p.title,
      slug: p.slug,
      path: buildPagePath({
        hideTeamInUrl: hideTeamInLinks.value,
        hideLocaleInUrl: hideLocaleInUrl.value,
        team: team.value,
        locale: locale.value,
        slugPath: buildSlugPath(pagesById.get(p.id)!, pagesById, locale.value)
      }),
      icon: p.icon,
      pageType: p.pageType,
      depth: p.depth || 0,
      order: p.order || 0,
      parentId: p.parentId
    }
  }

  // One collection row → virtual menu item under its binder, titled and linked
  // in the current language (#4450).
  function binderItemFor(binder: any, binderPath: string, item: any, titleField: string): NavigationItem {
    return {
      id: `virtual-${binder.id}-${item.id}`,
      title: binderItemTitle(item, tContent(item, titleField, locale.value)),
      slug: item.id,
      // Readable slug for an opted-in binder (nav row `slugAddresses`), else the id (#5377).
      path: buildBinderItemPath(binderPath, item, { locale: locale.value, slugAddresses: !!binder.slugAddresses }),
      pageType: 'virtual-binder-item',
      depth: (binder.depth || 0) + 1,
      order: item.order ?? 0,
      isVirtual: true
    }
  }

  // Append virtual binder items after the binder's real (already sorted) children,
  // in the server's (binder sort) order; nothing sorts them afterwards (#4450).
  function appendBinderItems(itemMap: Map<string, NavigationItem>, allPages: any[]) {
    for (const [binderId, rawItems] of Object.entries(binderRawItems.value)) {
      const binderItem = itemMap.get(binderId)
      const binder = allPages.find((p: any) => p.id === binderId)
      if (binderItem && binder) appendItemsTo(binderItem, binder, rawItems)
    }
  }

  function titleFieldOf(collection: string): string {
    return collections.getConfig(collection)?.display?.title || 'title'
  }

  function appendItemsTo(binderItem: NavigationItem, binder: any, rawItems: any[]) {
    const titleField = titleFieldOf(binder.config?.collection)
    const children = binderItem.children!
    // Only the items this binder's filter shows (#4426) — the team lists don't filter
    const virtual = rawItems
      .filter(item => binderShowsItem(binder.config, item))
      .map(item => binderItemFor(binder, binderItem.path, item, titleField))
    // Only add if no real page-tree child with the same id exists
    children.push(...virtual.filter(v => !children.some(c => c.id === v.id)))
  }

  // Build hierarchical navigation tree
  const navigation = computed<NavigationItem[]>(() => {
    if (!pages.value || !Array.isArray(pages.value)) return []
    const allPages = pages.value as any[]

    // Index ALL returned pages by id so a child's nested URL can include the
    // slugs of ancestors that are themselves hidden from navigation.
    const pagesById = new Map<string, MinimalPage>()
    for (const p of allPages) {
      pagesById.set(p.id, { id: p.id, slug: p.slug, parentId: p.parentId })
    }

    const items = allPages.filter(isNavPage).map(p => pageToItem(p, pagesById))
    const { rootItems, itemMap } = buildTree(items)
    sortByOrder(rootItems)
    appendBinderItems(itemMap, allPages)

    return rootItems
  })

  // Flat navigation (no hierarchy, just a list)
  const flatNavigation = computed<NavigationItem[]>(() => {
    const flatten = (items: NavigationItem[]): NavigationItem[] => {
      return items.reduce((acc, item) => {
        acc.push(item)
        if (item.children?.length) {
          acc.push(...flatten(item.children))
        }
        return acc
      }, [] as NavigationItem[])
    }
    return flatten(navigation.value)
  })

  // Check if current route matches a navigation item
  const isActive = (item: NavigationItem) => {
    return route.path === item.path || route.path.startsWith(`${item.path}/`)
  }

  // Get current page from navigation
  const currentPage = computed(() => {
    return flatNavigation.value.find(item => isActive(item))
  })

  return {
    /** Hierarchical navigation tree */
    navigation,
    /** Flat list of all navigation items */
    flatNavigation,
    /** Whether navigation is loading */
    isLoading,
    /** Current active page */
    currentPage,
    /** Check if a navigation item is active */
    isActive,
    /** Refresh navigation data */
    refresh,
    /** Current team slug */
    team
  }
}
