import { contentAgendas } from '~~/layers/content/collections/agendas/server/database/schema'
import { eq, desc } from 'drizzle-orm'

export default defineEventHandler(async () => {
  const db = useDB()

  const events = await db
    .select()
    .from(contentAgendas)
    .where(eq(contentAgendas.status, 'published'))
    .orderBy(desc(contentAgendas.date))

  return events
})
