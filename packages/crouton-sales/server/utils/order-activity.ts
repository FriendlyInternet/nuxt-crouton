/**
 * @crouton-package crouton-sales
 * @description Activité recording for sales saves — the guarded full-row read and
 * the guarded `crouton:activity` hook call. Neither ever throws: recording must
 * never fail a save.
 *
 * Wired: the kassa order punch, cancel and delete endpoints (#4767); POST/PATCH/DELETE
 * of the seven admin lists — events, products, categories, locations, printers,
 * eventsettings, clients — plus receipt-settings PUT, the till's clients POST and
 * end-receipt POST (#4813); products import (one entry per import, #4831) and Delete all
 * orders (one entry per bulk delete, only when orders were deleted, #4831). `helperPin` is
 * stripped from `salesEvents` rows.
 *
 * Not wired, on purpose:
 * - `kdsbumps`, `printqueues` and `orderitems` are log/state tables, not admin edits.
 * - The generic `orders` collection endpoints: orders are recorded by the kassa order endpoints.
 * - `duplicate.post.ts` and `sales-products/reorder.patch.ts` are bulk writes — one entry per row would flood Activité (epic #4679 Decisions log, 2 Dec).
 */
import type { H3Event } from 'h3'
import { and, eq } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'

type Row = Record<string, unknown>

/** The full row of any team-scoped sales table, or null when missing or the read fails. */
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

export type SalesActivityInput = OrderActivityInput & { collection: string }

/** A copy of the row without `helperPin`; null/undefined pass through. Never mutates. */
function withoutPin(row: Row | null | undefined): Row | null | undefined {
  if (!row) return row
  const { helperPin: _p, ...rest } = row
  return rest
}

/** Ask for one Activité entry for a sales save; a hook failure is only logged, never thrown. */
export async function recordSalesActivity(input: SalesActivityInput): Promise<void> {
  try {
    let { before, after } = input
    if (input.collection === 'salesEvents') {
      before = withoutPin(before)
      after = withoutPin(after)
    }
    // crouton-sales does not declare the hook type (crouton-events does, and is optional here)
    const hooks = useNitroApp().hooks as unknown as { callHook: (name: string, payload: unknown) => Promise<unknown> }
    await hooks.callHook('crouton:activity', {
      ...input,
      before,
      after,
      source: 'crouton-sales'
    })
  } catch (err) {
    console.error('[crouton-sales] Activity hook failed:', err)
  }
}

/** Ask for one Activité entry for a `salesOrders` save; a hook failure is only logged. */
export async function recordOrderActivity(input: OrderActivityInput): Promise<void> {
  await recordSalesActivity({ ...input, collection: 'salesOrders' })
}
