// The bottom bar's rule (#5961): which entry a route marks. Pure, so it is tested without a browser.

export type BarEntry = 'inbox' | 'map' | 'more'

export const BAR_ENTRIES: ReadonlyArray<{ key: BarEntry, label: string, to: string, icon: string }> = [
  { key: 'inbox', label: 'Inbox', to: '/', icon: 'i-lucide-inbox' },
  { key: 'map', label: 'Map', to: '/map', icon: 'i-lucide-map' },
  { key: 'more', label: 'More', to: '/more', icon: 'i-lucide-ellipsis' }
]

// The screens reached from More mark More: on /apps no entry's own address matches.
const MORE_PATHS = new Set(['/more', '/apps', '/connections'])

/** The bar entry the route at `path` marks, or null for a screen without one (sign-in, auth). */
export function barEntryFor(path: string): BarEntry | null {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  if (p === '/') return 'inbox'
  if (p === '/map') return 'map'
  if (MORE_PATHS.has(p)) return 'more'
  return null
}
