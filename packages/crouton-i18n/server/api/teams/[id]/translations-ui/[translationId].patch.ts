import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { createError, defineEventHandler, getRouterParam, readBody, useServerHooks } from 'nuxt/server'

/**
 * PATCH /api/teams/[id]/translations-ui/[translationId]
 * Update a team-specific translation override
 *
 * Body:
 * - values: Record<string, string> (optional)
 * - description: string (optional)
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


  const body = await readBody<{ values?: Record<string, string>, description?: string }>(event)

  // Verify the translation belongs to this team and capture beforeData
  const beforeData = await verifyTeamTranslation(translationId, team.id)

  // Update translation - for teams, only allow updating values and description
  const updateData = {
    ...(body.values && { values: body.values }),
    ...(body.description !== undefined && { description: body.description })
    // Don't allow teams to update category, keyPath, or isOverrideable
  }

  const result = await updateTranslation(translationId, updateData)

  // Emit the server-side operation event (non-blocking, #4728)
  try {
    await useServerHooks().callHook('crouton:operation', {
      type: 'i18n:translation-ui:updated',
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
