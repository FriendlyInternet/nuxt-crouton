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

/** One entry of the location bar's "⋯" menu — the subset of Nuxt UI's `DropdownMenuItem` it uses. */
export interface LocationMenuItem {
  label: string
  icon: string
  onSelect?: () => void
  to?: string
}

export interface LocationMenuOptions {
  /** The selected location; `null` on "All" (no "Edit" line) */
  selected: LocationData | null
  /** Localized location title */
  title: (location: LocationData) => string
  t: (key: string, params?: Record<string, unknown>) => string
  /** Link to the locations page; `null` (no team known) leaves "Manage" out */
  manageTo: string | null
  onEdit: (location: LocationData) => void
  onAdd: () => void
}

/**
 * The location bar's "⋯" menu (#4832), as `UDropdownMenu` item groups:
 * [Edit <selected>?, Add location], then [Manage locations?] (the group split draws the separator).
 */
export function locationMenuItems(o: LocationMenuOptions): LocationMenuItem[][] {
  const { selected } = o
  const actions: LocationMenuItem[] = []
  if (selected) {
    actions.push({
      label: o.t('bookings.filters.editLocation', { name: o.title(selected) }),
      icon: 'i-lucide-pencil',
      onSelect: () => o.onEdit(selected),
    })
  }
  actions.push({ label: o.t('bookings.filters.addLocation'), icon: 'i-lucide-plus', onSelect: o.onAdd })
  if (o.manageTo === null) return [actions]
  return [actions, [{ label: o.t('bookings.filters.manageLocations'), icon: 'i-lucide-list', to: o.manageTo }]]
}
