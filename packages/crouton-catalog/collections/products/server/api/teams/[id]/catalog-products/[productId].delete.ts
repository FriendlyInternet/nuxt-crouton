/// <reference path="../../../../../../../server/crouton-hooks.d.ts" />
// Only a team admin may delete a product; the query only matches this team's rows.
// Before deleting, packages that store product ids may refuse it through the
// `crouton:catalog:before-delete-product` hook (#4278).
import { createError, defineEventHandler, getRouterParams, useServerHooks } from 'nuxt/server'
import { eq, and } from 'drizzle-orm'
import { catalogProducts } from '../../../../database/schema'
import { deleteCatalogProduct } from '../../../../database/queries'
import { requireTeamAdmin } from '@fyit/crouton-auth/server/utils/team'

export default defineEventHandler(async (event) => {
  const { productId } = getRouterParams(event, { decode: true })
  if (!productId) {
    throw createError({ status: 400, statusText: 'Missing product ID' })
  }
  const { team, user, membership } = await requireTeamAdmin(event)

  const payload = { teamId: team.id, productId, blockers: [] as string[] }
  try {
    await useServerHooks().callHook('crouton:catalog:before-delete-product', payload)
  } catch (err) {
    console.error('[crouton-catalog] before-delete-product hook failed:', err)
    throw createError({
      status: 409,
      statusText: 'Product in use check failed',
      message: 'Could not check whether this product is still in use. Nothing was deleted.',
    })
  }
  if (payload.blockers.length) {
    throw createError({ status: 409, statusText: 'Product in use', message: payload.blockers.join(' ') })
  }

  // The plain row before the delete, for the Activité entry (#4785). A failed read never blocks the delete.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(catalogProducts)
      .where(and(eq(catalogProducts.id, productId), eq(catalogProducts.teamId, team.id)))
  }
  catch { before = null }

  const result = await deleteCatalogProduct(productId, team.id, user.id, { role: membership.role })

  // One Activité `delete` with the row as it was; awaited and guarded: a hook failure never fails the delete (#4785)
  try {
    await useServerHooks().callHook('crouton:activity', {
      event, teamId: team.id, operation: 'delete', collection: 'catalogProducts',
      itemId: productId, before, source: 'crouton-catalog',
    })
  }
  catch (err) { console.error('[catalog-products] Activity hook failed:', err) }
  return result
})
