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
 * - `from` / `to` — `YYYY-MM-DD`, whole days in the bookings timezone, both
 *   inclusive (#3949, the page chart filter bar); malformed or impossible days
 *   are ignored, never a 500
 *
 * Who may see the numbers matches who may load the list: team-wide counts need
 * `bookings:manage` (like `admin-bookings`, #4565); with `mine=true` any team
 * member may see counts of their own bookings.
 */
import type { H3Event } from 'h3'
import { and, eq, gte, inArray, lt, ne, type SQL } from 'drizzle-orm'
import { requireCan, resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team-auth'
import { bookingsBookings } from '../../collections/bookings/server/database/schema'
import { dayRange, type DayRange } from './booking-capacity'
import { chartTimezone } from './booking-charts'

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

type Rule = (query: Record<string, unknown>, user: { id: string }, tz: string) => SQL[]

const PLAIN_DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** A `YYYY-MM-DD` string, else null. */
function plainDay(value: unknown): string | null {
  return typeof value === 'string' && PLAIN_DAY_RE.test(value) ? value : null
}

/** The `YYYY-MM-DD` key of a unix-seconds instant in `tz`. */
function dayKeyOf(ts: number, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ts * 1000))
}

/** The day range of a `YYYY-MM-DD` param in `tz`, or null when absent, malformed or not a real day. */
function dayParam(value: unknown, tz: string): DayRange | null {
  const day = plainDay(value)
  const range = day ? dayRange(day, tz) : null
  // `dayRange` rolls `2026-02-31` over to 3 March: only keep a day that round-trips.
  return range && dayKeyOf(range.dayStartTs, tz) === day ? range : null
}

/** One rule per query param, each the same as the list's `filteredBookings` rule. */
const RULES: Rule[] = [
  inListRule('locations', bookingsBookings.location),
  inListRule('statuses', bookingsBookings.status),
  query => query.showCancelled === 'false' ? [ne(bookingsBookings.status as any, 'cancelled')] : [],
  (query, user) => query.mine === 'true' ? [eq(bookingsBookings.createdBy as any, user.id)] : [],
  (query, _user, tz) => {
    const r = dayParam(query.from, tz)
    return r ? [gte(bookingsBookings.date as any, new Date(r.dayStartTs * 1000))] : []
  },
  (query, _user, tz) => {
    // exclusive start of the next day, so the whole `to` day counts
    const r = dayParam(query.to, tz)
    return r ? [lt(bookingsBookings.date as any, new Date(r.dayEndTs * 1000))] : []
  },
]

/** The extra `where` conditions the chart query asks for (none = every team booking). */
export function chartFilterConditions(query: Record<string, unknown>, user: { id: string }, tz = 'Europe/Brussels'): SQL[] {
  return RULES.flatMap(rule => rule(query, user, tz))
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
  const where = and(eq(bookingsBookings.teamId as any, team.id), ...chartFilterConditions(query, user, chartTimezone(event)))!
  return { team, where }
}

/**
 * Built-in booking status names for `charts/filter-options` (#3949). The server
 * has no `t()`, so these mirror `bookings.status.*` in `i18n/locales/{en,nl,fr}.json`.
 */
const BUILT_IN_STATUS_LABELS: Record<string, Record<string, string>> = {
  en: { active: 'Active', cancelled: 'Cancelled', booked: 'Booked', pending: 'Pending', completed: 'Completed', inactive: 'Inactive' },
  nl: { active: 'Actief', cancelled: 'Geannuleerd', booked: 'Geboekt', pending: 'In afwachting', completed: 'Voltooid', inactive: 'Inactief' },
  fr: { active: 'Actif', cancelled: 'Annulé', booked: 'Réservé', pending: 'En attente', completed: 'Terminé', inactive: 'Inactif' },
}

/** A status value's built-in name in `locale` (else English), else the value capitalised. */
export function builtInStatusLabel(value: string, locale: string): string {
  const names: Record<string, string> = { ...BUILT_IN_STATUS_LABELS.en, ...BUILT_IN_STATUS_LABELS[locale] }
  return names[value] || value.charAt(0).toUpperCase() + value.slice(1)
}
