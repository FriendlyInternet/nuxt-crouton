// Only a team admin may create a product; the team comes from the route, never the body.
import { defineEventHandler, readValidatedBody, useServerHooks } from 'nuxt/server'
import { z } from 'zod'
import { createCatalogProduct } from '../../../../database/queries'
import { requireTeamAdmin } from '@fyit/crouton-auth/server/utils/team'

// Body validation (#3377): wrong types -> 400, unknown/system keys are stripped.
const bodySchema = z.object({
  title: z.string().min(1),
  description: z.string().nullish(),
  active: z.boolean().nullish(),
  translations: z.record(z.string(), z.object({
    title: z.string().optional(),
    description: z.string().optional()
  })).nullish()
}).strip()

export default defineEventHandler(async (event) => {
  const { team, user } = await requireTeamAdmin(event)

  const body = await readValidatedBody(event, bodySchema.parse)

  const result = await createCatalogProduct({
    ...body,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  } as Parameters<typeof createCatalogProduct>[0])

  // One Activité `create`; awaited and guarded: a hook failure never fails the save (#4785).
  // `useServerHooks` from `nuxt/server`: no nitropack dependency, and the tests mock that module (#6123).
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'create', collection: 'catalogProducts',
      itemId: (result as any).id, after: result as Record<string, unknown>, source: 'crouton-catalog',
    })
  }
  catch (err) { console.error('[catalog-products] Activity hook failed:', err) }
  return result
})
