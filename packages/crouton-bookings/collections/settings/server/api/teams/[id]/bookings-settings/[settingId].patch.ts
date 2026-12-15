// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
import { z } from 'zod'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { bookingsSettings } from '../../../../database/schema'
import { updateBookingsSetting } from '../../../../database/queries'
import { requireCan, can } from '@fyit/crouton-auth/server/utils/team-auth'

// Hand-added body validation (#3377)
const bodySchema = z.object({
  statuses: z.array(z.any()).nullish(),
  groups: z.array(z.any()).nullish(),
  sendEmails: z.boolean().optional()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const { settingId } = getRouterParams(event)
  if (!settingId) {
    throw createError({ status: 400, statusText: 'Missing setting ID' })
  }
  const { team, user } = await requireCan(event, 'bookings:manage')

  const body = await readValidatedBody(event, bodySchema.parse)

  // The plain row before the save, for the Activité entry (#4689). A failed read never blocks the save.
  let existing: Record<string, unknown> | null = null
  try {
    [existing = null] = await (useDB() as any).select().from(bookingsSettings)
      .where(and(eq(bookingsSettings.id, settingId), eq(bookingsSettings.teamId, team.id)))
  }
  catch { existing = null }

  const result = await updateBookingsSetting(settingId, team.id, user.id, {
    statuses: body.statuses,
    groups: body.groups,
    sendEmails: body.sendEmails
  } as Parameters<typeof updateBookingsSetting>[3], { seesAll: await can(team.id, user.id, 'bookings:manage', event) })

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'bookingsSettings',
      itemId: settingId, before: existing, after: result as Record<string, unknown>, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-settings] Activity hook failed:', err) }
  return result
})
