import type { NavigationMenuItem } from '@nuxt/ui'

type LinkTab = { to: string, label: string, exact?: boolean }

/** Drop a trailing `/` but keep the root `/`. */
function trimSlash(p: string): string {
  return p.replace(/(.)\/+$/, '$1')
}

/** Only items with a string `to` and a `label` can be the active page. */
function isLinkTab(item: NavigationMenuItem): boolean {
  return typeof item.to === 'string' && Boolean(item.label)
}

/** `exact` tabs match only their own path; others also match child routes. */
function tabMatches(tab: LinkTab, path: string): boolean {
  const to = trimSlash(tab.to)
  if (path === to) return true
  if (tab.exact) return false
  return path.startsWith(to.endsWith('/') ? to : `${to}/`)
}

/**
 * The label of the tab that matches the current route (#4677) — CroutonTabsPanel's
 * phone title, where the tab row is hidden and the bar names the page instead.
 *
 * - Flat or grouped tabs; only items with a string `to` and a `label` count.
 * - `exact` tabs match only the exact path; others also match child routes.
 * - The longest matching `to` wins. No match → `undefined`.
 */
export function activeTabLabel(
  tabs: NavigationMenuItem[] | NavigationMenuItem[][],
  path: string
): string | undefined {
  const current = trimSlash(path)
  const matches = ((tabs as NavigationMenuItem[]).flat() as NavigationMenuItem[])
    .filter(isLinkTab)
    .map(item => item as LinkTab)
    .filter(tab => tabMatches(tab, current))
    .sort((a, b) => trimSlash(b.to).length - trimSlash(a.to).length)
  return matches[0]?.label
}
