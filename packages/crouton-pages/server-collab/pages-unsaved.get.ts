/**
 * GET /api/teams/[id]/pages-unsaved — ids of this team's pages whose live
 * co-editing copy holds text that differs from the last save (#5863).
 *
 * Team members only (the admin page list's check). One call to the co-editing
 * service (`listCollabRoomStates`) whatever the number of pages; when it can't
 * be asked the answer says so — `{ live: 'unavailable', pageIds: [] }` — never
 * an empty "all saved" list. When the service cut its list, `truncated: true`
 * comes back with the ids found.
 *
 * Registered by ./module.ts only when crouton-collab is a layer.
 * `listCollabRoomStates` is crouton-collab's own Nitro auto-import — not
 * imported by name, so crouton-pages does not depend on crouton-collab.
 */
import { eq } from 'drizzle-orm'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { pagesPages } from '../collections/pages/server/database/schema'
import { blockEditorPredicate, unsavedPageIds, type PageRow } from './pages-unsaved'

type PagesUnsavedResponse =
  | { live: 'ok', pageIds: string[], truncated?: true }
  | { live: 'unavailable', pageIds: [] }

/** The team's page rows with every field `rowTranslations` reads. */
async function teamPageRows(teamId: string): Promise<PageRow[]> {
  return await (useDB() as any)
    .select({
      id: pagesPages.id,
      pageType: pagesPages.pageType,
      translations: pagesPages.translations,
      title: pagesPages.title,
      slug: pagesPages.slug,
      seoTitle: pagesPages.seoTitle,
      seoDescription: pagesPages.seoDescription,
      content: pagesPages.content
    })
    .from(pagesPages)
    .where(eq(pagesPages.teamId, teamId))
}

function siteDefaultLocale(): string {
  return (useRuntimeConfig() as { croutonI18n?: { defaultLocale?: string } }).croutonI18n?.defaultLocale || 'en'
}

export default defineEventHandler(async (event): Promise<PagesUnsavedResponse> => {
  const { team } = await resolveTeamAndCheckMembership(event)

  const res = await listCollabRoomStates({ teamId: team.id, roomType: 'pagesPages' })
  if (!res.available) {
    console.warn(`[pages-unsaved] live co-editing unavailable for team ${team.id}: ${res.reason}`)
    return { live: 'unavailable', pageIds: [] }
  }

  const rows = await teamPageRows(team.id)
  const hasBlockEditor = blockEditorPredicate((useAppConfig() as any).croutonApps)
  const pageIds = unsavedPageIds(rows, res.rooms, hasBlockEditor, siteDefaultLocale())

  if (res.truncated) {
    console.warn(`[pages-unsaved] the co-editing service cut its room list for team ${team.id}; the answer may miss pages`)
    return { live: 'ok', pageIds, truncated: true }
  }
  return { live: 'ok', pageIds }
})
