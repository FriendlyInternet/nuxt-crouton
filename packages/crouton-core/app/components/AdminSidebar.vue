<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

// Check if TeamSwitcher is available (from nuxt-crouton-auth)
const hasTeamSwitcher = ref(false)
const TeamSwitcherComponent = shallowRef<ReturnType<typeof resolveComponent> | null>(null)

onMounted(() => {
  // Resolve TeamSwitcher (always resolve — the component handles showSwitcher:false internally)
  const teamSwitcher = resolveComponent('TeamSwitcher')
  if (typeof teamSwitcher !== 'string') {
    TeamSwitcherComponent.value = teamSwitcher
    hasTeamSwitcher.value = true
  }
})

interface Props {
  /**
   * The type of admin context: 'team' for team admin, 'super' for super admin
   * @default 'team'
   */
  context?: 'team' | 'super'
}

const props = withDefaults(defineProps<Props>(), {
  context: 'team'
})

// Try to use theme variant if available (from nuxt-crouton-themes)
const themeHelpers = computed(() => {
  try {
    // @ts-ignore - composable only exists when the crouton-themes layer is extended
    const switcher = useThemeSwitcher?.()
    if (switcher) {
      return {
        variant: switcher.variant?.value,
        getVariant: switcher.getVariant
      }
    }
  } catch {
    // Themes not installed
  }
  return {
    variant: undefined,
    getVariant: (base: string) => base
  }
})

const getVariant = (base: string) => themeHelpers.value.getVariant(base)

// Translation support
const { t } = useT()

// Translate with graceful fallback — vue-i18n wraps missing keys in brackets
function tLabel(label: string): string {
  const translated = t(label)
  if (translated.startsWith('[') && translated.endsWith(']')) return label
  return translated
}

// Get team context (for team admin)
const { teamSlug: teamSlugRef, teamId: teamIdRef, hasTeamContext } = useTeamContext()
const route = useRoute()

// Get auto-discovered app routes
const { topLevelApps, getAppAllRoutes } = useCroutonApps()

// Get registered collections for admin navigation (grouped by kind)
const { collectionsByKind, topLevelCollections } = useCroutonCollectionsNav()

// Build URL based on context
const buildAdminUrl = (path: string): string => {
  if (props.context === 'super') {
    return `/super-admin${path}`
  }
  const teamParam = teamSlugRef.value || teamIdRef.value || ''
  return teamParam ? `/admin/${teamParam}${path}` : `/admin${path}`
}

// Build app groups - each registered app becomes a navigation group
const appGroups = computed<NavigationMenuItem[]>(() => {
  if (props.context === 'super') return [] // Super admin doesn't use app groups

  const groups: NavigationMenuItem[] = []

  for (const app of topLevelApps.value) {
    // Landing route: single clickable app header, ignore all other routes
    if (app.landingRoute) {
      const fullPath = buildAdminUrl(app.landingRoute.path)
      const isExactMatch = route.path === fullPath || route.path === `${fullPath}/`
      groups.push({
        value: `app:${app.id}`,
        label: tLabel(app.name),
        icon: app.icon,
        to: fullPath,
        active: isExactMatch,
        ...(app.landingRoute.badge !== undefined && { badge: String(app.landingRoute.badge) })
      })
      continue
    }

    const allRoutes = getAppAllRoutes(app.id)
    if (allRoutes.length === 0) continue

    // Convert routes to navigation items
    const routeItems: NavigationMenuItem[] = allRoutes.map(appRoute => {
      const fullPath = buildAdminUrl(appRoute.path)
      // Exact match: current path equals the route path (with or without trailing slash)
      const isExactMatch = route.path === fullPath || route.path === `${fullPath}/`
      return {
        label: tLabel(appRoute.label),
        icon: appRoute.icon,
        to: fullPath,
        active: isExactMatch,
        ...(appRoute.badge !== undefined && { badge: String(appRoute.badge) })
      }
    })

    // Single-item apps: clickable group header (app name + icon) linking to the route
    if (routeItems.length === 1) {
      const singleRoute = routeItems[0]!
      groups.push({
        value: `app:${app.id}`,
        label: tLabel(app.name),
        icon: app.icon,
        to: singleRoute.to,
        active: singleRoute.active,
        ...(singleRoute.badge !== undefined && { badge: singleRoute.badge })
      })
    } else {
      // Multi-item apps get a group header
      groups.push({
        value: `app:${app.id}`,
        label: tLabel(app.name),
        icon: app.icon,
        defaultOpen: true,
        children: routeItems
      })
    }
  }

  return groups
})

// Dashboard item (standalone at top)
const dashboardItem = computed<NavigationMenuItem | null>(() => {
  if (props.context === 'super') {
    return {
      label: t('admin.dashboard') || 'Dashboard',
      icon: 'i-lucide-shield-check',
      to: '/super-admin',
      active: route.path === '/super-admin' || route.path === '/super-admin/'
    }
  }

  const teamParam = teamSlugRef.value || teamIdRef.value || ''
  if (!teamParam) return null

  return {
    label: t('admin.dashboard') || 'Dashboard',
    icon: 'i-lucide-layout-dashboard',
    to: `/admin/${teamParam}`,
    active: route.path === `/admin/${teamParam}` || route.path === `/admin/${teamParam}/`
  }
})

// Team pages from crouton-admin's one list — same as the team.vue tabs, only
// pages this member can open (#4220). Called at setup, not inside the computed.
const teamAdminPageList = useTeamAdminPages()

// The Team group is only added once the sidebar is mounted in the browser. The
// server can already know the member's rights while the browser's first render
// does not yet, so drawing Team on the server made the two menus disagree; Vue
// does not repair that, and the groups below Team (Bookings → Locations) were
// left folded away (#4394). Both renders now leave Team out; it joins right
// after mount, and `openGroups` below unfolds it.
const isMounted = ref(false)
onMounted(() => { isMounted.value = true })

// Team group with sub-items (navigates to team section with horizontal tabs)
const teamItem = computed<NavigationMenuItem | null>(() => {
  if (props.context === 'super') {
    // Super Admin uses flat items, not a team group
    return null
  }

  const teamParam = teamSlugRef.value || teamIdRef.value || ''
  if (!teamParam) return null

  if (!isMounted.value) return null

  const children = toSidebarItems(teamAdminPageList.value, t, route.path)
  if (children.length === 0) return null

  return {
    value: 'team',
    label: t('navigation.team') || 'Team',
    icon: 'i-lucide-users',
    defaultOpen: true,
    children
  }
})

// Collection groups - registered crouton collections grouped by kind
const collectionGroups = computed<NavigationMenuItem[]>(() => {
  if (props.context === 'super') return []

  const teamParam = teamSlugRef.value || teamIdRef.value || ''
  if (!teamParam) return []

  const basePath = `/admin/${teamParam}/crouton`

  return collectionsByKind.value.map(group => ({
    value: `collections:${group.kind}`,
    label: t(`navigation.${group.kind}`) || group.label,
    icon: group.icon,
    defaultOpen: group.kind === 'content',
    children: group.items
      .map(col => ({ col, label: col.label }))
      .sort((a, b) => (a.col.order - b.col.order) || a.label.localeCompare(b.label))
      .map(({ col, label }) => ({
        label,
        icon: col.icon,
        to: `${basePath}/${col.name}`,
        active: route.path.includes(`${basePath}/${col.name}`)
      }))
  }))
})

// Top-level collections (adminNav.topLevel) - one entry each, at the start of
// the app area. The label is already final (useCollectionLabel), so no tLabel.
const topLevelCollectionItems = computed<NavigationMenuItem[]>(() => {
  if (props.context === 'super') return []

  const teamParam = teamSlugRef.value || teamIdRef.value || ''
  if (!teamParam) return []

  const basePath = `/admin/${teamParam}/crouton`

  return topLevelCollections.value.map(col => ({
    value: `top-collection:${col.name}`,
    label: col.label,
    icon: col.icon,
    to: `${basePath}/${col.name}`,
    active: route.path.includes(`${basePath}/${col.name}`)
  }))
})

// Super Admin core items (flat, no grouping)
const superAdminItems = computed<NavigationMenuItem[]>(() => {
  if (props.context !== 'super') return []

  return [
    {
      label: t('admin.users') || 'Users',
      icon: 'i-lucide-users',
      to: '/super-admin/users',
      active: route.path.includes('/super-admin/users')
    },
    {
      label: t('admin.teams') || 'Teams',
      icon: 'i-lucide-building-2',
      to: '/super-admin/teams',
      active: route.path.includes('/super-admin/teams')
    }
  ]
})

// View Site link (bottom of sidebar)
const viewSiteItem = computed<NavigationMenuItem | null>(() => {
  if (props.context === 'super') {
    return {
      label: t('navigation.viewSite') || 'View Site',
      icon: 'i-lucide-external-link',
      to: '/',
      target: '_blank'
    }
  }
  const teamParam = teamSlugRef.value || teamIdRef.value || ''
  if (!teamParam) return null
  return {
    label: t('navigation.viewSite') || 'View Site',
    icon: 'i-lucide-external-link',
    to: `/${teamParam}`,
    target: '_blank'
  }
})

// Navigation items - structured by domain/app
const navItems = computed<NavigationMenuItem[][]>(() => {
  const mainItems: NavigationMenuItem[] = []

  // 1. Dashboard (standalone at top)
  if (dashboardItem.value) {
    mainItems.push(dashboardItem.value)
  }

  // 2. For super admin: flat items (Users, Teams)
  if (props.context === 'super') {
    mainItems.push(...superAdminItems.value)
  }

  // 3. For team admin: Team group (Members, Invitations, Settings, Translations)
  if (teamItem.value) {
    mainItems.push(teamItem.value)
  }

  // 4. Collection groups by kind (Content, Media, Collections)
  mainItems.push(...collectionGroups.value)

  // 5. Top-level collections — own entries at the start of the app area
  mainItems.push(...topLevelCollectionItems.value)

  // 6. App groups (Bookings, etc.) - each app gets its own group
  mainItems.push(...appGroups.value)

  // Bottom items: View Site link
  const bottomItems: NavigationMenuItem[] = []
  if (viewSiteItem.value) {
    bottomItems.push(viewSiteItem.value)
  }

  return [mainItems, bottomItems]
})

// Which groups are unfolded. Nuxt UI reads `defaultOpen` only once, when the
// menu mounts, so a group that shows up later — the Team group once the
// member's rights load (#4394) — or a menu that renders before its groups have
// settled would leave a start-open group folded. So the sidebar holds the open
// set itself: each group (by its fixed `value` above) opens the first time it
// appears with `defaultOpen`, and after that the user's own fold/unfold wins.
const openGroups = ref<string[]>([])
const seenGroups = new Set<string>()
watch(() => navItems.value[0]!, (items) => {
  const added: string[] = []
  for (const item of items) {
    const value = item.value
    if (typeof value !== 'string' || seenGroups.has(value)) continue
    seenGroups.add(value)
    if (item.defaultOpen) added.push(value)
  }
  if (added.length) openGroups.value = [...openGroups.value, ...added]
}, { immediate: true })
</script>

<template>
  <UDashboardSidebar
    collapsible
    resizable
    :ui="{ footer: 'border-t border-default' }"
  >
    <template #header="{ collapsed }">
      <div class="flex flex-col gap-2 w-full">
        <!-- Team Switcher in header (team admin only) -->
        <component
          :is="TeamSwitcherComponent"
          v-if="hasTeamSwitcher && !collapsed && context === 'team'"
          route-prefix="/admin"
          size="sm"
          class="w-full"
        />
        <!-- Collapsed: show settings icon for team admin -->
        <UIcon
          v-else-if="collapsed && context === 'team'"
          name="i-lucide-settings"
          class="size-5 text-primary mx-auto"
        />
        <!-- Super Admin header -->
        <div v-else-if="context === 'super' && !collapsed" class="flex items-center gap-2">
          <UIcon
            name="i-lucide-shield-check"
            class="size-5 text-primary"
          />
          <span class="font-semibold text-sm">
            {{ t('admin.superAdmin') || 'Super Admin' }}
          </span>
        </div>
        <UIcon
          v-else-if="context === 'super' && collapsed"
          name="i-lucide-shield-check"
          class="size-5 text-primary mx-auto"
        />
      </div>
    </template>

    <template #default="{ collapsed }">
      <UNavigationMenu
        v-model="openGroups"
        :collapsed="collapsed"
        :items="navItems[0]"
        orientation="vertical"
      />

      <UNavigationMenu
        v-if="navItems[1]?.length"
        :collapsed="collapsed"
        :items="navItems[1]"
        orientation="vertical"
        class="mt-auto"
        :external-icon="false"
      />
    </template>

    <!-- The user pill sits here, not floating over the page (#5194): expanded shows avatar + first name,
         collapsed the avatar only; its menu opens upward. On a phone this copy stays mounted (CSS-hidden)
         while ☰ is closed, so it still counts as the extras host and the floating 👓 stays hidden -->
    <template #footer="{ collapsed }">
      <CroutonUserPill
        placement="inline"
        menu-side="top"
        :floating-status="false"
        :compact="collapsed ? 'always' : 'never'"
      />
    </template>
  </UDashboardSidebar>
</template>
