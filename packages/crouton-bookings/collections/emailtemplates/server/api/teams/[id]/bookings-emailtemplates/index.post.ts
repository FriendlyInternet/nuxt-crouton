// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
import { z } from 'zod'
import { useNitroApp } from 'nitropack/runtime'
import { createBookingsEmailtemplate, assertBookingsEmailtemplateReferences } from '../../../../database/queries'
import { assertFromEmailOnSendingDomain } from '../../../../../../../server/utils/sender-domain'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'

// Hand-added body validation (#3377). No .min(1) on fromEmail: the admin page starts it as ''.
const bodySchema = z.object({
  name: z.string(),
  subject: z.string(),
  body: z.string(),
  fromEmail: z.string(),
  triggerType: z.string(),
  recipientType: z.string(),
  isActive: z.boolean().nullish(),
  daysOffset: z.number().int().nullish(),
  locationId: z.string().nullish(),
  translations: z.record(z.string(), z.object({
    name: z.string().optional(),
    subject: z.string().optional(),
    body: z.string().optional()
  })).nullish()
}).strip()

export default defineEventHandler(async (event) => {
  const { team, user } = await requireCan(event, 'bookings:manage')

  const body = await readValidatedBody(event, bodySchema.parse)

  assertFromEmailOnSendingDomain(event, body.fromEmail)
  await assertBookingsEmailtemplateReferences(team.id, body)


  const result = await createBookingsEmailtemplate({
    ...body,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  } as Parameters<typeof createBookingsEmailtemplate>[0])

  // One Activité `create`; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'create', collection: 'bookingsEmailtemplates',
      itemId: result.id, after: result as Record<string, unknown>, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-emailtemplates] Activity hook failed:', err) }
  return result
})
