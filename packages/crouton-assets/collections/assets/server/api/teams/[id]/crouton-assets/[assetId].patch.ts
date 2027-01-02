// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { z } from 'zod'
import { eq, and } from 'drizzle-orm'
import { createError, defineEventHandler, getRouterParams, readValidatedBody, useServerHooks } from 'nuxt/server'
import { croutonAssets } from '../../../../database/schema'
import { updateCroutonAsset } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'

// Hand-added body validation (#3377)
const bodySchema = z.object({
  filename: z.string().min(1),
  pathname: z.string().min(1),
  contentType: z.string().nullish(),
  size: z.number().int().nullish(),
  category: z.string().nullish(),
  width: z.number().int().nullish(),
  height: z.number().int().nullish(),
  alt: z.string().nullish(),
  uploadedAt: z.coerce.date().nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const { assetId } = getRouterParams(event, { decode: true })
  if (!assetId) {
    throw createError({ status: 400, statusText: 'Missing asset ID' })
  }
  const { team, user } = await resolveTeamAndCheckMembership(event)

  const body = await readValidatedBody(event, bodySchema.parse)

  // id, teamId, userId and updatedBy are server-owned: taking them from the
  // body let a member move an asset into another team (#2278).
  // The plain row before the save, for the Activité entry (#4785). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(croutonAssets)
      .where(and(eq(croutonAssets.id, assetId), eq(croutonAssets.teamId, team.id)))
  }
  catch { before = null }

  const result = await updateCroutonAsset(assetId, team.id, user.id, {
    filename: body.filename,
    pathname: body.pathname,
    contentType: body.contentType,
    size: body.size,
    category: body.category,
    width: body.width,
    height: body.height,
    alt: body.alt,
    uploadedAt: body.uploadedAt
  } as Parameters<typeof updateCroutonAsset>[3], { seesAll: await can(team.id, user.id, 'collections:manage', event) })

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4785)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'croutonAssets',
      itemId: assetId, before, after: result as Record<string, unknown>, source: 'crouton-assets',
    })
  }
  catch (err) { console.error('[crouton-assets] Activity hook failed:', err) }
  return result
})
