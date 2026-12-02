/**
 * @crouton-package crouton-sales
 * @description Activité recording for order saves (#4767) — the guarded full-row
 * read and the guarded `crouton:activity` hook call the punch, cancel and delete
 * endpoints share. Neither ever throws: recording must never fail a save.
 */
import type { H3Event } from 'h3'
import { and, eq } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'

type Row = Record<string, unknown>

/** The full order row (scoped to the team), or null when missing or the read fails. */
export async function readOrderRow(db: any, table: any, orderId: string, teamId: string): Promise<Row | null> {
  try {
    const [row] = await db.select().from(table)
      .where(and(eq(table.id, orderId), eq(table.teamId, teamId))).limit(1)
    return (row ?? null) as Row | null
  } catch {
    return null
  }
}

export interface OrderActivityInput {
  event: H3Event
  teamId: string
  operation: 'create' | 'update' | 'delete'
  itemId: string
  before?: Row | null
  after?: Row | null
  actor?: { name: string }
}

/**
 * The cancel endpoint's entry: only a real change (`cancelled`) is recorded,
 * with the row re-read as `after`; `already-cancelled` / `not-found` record nothing.
 */
export async function recordCancelActivity(
  db: any,
  table: any,
  input: { event: H3Event, teamId: string, orderId: string, before: Row | null, outcome: string }
): Promise<void> {
  if (input.outcome !== 'cancelled') return
  const after = await readOrderRow(db, table, input.orderId, input.teamId)
  await recordOrderActivity({ event: input.event, teamId: input.teamId, operation: 'update', itemId: input.orderId, before: input.before, after })
}

/** Ask for one Activité entry for a `salesOrders` save; a hook failure is only logged. */
export async function recordOrderActivity(input: OrderActivityInput): Promise<void> {
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      ...input,
      collection: 'salesOrders',
      source: 'crouton-sales'
    })
  } catch (err) {
    console.error('[crouton-sales] Activity hook failed:', err)
  }
}
