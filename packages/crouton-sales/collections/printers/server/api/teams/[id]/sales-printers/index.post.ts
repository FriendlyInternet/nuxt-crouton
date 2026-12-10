// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createSalesPrinter, assertSalesPrinterReferences } from '../../../../database/queries'
import { recordSalesActivity } from '../../../../../../../server/utils/order-activity'
import { captureConfigWrite } from '../../../../../../../server/utils/config-capture'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { z } from 'zod'

const bodySchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  locationId: z.string().nullish(),
  title: z.string().min(1, 'title is required'),
  ipAddress: z.string().min(1, 'ipAddress is required'),
  port: z.string().optional(),
  status: z.string().optional(),
  type: z.string().optional(),
  driver: z.string().optional(),
  config: z.record(z.string(), z.any()).nullish(),
  showPrices: z.boolean().optional(),
  isActive: z.boolean().optional()
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)
  await assertSalesPrinterReferences(team.id, body)

  // body is the validated payload (id is not part of the schema) — the database generates the id
  const dataWithoutId = body

  const dbTimer = timing.start('db')
  const result = await createSalesPrinter({
    ...dataWithoutId,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()
  await captureConfigWrite(useDB(), { entityType: 'printer', operation: 'create', entityId: result.id, teamId: team.id, data: result })
  await recordSalesActivity({ event, teamId: team.id, operation: 'create', collection: 'salesPrinters', itemId: result.id, after: result })
  return result
})