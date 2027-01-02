// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { eq, and } from 'drizzle-orm'
import { createError, defineEventHandler, getRouterParams, useServerHooks } from 'nuxt/server'
import { croutonAssets } from '../../../../database/schema'
import { deleteCroutonAsset } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

export default defineEventHandler(async (event) => {
  const { assetId } = getRouterParams(event, { decode: true })
  if (!assetId) {
    throw createError({ status: 400, statusText: 'Missing asset ID' })
  }
  const { team, user } = await resolveTeamAndCheckMembership(event)

  // The plain row before the delete, for the Activité entry (#4785). A failed read never blocks the delete.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(croutonAssets)
      .where(and(eq(croutonAssets.id, assetId), eq(croutonAssets.teamId, team.id)))
  }
  catch { before = null }

  const result = await deleteCroutonAsset(assetId, team.id, user.id, { seesAll: await can(team.id, user.id, 'collections:manage', event) })

  // One Activité `delete` with the row as it was; awaited and guarded: a hook failure never fails the delete (#4785)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'croutonAssets',
      itemId: assetId, before, source: 'crouton-assets',
    })
  }
  catch (err) { console.error('[crouton-assets] Activity hook failed:', err) }
  return result
})