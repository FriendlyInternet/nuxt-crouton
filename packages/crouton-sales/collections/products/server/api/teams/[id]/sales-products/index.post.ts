// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createSalesProduct, assertSalesProductReferences } from '../../../../database/queries'
import { recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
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
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)
  await assertSalesProductReferences(team.id, body)

  // body is the validated payload (id is not part of the schema) — the database generates the id
  const dataWithoutId = body

  const dbTimer = timing.start('db')
  const result = await createSalesProduct({
    ...dataWithoutId,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'product', operation: 'create', entityId: result.id, teamId: team.id, data: result })
  await recordSalesActivity({ event, teamId: team.id, operation: 'create', collection: 'salesProducts', itemId: result.id, after: result })
  return result
})