// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
import { z } from 'zod'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { bookingsEmailtemplates } from '../../../../database/schema'
import { updateBookingsEmailtemplate, getBookingsEmailtemplatesByIds, assertBookingsEmailtemplateReferences } from '../../../../database/queries'
import { assertFromEmailOnSendingDomain } from '../../../../../../../server/utils/sender-domain'
import { requireCan, can } from '@fyit/crouton-auth/server/utils/team-auth'

// Hand-added body validation (#3377). `locale` is a transient merge hint, not a column.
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
}).partial().extend({ locale: z.string().optional() }).strip()

export default defineEventHandler(async (event) => {
  const { emailtemplateId } = getRouterParams(event)
  if (!emailtemplateId) {
    throw createError({ status: 400, statusText: 'Missing emailtemplate ID' })
  }
  const { team, user } = await requireCan(event, 'bookings:manage')

  const body = await readValidatedBody(event, bodySchema.parse)

  assertFromEmailOnSendingDomain(event, body.fromEmail)
  await assertBookingsEmailtemplateReferences(team.id, body)

  // Handle translation updates properly
  if (body.translations && body.locale) {
    const [existing] = await getBookingsEmailtemplatesByIds(team.id, [emailtemplateId]) as any[]
    if (existing) {
      body.translations = {
        ...existing.translations,
        [body.locale]: {
          ...existing.translations?.[body.locale],
          ...body.translations[body.locale]
        }
      }
    }
  }

  // The plain row before the save, for the Activité entry (#4689). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(bookingsEmailtemplates)
      .where(and(eq(bookingsEmailtemplates.id, emailtemplateId), eq(bookingsEmailtemplates.teamId, team.id)))
  }
  catch { before = null }

  const result = await updateBookingsEmailtemplate(emailtemplateId, team.id, user.id, {
    name: body.name,
    subject: body.subject,
    body: body.body,
    fromEmail: body.fromEmail,
    triggerType: body.triggerType,
    recipientType: body.recipientType,
    isActive: body.isActive,
    daysOffset: body.daysOffset,
    locationId: body.locationId,
    translations: body.translations
  } as Parameters<typeof updateBookingsEmailtemplate>[3], { seesAll: await can(team.id, user.id, 'bookings:manage', event) })

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'bookingsEmailtemplates',
      itemId: emailtemplateId, before, after: result as Record<string, unknown>, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-emailtemplates] Activity hook failed:', err) }
  return result
})
