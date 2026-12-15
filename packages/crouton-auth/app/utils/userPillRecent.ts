import type { DropdownMenuItem } from '@nuxt/ui'

/**
 * The "Voir toute l'activité" row (#5195): opens the activity sheet when crouton-events
 * provides an opener, else links to the activity page; null when not allowed or no team.
 */
export function buildSeeAllItem(opts: {
  label: string
  teamSlug?: string | null
  allowed: boolean
  open?: (() => void) | null
}): DropdownMenuItem | null {
  if (!opts.allowed || !opts.teamSlug) return null
  const base = { label: opts.label, icon: 'i-lucide-list' }
  const open = opts.open
  return open ? { ...base, onSelect: () => open() } : { ...base, to: `/admin/${opts.teamSlug}/activity` }
}

/** The single "Récent" slide-out item, or null when there is nothing to put in it (#3986). */
export function buildRecentMenuItem(opts: {
  label: string
  /** already-mapped recent rows */
  entries: DropdownMenuItem[]
  /** "Voir toute l'activité" link, or null when not allowed */
  seeAll?: DropdownMenuItem | null
}): DropdownMenuItem | null {
  const children = [...opts.entries, ...(opts.seeAll ? [opts.seeAll] : [])]
  if (!children.length) return null
  return { label: opts.label, icon: 'i-lucide-history', slot: 'recent', children }
}
