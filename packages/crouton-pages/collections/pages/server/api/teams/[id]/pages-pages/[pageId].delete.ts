// Team-based endpoint - requires @fyit/crouton-auth package
// requireCan('pages:edit') handles team resolution, membership and the action check (#4711)
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { pagesPages, pagesVersions } from '../../../../database/schema'
import { deletePagesPage } from '../../../../database/queries'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { pageId } = getRouterParams(event)
  if (!pageId) {
    throw createError({ status: 400, statusText: 'Missing page ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await requireCan(event, 'pages:edit')
  authTimer.end()

  // The plain row before the delete (own columns only), for the Activité entry (#4785). A failed read never blocks the delete.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(pagesPages)
      .where(and(eq(pagesPages.id, pageId), eq(pagesPages.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await deletePagesPage(pageId, team.id, user.id, { seesAll: true })
  dbTimer.end()

  // The page is gone (a 404 throws above, touching nothing), so drop its kept copies (#5053).
  // Guarded: a failure here never fails a delete that already happened.
  try {
    await (useDB() as any).delete(pagesVersions)
      .where(and(eq(pagesVersions.teamId, team.id), eq(pagesVersions.pageId, pageId)))
  }
  catch (err) { console.error('[pages-pages] Version cleanup failed:', err) }

  // One Activité `delete` with the row as it was; awaited and guarded: a hook failure never fails the delete (#4785)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'pagesPages',
      itemId: pageId, before, source: 'crouton-pages',
    })
  }
  catch (err) { console.error('[pages-pages] Activity hook failed:', err) }
  return result
})