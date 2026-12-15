import type { BookingsFilterState } from '../composables/useBookingsStore'

/**
 * The query a bookings chart block sends its endpoint (#2604): the store's
 * filters as the params `server/utils/chart-filters.ts` reads, plus `mine=true`
 * for a personal copy — so the chart counts exactly what the list shows.
 * `locale` is added by CroutonChartsWidget itself.
 */
export function chartQuery(filters: BookingsFilterState, scope: 'team' | 'personal'): Record<string, string> {
  const query: Record<string, string> = { showCancelled: String(filters.showCancelled) }
  if (filters.locations.length) query.locations = filters.locations.join(',')
  if (filters.statuses.length) query.statuses = filters.statuses.join(',')
  if (scope === 'personal') query.mine = 'true'
  return query
}
