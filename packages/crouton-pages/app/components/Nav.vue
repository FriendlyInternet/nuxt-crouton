<script setup lang="ts">
import type { NavigationMenuItem, DropdownMenuItem } from '@nuxt/ui'
import { buildAdminMenuGroups } from '../utils/admin-menu'

/**
 * Pages Navigation Component
 *
 * Two-pill floating nav:
 * - Left pill: Page navigation links (hidden when only 1 page)
 * - User pill (bottom-left): account, language, dark mode, theme
 *
 * Responsive behavior:
 * - Desktop (md+): Full horizontal pills
 * - Mobile: condensed pill with a menu button; its popover holds a vertical
 *   UNavigationMenu (main pages, and their sub-pages folded under a trigger)
 *
 * @example
 * <CroutonPagesNav />
 */

const { navigation, isLoading, isActive } = useNavigation()
const { currentTeam } = useTeam()
// "Manage site" is for people who may edit pages: `pages:edit` (#4105).
// Browser-only — the HTML may sit in a cache, so a server-resolved permission
// must not be baked into it.
const canEdit = useCan('pages:edit', { server: false })
const { teamSlug: teamSlugRef, teamId: teamIdRef } = useTeamContext()
const { appsList, getAppAllRoutes } = useCroutonApps()
const { adminCollections } = useCroutonCollectionsNav()
const { t } = useT()

// Mobile drawer state
const drawerOpen = ref(false)

// Close drawer when navigating (only for leaf items, not accordion expand)
const closeDrawer = () => {
  drawerOpen.value = false
}

// Transform navigation data to UNavigationMenu format
const menuItems = computed<NavigationMenuItem[]>(() => {
  if (!navigation.value) return []

  return navigation.value.map((item: any) => ({
    label: item.title || item.slug,
    icon: item.icon,
    to: item.path,
    active: isActive(item),
    onSelect: item.children?.length ? undefined : closeDrawer,
    children: item.children?.length
      ? item.children.map((child: any) => ({
          label: child.title || child.slug,
          icon: child.icon,
          to: child.path,
          onSelect: closeDrawer
        }))
      : undefined
  }))
})

// Phone menu (#5738): a main page with sub-pages becomes a fold-open trigger (no link,
// open when the current page is inside it) whose first entry is the main page itself,
// then its sub-pages. Every link closes the menu. The computer menu keeps `menuItems`.
const mobileMenuItems = computed<NavigationMenuItem[]>(() =>
  menuItems.value.map((item) => {
    if (!item.children?.length) {
      return { label: item.label, icon: item.icon, to: item.to, active: item.active, onSelect: closeDrawer }
    }
    return {
      label: item.label,
      icon: item.icon,
      type: 'trigger' as const,
      defaultOpen: !!item.active,
      children: [
        { label: item.label, to: item.to, exact: true, onSelect: closeDrawer },
        ...item.children
      ]
    }
  })
)

// Team logo in the public header (#2259). Read from the shared site settings
// that crouton-admin's team-theme plugin loads (SSR) — no hard dependency.
const siteSettings = useState<Record<string, any> | null>('team-site-settings', () => null)
const teamLogo = computed<string | null>(() => siteSettings.value?.teamLogo || null)
const homePath = computed(() => (menuItems.value[0]?.to as string | undefined) ?? '/')

// Per-page chrome flags (set by the public page route from page.config —
// e.g. a volunteer-facing kassa page hides the member login). The
// pill's language/dark-mode menu stays reachable even then.
const pageChrome = useState<{ hideNav: boolean, hideAuthControls: boolean }>('pageChrome', () => ({ hideNav: false, hideAuthControls: false }))

// Show left pill only when more than 1 page and the page doesn't hide it
const showPageNav = computed(() => menuItems.value.length > 1 && !pageChrome.value.hideNav)

// Pill action slot — other layers push icon buttons here (e.g. pages' own
// "edit this page" pencil); rendered in the pill next to the appearance
// controls. See useCroutonNavPill.
const { visibleActions: navPillActions } = useCroutonNavPill()

// Admin menu items (built by buildAdminMenuGroups in app/utils/admin-menu.ts).
// Surfaced inside the user pill's menu as a "Manage site" submenu (admins only).
const adminPrefix = computed(() => {
  const teamParam = teamSlugRef.value || teamIdRef.value || currentTeam.value?.slug || ''
  return teamParam ? `/admin/${teamParam}` : '/admin'
})

const adminDropdownItems = computed<DropdownMenuItem[][]>(() =>
  buildAdminMenuGroups({
    prefix: adminPrefix.value,
    t,
    collections: adminCollections.value,
    appRoutes: appsList.value.map(app => getAppAllRoutes(app.id))
  })
)

const manageSiteItems = computed<DropdownMenuItem[]>(() =>
  canEdit.value && currentTeam.value?.slug
    ? [{ label: t('pages.nav.manageSite'), icon: 'i-lucide-settings', children: adminDropdownItems.value }]
    : []
)

// Shared pill styles
// `pointer-events-auto` belongs HERE, on the visible pill — not on the wrapper's
// direct children (#1842). The wrapper spans the full viewport width when docked
// top (`inset-x-0`), and its child is only a flex row that right-aligns this
// pill. Re-enabling pointer events at that level put an invisible, full-width,
// z-50 click-catcher across the top of every page, swallowing clicks on whatever
// sat beneath it — the workspace pane headers' ✕ and filter buttons, in the
// report that found this.
const pillClass = 'pointer-events-auto flex items-center gap-1 bg-muted/80 backdrop-blur-sm rounded-full border border-default shadow-lg shadow-neutral-950/5'

// Full-screen pages (kassa and friends) own the whole viewport top — the
// pills dock to the bottom-left corner there instead of reserving a top
// strip. Same 'pageLayout' state the route publishes and the layout reads.
const pageLayout = useState<'default' | 'full-height' | 'full-screen'>('pageLayout', () => 'default')
const dockBottom = computed(() => pageLayout.value === 'full-screen')

// The page editor's preview frame (/pages-preview) sets this: no account button
// inside the frame (#4701). Real pages keep the pill.
const pagesPreview = useState<boolean>('pagesPreview', () => false)

// While an edit panel is open the layout's status bar shows messages, so the pill keeps quiet (#5685)
const editPanelOpen = usePublicEditPanelOpen()

// User pill: bottom-left (fixed), or the left end of the dock on full-screen pages.
// The pill's single root takes the class, so no wrapper div is needed.
const userPill = computed(() => {
  if (pagesPreview.value) return null
  return dockBottom.value
    ? { placement: 'inline' as const, class: 'pointer-events-auto order-first' }
    : { placement: 'fixed' as const, class: 'pointer-events-auto' }
})
</script>

<template>
  <!-- Mobile top hugs the viewport edge so the pill centers on a slim header
       line right under it (in portrait Safari the webview already starts
       below the status bar — env(safe-area-inset-top) is 0 there; the max()
       keeps it clear of the notch in standalone/PWA mode). -->
  <div
    class="fixed z-50 pointer-events-none"
    :class="dockBottom
      ? 'bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 sm:left-6'
      : 'top-[max(0.25rem,env(safe-area-inset-top))] sm:top-6 inset-x-0 px-4 sm:px-6'"
  >
    <!-- Loading state -->
    <template v-if="isLoading">
      <div class="relative flex items-center justify-center">
        <div :class="[pillClass, 'px-4 py-2']">
          <USkeleton class="h-6 w-16 rounded-full" />
          <USkeleton class="h-6 w-16 rounded-full" />
          <USkeleton class="h-6 w-16 rounded-full" />
        </div>
      </div>
    </template>

    <!-- Desktop vs mobile is decided by CSS breakpoints (md = 768px), not JS:
         the server can't know the viewport, so a JS switch rendered the mobile
         wrapper on SSR and hydration kept its left alignment on desktop. -->
    <div
      v-else
      class="relative flex items-center"
      :class="dockBottom ? 'gap-2' : (showPageNav ? 'justify-start md:justify-center' : 'justify-end')"
    >
      <!-- Desktop: center pill with the page links (hidden when ≤1 page) -->
      <div v-if="showPageNav" :class="[pillClass, 'px-4 hidden md:flex']">
        <NuxtLink v-if="teamLogo" :to="homePath" class="shrink-0 flex items-center pe-2 me-1 border-e border-default">
          <img :src="teamLogo" :alt="currentTeam?.name || ''" class="h-6 w-auto max-w-28 object-contain">
        </NuxtLink>
        <UNavigationMenu
          :items="menuItems"
          variant="link"
          color="neutral"
          :ui="{
            link: 'px-2 py-1',
            linkLeadingIcon: 'hidden',
            childLinkLabel: 'whitespace-nowrap'
          }"
        />
      </div>

      <!-- Mobile: left pill with hamburger + popover nav (hidden when ≤1 page) -->
      <div v-if="showPageNav" :class="[pillClass, 'px-2 py-1 md:hidden']">
        <NuxtLink v-if="teamLogo" :to="homePath" class="shrink-0 flex items-center ps-1 pe-1">
          <img :src="teamLogo" :alt="currentTeam?.name || ''" class="h-6 w-auto max-w-24 object-contain">
        </NuxtLink>
        <UPopover
          v-model:open="drawerOpen"
          :content="{ side: 'bottom', align: 'start', sideOffset: 8 }"
          :ui="{ content: 'max-h-[var(--reka-popover-content-available-height)] max-w-[var(--reka-popover-content-available-width)] overflow-y-auto' }"
        >
          <UButton
            :icon="drawerOpen ? 'i-lucide-x' : 'i-lucide-menu'"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="t('pages.nav.openMenu')"
          />

          <template #content>
            <UNavigationMenu :items="mobileMenuItems" orientation="vertical" class="p-1 min-w-48" />
          </template>
        </UPopover>
      </div>

      <!-- User pill: bottom-left (fixed), or the left end of the dock on full-screen pages -->
      <ClientOnly>
        <CroutonUserPill v-if="userPill" :class="userPill.class" :placement="userPill.placement" :extra-items="manageSiteItems" :floating-status="!editPanelOpen" />
      </ClientOnly>

      <!-- Package-contributed pill actions (e.g. the edit-page pencil).
           Client-only: actions are registered on mount. -->
      <ClientOnly>
        <div v-if="navPillActions.length" :class="[pillClass, 'px-2 py-1', showPageNav && !dockBottom && 'absolute right-0']">
          <UButton
            v-for="action in navPillActions"
            :key="action.id"
            :icon="action.icon"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="action.label"
            @click="action.onSelect"
          />
        </div>
      </ClientOnly>
    </div>
  </div>
</template>
