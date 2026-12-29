/**
 * @crouton-package crouton-sales
 * @description The organization's current event — one shared lookup (#5952).
 *
 * Used by the device claim (`claimDevice` → `eventId`) and by the till's own
 * start address (`GET /api/crouton-sales/till`), so both answer the same event.
 *
 * Deliberately tolerant: a till is often provisioned before the event row
 * exists, so "no current event" is a normal state (null), not an error.
 *
 * Several events flagged `isCurrent`: the newest `startDate` wins, then the
 * lowest `id` — so the answer is deterministic instead of "whichever row the
 * database returns first".
 */
import { and, asc, desc, eq } from 'drizzle-orm'
// App-owned collection schema, reached through the consuming app's alias —
// the same route `device-pairing.ts` uses.
import { salesEvents } from '../../collections/events/server/database/schema'

export interface CurrentEvent {
  id: string
  slug: string
}

export async function findCurrentEvent(db: any, organizationId: string): Promise<CurrentEvent | null> {
  const [row] = await db
    .select({ id: salesEvents.id, slug: salesEvents.slug })
    .from(salesEvents)
    .where(and(eq(salesEvents.teamId, organizationId), eq(salesEvents.isCurrent, true)))
    .orderBy(desc(salesEvents.startDate), asc(salesEvents.id))
    .limit(1)
  return row ? { id: row.id, slug: row.slug } : null
}
