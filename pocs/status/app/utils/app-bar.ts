// The bottom bar's rule (#5961): which entry a route marks. Pure, so it is tested without a browser.
// Map and More (#6028): the map is the first screen at `/`; the Inbox list moved under More (`/inbox`).

export type BarEntry = 'map' | 'more'

export const BAR_ENTRIES: ReadonlyArray<{ key: BarEntry, label: string, to: string, icon: string }> = [
  { key: 'map', label: 'Map', to: '/', icon: 'i-lucide-map' },
  { key: 'more', label: 'More', to: '/more', icon: 'i-lucide-ellipsis' }
]

// The screens reached from More mark More: on /apps no entry's own address matches.
const MORE_PATHS = new Set(['/more', '/inbox', '/apps', '/connections'])

/** The bar entry the route at `path` marks, or null for a screen without one (sign-in, auth). */
export function barEntryFor(path: string): BarEntry | null {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  // `/map` redirects to `/` (nuxt.config routeRules); it marks Map in the moment before.
  if (p === '/' || p === '/map') return 'map'
  if (MORE_PATHS.has(p)) return 'more'
  return null
}
