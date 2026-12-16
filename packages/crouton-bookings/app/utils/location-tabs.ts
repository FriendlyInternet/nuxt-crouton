/**
 * The location tab row ⇄ location filter (#4471).
 *
 * The filter stays an array (`filters.locations`) so every reader keeps using
 * `includes` / `length`, but it only ever holds none or one id: the tab row
 * picks one location or "All", and the map pin / Locations block toggle one.
 */
import type { LocationData } from '../types/booking'

/** The "All" tab's value — Reka tabs need a string, not `null`. */
export const ALL_LOCATIONS = '__all__'

/** Filter → tab value: `[]` → `null` (All); otherwise the first id (old multi-id state shows its first). */
export function tabValueFor(ids: string[]): string | null {
  return ids.length > 0 ? ids[0]! : null
}

/** Tab value → filter: `null`/`undefined`/"All" → `[]`; an id → `[id]`. */
export function locationsFor(value: string | null | undefined): string[] {
  if (value == null || value === ALL_LOCATIONS) return []
  return [value]
}

/** One-or-none toggle: picking the only selected location clears it; anything else selects just that one. */
export function pickOne(current: string[], id: string): string[] {
  return current.length === 1 && current[0] === id ? [] : [id]
}

export interface FitTabsOptions {
  /** Tab values, in row order */
  values: string[]
  /** Each tab's right edge from the row's start, when the whole row is laid out (same order) */
  edges: number[]
  /** The row's width */
  width: number
  /** Room the "⋯" button takes when it shows */
  menuWidth: number
  /** The "⋯" shows anyway (admins), so its room is always kept */
  alwaysMenu?: boolean
  /** The selected tab's value: it always stays in the row */
  active?: string
}

/**
 * Which WHOLE tabs fit the row (#5256 phone round): all of them when they fit beside
 * the "⋯" (if it shows anyway); otherwise the leading tabs that fit beside the "⋯",
 * in order, with the selected tab kept (it takes the last place when it is further
 * along). Never a part tab; never fewer than the selected one. Returns the values shown.
 */
export function fitTabs(o: FitTabsOptions): string[] {
  const { values, edges } = o
  if (!values.length) return []
  const total = edges[edges.length - 1] ?? 0
  if (total <= o.width - (o.alwaysMenu ? o.menuWidth : 0)) return [...values]
  const room = o.width - o.menuWidth
  const widths = edges.map((e, i) => e - (i ? edges[i - 1]! : 0))
  const activeIdx = o.active === undefined ? -1 : values.indexOf(o.active)
  let used = activeIdx >= 0 ? widths[activeIdx]! : 0
  const shown = new Set<number>(activeIdx >= 0 ? [activeIdx] : [])
  for (let i = 0; i < values.length; i++) {
    if (i === activeIdx) continue
    if (used + widths[i]! > room) break
    used += widths[i]!
    shown.add(i)
  }
  return values.filter((_, i) => shown.has(i))
}

/** One entry of the location bar's "⋯" menu — the subset of Nuxt UI's `DropdownMenuItem` it uses. */
export interface LocationMenuItem {
  label: string
  /** Leading icon (the "Add" line) */
  icon?: string
  /** A location's colour dot, drawn by the `location-leading` slot */
  dot?: string
  /** Nuxt UI named item slot — location lines render via `#location-leading` / `#location-trailing` */
  slot?: 'location' | 'pick'
  onSelect: () => void
}

export interface LocationMenuOptions {
  /** Every location, in tab order */
  locations: LocationData[]
  /** Localized location title */
  title: (location: LocationData) => string
  t: (key: string) => string
  onEdit: (location: LocationData) => void
  onAdd: () => void
}

/**
 * The location bar's "⋯" menu (#4832), as `UDropdownMenu` item groups:
 * one line per location (opens its edit form), then Add location (the group
 * split draws the separator). The same list whatever tab is selected.
 */
export function locationMenuItems(o: LocationMenuOptions): LocationMenuItem[][] {
  const edits = o.locations.map((location): LocationMenuItem => ({
    label: o.title(location),
    dot: location.color || '#3b82f6',
    slot: 'location' as const,
    onSelect: () => o.onEdit(location),
  }))
  const add: LocationMenuItem = { label: o.t('bookings.filters.addLocation'), icon: 'i-lucide-plus', onSelect: o.onAdd }
  return edits.length ? [edits, [add]] : [[add]]
}
