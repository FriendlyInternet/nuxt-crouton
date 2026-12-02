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
 * Groups in order: Dashboard · Team · Collections (if any) · one per app (if it has routes).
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

  // Collections
  if (collections.length > 0) {
    const basePath = `${prefix}/crouton`
    groups.push(
      collections.map(col => ({
        label: col.label,
        icon: col.icon || 'i-lucide-database',
        to: `${basePath}/${col.name}`
      }))
    )
  }

  // App routes — one group per app
  for (const routes of appRoutes) {
    if (routes.length === 0) continue
    groups.push(
      routes.map(appRoute => ({
        label: t(appRoute.label),
        icon: appRoute.icon,
        to: `${prefix}${appRoute.path}`
      }))
    )
  }

  return groups
}
