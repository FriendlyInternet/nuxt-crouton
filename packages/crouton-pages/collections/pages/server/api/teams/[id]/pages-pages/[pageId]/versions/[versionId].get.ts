// One kept text copy of a page (#5070) — what History's « Restaurer cette version » loads.
// requireCan('pages:edit') like the PATCH (#4711); team- and page-scoped, so another team's
// or another page's copy reads as 404, the same as one the newest-20 trim removed (#5053).
import { and, eq } from 'drizzle-orm'
import { pagesVersions } from '../../../../../../database/schema'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const { pageId, versionId } = getRouterParams(event)
  if (!pageId || !versionId) {
    throw createError({ status: 400, statusText: 'Missing page or version ID' })
  }

  const { team } = await requireCan(event, 'pages:edit')

  const [row] = await (useDB() as any)
    .select()
    .from(pagesVersions)
    .where(and(
      eq(pagesVersions.id, versionId),
      eq(pagesVersions.teamId, team.id),
      eq(pagesVersions.pageId, pageId)
    ))

  if (!row) {
    throw createError({ status: 404, statusText: 'Version not found' })
  }

  return { id: row.id, locale: row.locale, content: row.content, createdAt: row.createdAt }
})
