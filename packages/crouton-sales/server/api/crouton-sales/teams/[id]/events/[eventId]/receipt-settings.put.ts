import { eq, and } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { requireTeamEvent } from '../../../../../../utils/team-event'
import { salesEventsettings } from '../../../../../../../collections/eventsettings/server/database/schema'
import { readOrderRow, recordSalesActivity } from '../../../../../../utils/order-activity'

export interface ReceiptSettings {
  special_instructions_title: string
  staff_order_header: string
  footer_text: string
}

interface UpsertContext {
  db: any
  teamId: string
  userId: string
  eventId: string
}

async function readExisting({ db, teamId, eventId }: UpsertContext) {
  const [existing] = await db
    .select()
    .from(salesEventsettings)
    .where(
      and(
        eq(salesEventsettings.teamId, teamId),
        eq(salesEventsettings.eventId, eventId),
        eq(salesEventsettings.settingKey, 'receipt_settings')
      )
    )
  return (existing ?? null) as Record<string, any> | null
}

async function insertSettings({ db, teamId, userId, eventId }: UpsertContext, settingValue: string): Promise<string> {
  const id = nanoid()
  await db.insert(salesEventsettings).values({
    id,
    teamId,
    owner: userId,
    eventId,
    settingKey: 'receipt_settings',
    settingValue,
    description: 'Receipt text customization settings',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
    updatedBy: userId
  })
  return id
}

async function updateSettings({ db, userId }: UpsertContext, id: string, settingValue: string): Promise<string> {
  await db
    .update(salesEventsettings)
    .set({ settingValue, updatedBy: userId })
    .where(eq(salesEventsettings.id, id))
  return id
}

export default defineEventHandler(async (event) => {
  const { team, user, db, eventId } = await requireTeamEvent(event)

  const body = await readBody<ReceiptSettings>(event)

  if (!body) {
    throw createError({ status: 400, statusText: 'Request body is required' })
  }

  const settingValue = JSON.stringify(body)
  const ctx: UpsertContext = { db, teamId: team.id, userId: user.id, eventId }

  const existing = await readExisting(ctx)
  const id = existing
    ? await updateSettings(ctx, existing.id, settingValue)
    : await insertSettings(ctx, settingValue)

  const after = await readOrderRow(db, salesEventsettings, id, team.id)
  await recordSalesActivity({ event, teamId: team.id, operation: existing ? 'update' : 'create', collection: 'salesEventsettings', itemId: id, before: existing, after })

  return { success: true }
})
