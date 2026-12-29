/**
 * The till's start answer (#5952): `{ teamSlug, eventSlug }` on a paired venue
 * till, 404 everywhere else (including Cloudflare).
 *
 * PUBLIC by design: the Pi has no accounts, and the answer only holds the team
 * slug (already public through `events/[team]/by-slug`) and the event slug.
 * Logic lives in `server/utils/till-start.ts`.
 */
import { resolveTillStart } from '../../utils/till-start'

export default defineEventHandler(async () => {
  const result = await resolveTillStart(useDB())
  if (!result) throw createError({ status: 404, statusText: 'Not found' })
  return result
})
