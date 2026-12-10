// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { updateSalesProduct, assertSalesProductReferences } from '../../../../database/queries'
import { salesProducts } from '../../../../database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { z } from 'zod'

const bodySchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  categoryId: z.string().min(1, 'categoryId is required'),
  locationId: z.string().min(1, 'locationId is required'),
  title: z.string().min(1, 'title is required'),
  description: z.string().nullish(),
  price: z.number(),
  isActive: z.boolean().nullish(),
  requiresRemark: z.boolean().nullish(),
  remarkPrompt: z.string().nullish(),
  hasOptions: z.boolean().nullish(),
  multipleOptionsAllowed: z.boolean().nullish(),
  options: z.array(z.any()).nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { productId } = getRouterParams(event)
  if (!productId) {
    throw createError({ status: 400, statusText: 'Missing product ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // Only include fields that were actually sent in the request
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) {
      updates[key] = value
    }
  }

  await assertSalesProductReferences(team.id, updates)

  const before = await readOrderRow(useDB(), salesProducts, productId, team.id)
  const dbTimer = timing.start('db')
  const result = await updateSalesProduct(productId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'product', operation: 'update', entityId: productId, teamId: team.id, data: updates, eventId: result?.eventId })
  await recordSalesActivity({ event, teamId: team.id, operation: 'update', collection: 'salesProducts', itemId: productId, before, after: result })
  return result
})