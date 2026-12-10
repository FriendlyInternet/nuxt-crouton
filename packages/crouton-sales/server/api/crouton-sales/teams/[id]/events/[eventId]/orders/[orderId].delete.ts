/**
 * Hard-delete one order from the workspace (#1518).
 *
 * Team-ADMIN only (a member can't delete). Verifies the order belongs to this
 * team AND event before touching anything, then cascades: line items
 * (`sales_orderitems`) → print jobs (the generic crouton-printing `print_jobs`
 * queue, scoped `source='sales'`/`refType='order'`/`refId=orderId`) → the order
 * row. The `cancelled` status stays as the soft alternative for real events;
 * this is the hard remove for mistaken / test orders.
 */
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { salesOrders } from '../../../../../../../../collections/orders/server/database/schema'
import { salesOrderitems } from '../../../../../../../../collections/orderitems/server/database/schema'
import { printJobs } from '@fyit/crouton-printing/server/database/schema'
import { deleteOrderCascade, findOwnedOrder } from '../../../../../../../utils/delete-order'
import { readOrderRow, recordOrderActivity } from '../../../../../../../utils/order-activity'

export default defineEventHandler(async (event) => {
  const { team } = await requireCan(event, 'sales:manage')
  const eventId = getRouterParam(event, 'eventId')
  const orderId = getRouterParam(event, 'orderId')

  if (!eventId || !orderId) {
    throw createError({ status: 400, statusText: 'Event ID and Order ID are required' })
  }

  const db = useDB()
  const tables = { salesOrders, salesOrderitems, printJobs }

  // Ownership guard (tested helper): a missing / cross-team / cross-event order
  // is a 404 — never delete blind.
  const order = await findOwnedOrder(orderId, eventId, team.id, { db, tables })
  if (!order) {
    throw createError({ status: 404, statusText: 'Order not found' })
  }

  // Full row for the Activité entry (#4767), read before the cascade —
  // `findOwnedOrder` only returns the three ids. A failed read never fails the delete.
  const before = await readOrderRow(db, salesOrders, orderId, team.id)

  const { deletedItems, deletedJobs } = await deleteOrderCascade(orderId, { db, tables })

  await recordOrderActivity({ event, teamId: team.id, operation: 'delete', itemId: orderId, before })

  return { success: true, orderId, deletedItems, deletedJobs }
})
