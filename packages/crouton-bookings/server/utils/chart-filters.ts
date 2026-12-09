/**
 * The bookings chart endpoints' filters + access rule (#2604).
 *
 * A chart block next to the bookings list must count exactly the bookings that
 * list shows. So the five `charts/*` reads take the list's filters as query
 * params — the same rules as `filteredBookings` in `useBookingsStore`:
 *
 * - `locations` / `statuses` — comma lists (repeated keys work too); empty = no filter
 * - `showCancelled=false` — leave cancelled bookings out
 * - `mine=true` — only the caller's own bookings (like `customer-bookings`)
 *
 * Who may see the numbers matches who may load the list: team-wide counts need
 * `bookings:manage` (like `admin-bookings`, #4565); with `mine=true` any team
 * member may see counts of their own bookings.
 */
import type { H3Event } from 'h3'
import { and, eq, inArray, ne, type SQL } from 'drizzle-orm'
import { requireCan, resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team-auth'
import { bookingsBookings } from '../../collections/bookings/server/database/schema'

/** A query value as a trimmed, non-empty list: `'a, b'`, `['a', 'b']` or `['a,b']` → `['a', 'b']`. */
function listParam(value: unknown): string[] {
  const raw = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : ''
  return raw.split(',').map(s => s.trim()).filter(Boolean)
}

/** `column in (list)` for a non-empty list param, else nothing. */
function inListRule(param: string, column: unknown) {
  return (query: Record<string, unknown>): SQL[] => {
    const list = listParam(query[param])
    return list.length ? [inArray(column as any, list)] : []
  }
}

type Rule = (query: Record<string, unknown>, user: { id: string }) => SQL[]

/** One rule per query param, each the same as the list's `filteredBookings` rule. */
const RULES: Rule[] = [
  inListRule('locations', bookingsBookings.location),
  inListRule('statuses', bookingsBookings.status),
  query => query.showCancelled === 'false' ? [ne(bookingsBookings.status as any, 'cancelled')] : [],
  (query, user) => query.mine === 'true' ? [eq(bookingsBookings.createdBy as any, user.id)] : [],
]

/** The extra `where` conditions the chart query asks for (none = every team booking). */
export function chartFilterConditions(query: Record<string, unknown>, user: { id: string }): SQL[] {
  return RULES.flatMap(rule => rule(query, user))
}

/**
 * Check the caller may see these numbers, and build the `where` for the count:
 * the team, plus the query's filters. `mine=true` needs membership only; anything
 * else needs `bookings:manage`.
 */
export async function chartAccess(event: H3Event) {
  const query = getQuery(event) as Record<string, unknown>
  const { team, user } = query.mine === 'true'
    ? await resolveTeamAndCheckMembership(event)
    : await requireCan(event, 'bookings:manage')
  const where = and(eq(bookingsBookings.teamId as any, team.id), ...chartFilterConditions(query, user))!
  return { team, where }
}
