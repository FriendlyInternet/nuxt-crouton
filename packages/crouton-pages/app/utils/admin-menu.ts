// "Manage site" admin menu groups for the public nav's user pill (#4541).
//
// Admin menu items — mirrors AdminSidebar logic dynamically.
// Pages comes from crouton-pages' adminRoutes (/workspace), never hand-written (#4541).
// A hand-written `${prefix}/pages` item used to sit in the Team group; its page
// was deleted in aa97c4d7b, so it 404'd and Pages showed twice.
//
// Pure so it can be unit-tested: Nav.vue passes the prefix, the translator,
// the admin collections and the app routes (one array per app).

import type { DropdownMenuItem } from '@nuxt/ui'

export interface AdminMenuCollection {
  name: string
  label: string
  icon?: string
  /** adminNav.topLevel — its own group among the app groups, not in Collections */
  topLevel?: boolean
}

export interface AdminMenuAppRoute {
  label: string
  icon?: string
  path: string
}

export interface AdminMenuInput {
  /** e.g. `/admin/kdm` */
  prefix: string
  t: (key: string) => string
  collections: AdminMenuCollection[]
  /** One array of routes per app, in app order. */
  appRoutes: AdminMenuAppRoute[][]
}

/**
 * Groups in order: Dashboard · Team · Collections (if any) · one per top-level collection
 * (adminNav.topLevel) · one per app (if it has routes).
 */
export function buildAdminMenuGroups({ prefix, t, collections, appRoutes }: AdminMenuInput): DropdownMenuItem[][] {
  const groups: DropdownMenuItem[][] = []

  // Dashboard
  groups.push([
    {
      label: t('admin.dashboard'),
      icon: 'i-lucide-layout-dashboard',
      to: prefix
    }
  ])

  // Team section — same keys as AdminSidebar
  const teamPath = `${prefix}/team`
  groups.push([
    {
      label: t('teams.members'),
      icon: 'i-lucide-users',
      to: teamPath
    },
    {
      label: t('teams.teamSettings'),
      icon: 'i-lucide-settings',
      to: `${teamPath}/settings`
    },
    {
      label: t('navigation.translations'),
      icon: 'i-lucide-languages',
      to: `${prefix}/translations`
    }
  ])

  groups.push(...collectionGroups(prefix, collections))
  groups.push(...appGroups(prefix, t, appRoutes))

  return groups
}

/**
 * Collections (if any non-top-level) as one group, then one group per top-level
 * collection. The label is already final, so no t().
 */
function collectionGroups(prefix: string, collections: AdminMenuCollection[]): DropdownMenuItem[][] {
  const toItem = (col: AdminMenuCollection): DropdownMenuItem => ({
    label: col.label,
    icon: col.icon || 'i-lucide-database',
    to: `${prefix}/crouton/${col.name}`
  })
  const grouped = collections.filter(col => !col.topLevel).map(toItem)
  const topLevel = collections.filter(col => col.topLevel).map(col => [toItem(col)])
  return grouped.length > 0 ? [grouped, ...topLevel] : topLevel
}

/** One group per app that has routes. */
function appGroups(prefix: string, t: (key: string) => string, appRoutes: AdminMenuAppRoute[][]): DropdownMenuItem[][] {
  return appRoutes
    .filter(routes => routes.length > 0)
    .map(routes => routes.map(appRoute => ({
      label: t(appRoute.label),
      icon: appRoute.icon,
      to: `${prefix}${appRoute.path}`
    })))
}
