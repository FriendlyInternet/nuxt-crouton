import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { createError, defineEventHandler, getRouterParam, useServerHooks } from 'nuxt/server'

/**
 * DELETE /api/teams/[id]/translations-ui/[translationId]
 * Delete a team-specific translation override (reverts to system translation)
 */
export default defineEventHandler(async (event) => {
  const translationId = getRouterParam(event, 'translationId', { decode: true })

  if (!translationId) {
    throw createError({
      status: 400,
      statusText: 'Translation ID is required'
    })
  }

  // Get team and verify membership
  const { team, user } = await requireCan(event, 'translations:manage')


  // Verify the translation belongs to this team and capture beforeData
  const beforeData = await verifyTeamTranslation(translationId, team.id)

  const result = await deleteTranslation(translationId)

  // Emit the server-side operation event (non-blocking, #4728)
  try {
    await useServerHooks().callHook('crouton:operation', {
      type: 'i18n:translation-ui:deleted',
      source: 'crouton-i18n',
      teamId: team.id,
      userId: user.id,
      metadata: { translationId, keyPath: beforeData?.keyPath }
    })
  } catch {
    // Non-critical: a failing listener must not fail the request
  }

  return result
})
