/**
 * Chart filter options endpoint (#3949)
 *
 * The choices for the page chart filter bar (crouton-charts `chartFiltersBlock`):
 * - `key=location` → this team's locations, labelled in `locale`, sorted by label
 * - `key=status`   → the team's settings statuses (translated label first); with
 *   none configured, the distinct statuses of this team's bookings. Built-in
 *   fr/nl/en names are the fallback label, then the capitalised value.
 *
 * Same access as the chart endpoints (`chartAccess`): `bookings:manage`, or
 * membership only with `mine=true`. Returns `{ items: { value, label }[] }`.
 */
import { eq } from 'drizzle-orm'
import { bookingsBookings } from '../../../../../../collections/bookings/server/database/schema'
import { bookingsLocations } from '../../../../../../collections/locations/server/database/schema'
import { bookingsSettings } from '../../../../../../collections/settings/server/database/schema'
import { builtInStatusLabel, chartAccess } from '../../../../../utils/chart-filters'
import { chartLocale } from '../../../../../utils/booking-charts'

interface Option { value: string, label: string }
interface StatusOption { value?: string, label?: string, translations?: { label?: Record<string, string> } }
interface LocationRow { id: string, title: string | null, translations: unknown }

/** `v` parsed as JSON when it is a string, else `v` itself; null when unparsable. */
function parseJson(v: unknown): any {
  if (typeof v !== 'string') return v
  try { return JSON.parse(v) }
  catch { return null }
}

function parseList(v: unknown): StatusOption[] {
  const parsed = parseJson(v)
  return Array.isArray(parsed) ? parsed : []
}

const translatedTitle = (translations: any, locale: string): string | undefined => translations?.[locale]?.title

function locationOption(r: LocationRow, locale: string): Option {
  return { value: String(r.id), label: String(translatedTitle(parseJson(r.translations), locale) || r.title || r.id) }
}

const translatedLabel = (s: StatusOption, locale: string): string | undefined => s.translations?.label?.[locale]

function statusOption(s: StatusOption, locale: string): Option {
  const value = String(s.value)
  return { value, label: translatedLabel(s, locale) || s.label || builtInStatusLabel(value, locale) }
}

async function locationOptions(db: any, teamId: string, locale: string): Promise<Option[]> {
  const rows: LocationRow[] = await db
    .select({ id: bookingsLocations.id, title: bookingsLocations.title, translations: bookingsLocations.translations })
    .from(bookingsLocations)
    .where(eq(bookingsLocations.teamId as any, teamId))
  return rows.map(r => locationOption(r, locale)).sort((a, b) => a.label.localeCompare(b.label, locale))
}

async function bookingStatuses(db: any, teamId: string): Promise<string[]> {
  const rows: { status: unknown }[] = await db
    .selectDistinct({ status: bookingsBookings.status })
    .from(bookingsBookings)
    .where(eq(bookingsBookings.teamId as any, teamId))
  return rows.map(r => r.status).filter((s): s is string => typeof s === 'string' && s.length > 0).sort()
}

async function statusOptions(db: any, teamId: string, locale: string): Promise<Option[]> {
  const [settings] = await db
    .select({ statuses: bookingsSettings.statuses })
    .from(bookingsSettings)
    .where(eq(bookingsSettings.teamId as any, teamId))
    .limit(1)
  const configured = parseList(settings?.statuses).filter(s => s?.value)
  if (configured.length) return configured.map(s => statusOption(s, locale))
  return (await bookingStatuses(db, teamId)).map(value => statusOption({ value }, locale))
}

const LOADERS = new Map([
  ['location', locationOptions],
  ['status', statusOptions],
])

export default defineEventHandler(async (event) => {
  const { team } = await chartAccess(event)
  const load = LOADERS.get(String(getQuery(event).key))
  if (!load) throw createError({ status: 400, statusText: 'key must be location or status' })
  return { items: await load(useDB(), team.id, chartLocale(event)) }
})
