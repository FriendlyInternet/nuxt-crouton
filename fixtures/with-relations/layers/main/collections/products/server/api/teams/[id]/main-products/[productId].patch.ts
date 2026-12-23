// Team-based endpoint - requires @fyit/crouton-auth package
// The resolveTeamAndCheckMembership utility handles team resolution and auth
import { createError, defineEventHandler, getRouterParams, readValidatedBody, useServerHooks } from 'nuxt/server'
import { updateMainProduct, assertMainProductReferences } from '../../../../database/queries'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { can } from '@fyit/crouton-auth/server/utils/team-auth'
import { eq, and } from 'drizzle-orm'
import { mainProducts } from '../../../../database/schema'
import { z } from 'zod'

const bodySchema = z.object({
  title: z.string().min(1, 'title is required'),
  categoryId: z.string().nullish(),
  price: z.number().nullish(),
  inStock: z.boolean().nullish()
}).partial().strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const { productId } = getRouterParams(event, { decode: true })
  if (!productId) {
    throw createError({ status: 400, statusText: 'Missing product ID' })
  }

  const authTimer = timing.start('auth')
  const { team, user } = await resolveTeamAndCheckMembership(event)
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // Referenced records must belong to this team (#3378)
  await assertMainProductReferences(team.id, body)

  // Only include fields that were actually sent in the request
  const updates: Record<string, any> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) {
      updates[key] = value
    }
  }

  // The plain row before the save, for the Activité entry (#4766). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(mainProducts)
      .where(and(eq(mainProducts.id, productId), eq(mainProducts.teamId, team.id)))
  }
  catch { before = null }

  const dbTimer = timing.start('db')
  const result = await updateMainProduct(productId, team.id, user.id, updates, { seesAll: await can(team.id, user.id, 'collections:manage', event) })
  dbTimer.end()

  // One Activité `update` entry; a hook failure never fails the save (#4766)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'mainProducts',
      itemId: productId, before, after: result as Record<string, unknown>,
    })
  }
  catch (err) { console.error('[main-products] Activity hook failed:', err) }
  return result
})