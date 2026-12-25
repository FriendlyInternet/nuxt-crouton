/**
 * POST /api/teams/[id]/pages/[pageId]/discard-live — throw away unsaved live edits (#4743).
 *
 * Body `{ locale }`. Resets that locale's live collab room for the page to the
 * last saved content, server side, so every open editor and Claude's next
 * `read_page` see the saved version. It never writes the page record.
 *
 * A page whose saved text is not in the editor format (stored HTML, #5697) is
 * refused with 409 carrying that text (`data: { locale, content }`), and the live
 * room is not touched: the server can't convert HTML, so the editor converts it
 * and puts it back itself (`app/utils/page-reset.ts`).
 *
 * Same access as Save (#4711): `pages:edit`. A page from another team is 404.
 * Registered by ./module.ts only when crouton-collab is a layer (kassa has pages
 * without collab, so this file must stay outside the scanned `server/`).
 * `updateCollabRoomDoc` is crouton-collab's own Nitro auto-import — not
 * imported by name, so crouton-pages does not depend on crouton-collab.
 */
import type { H3Event } from 'h3'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { getStoredPageContentForMcp } from '../server/utils/page-live-source'
import { resetLiveFragment } from './reset-live'

function localeOf(body: unknown): string {
  const locale = (body as { locale?: unknown } | null)?.locale
  return typeof locale === 'string' ? locale.trim() : ''
}

/** The page + locale to reset; 400 when either is missing. */
async function readTarget(event: H3Event): Promise<{ pageId: string, locale: string }> {
  const pageId = getRouterParam(event, 'pageId')
  const locale = localeOf(await readBody(event))
  if (!pageId || !locale) {
    throw createError({ status: 400, statusText: 'pageId and locale are required' })
  }
  return { pageId, locale }
}

export default defineEventHandler(async (event) => {
  const { team, user } = await requireCan(event, 'pages:edit')
  const { pageId, locale } = await readTarget(event)

  const stored = await getStoredPageContentForMcp(team.id, pageId, locale)
  if (!stored) throw createError({ status: 404, statusText: 'Page not found' })
  // Resetting from HTML would empty the live copy (#5697): hand the text back instead
  if (stored.unreadable) {
    throw createError({ status: 409, statusText: 'Stored text is not in the editor format', data: { locale, content: stored.text } })
  }

  const { error } = await updateCollabRoomDoc(
    { teamId: team.id, roomType: 'pagesPages', roomId: `pagesPages-${pageId}`, actorId: `user:${user.id}` },
    resetLiveFragment(`content-${locale}`, stored.content)
  )
  if (error) throw createError({ status: 503, statusText: error })

  return { data: { pageId, locale }, error: null }
})
