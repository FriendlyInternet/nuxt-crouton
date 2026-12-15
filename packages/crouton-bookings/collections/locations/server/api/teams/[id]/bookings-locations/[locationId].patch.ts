// Team-based endpoint - requires @fyit/crouton-auth package
// The requireCan utility handles team resolution and auth
import { z } from 'zod'
import { eq, and } from 'drizzle-orm'
import { useNitroApp } from 'nitropack/runtime'
import { bookingsLocations } from '../../../../database/schema'
import { assertBookingsLocationReferences, updateBookingsLocation, getBookingsLocationsByIds } from '../../../../database/queries'
import { requireCan, can } from '@fyit/crouton-auth/server/utils/team-auth'
import { ensureLocationProducts } from '../../../../../../../server/utils/location-products'

// A location lists each team product once, with a whole-number stock of at least 1 (#3967)
const productsSchema = z.array(z.object({
  product: z.string().min(1),
  stock: z.number().int().min(1)
})).refine(list => new Set(list.map(p => p.product)).size === list.length, { message: 'Each product may be listed once' }).nullish()

// Hand-added body validation (#3377). `locale` is a transient merge hint, not a column.
const bodySchema = z.object({
  title: z.string().min(1),
  color: z.string().nullish(),
  street: z.string().nullish(),
  zip: z.string().nullish(),
  city: z.string().nullish(),
  location: z.string().nullish(),
  content: z.string().nullish(),
  allowedMemberIds: z.array(z.string()).nullish(),
  slots: z.array(z.object({
    id: z.string(),
    label: z.string()
  })).nullish(),
  products: productsSchema,
  openDays: z.array(z.number()).nullish(),
  slotSchedule: z.record(z.string(), z.any()).nullish(),
  blockedDates: z.array(z.any()).nullish(),
  offerFullDay: z.boolean().nullish(),
  maxBookingsPerMonth: z.number().int().nullish(),
  translations: z.record(z.string(), z.object({
    title: z.string().optional(),
    street: z.string().optional(),
    zip: z.string().optional(),
    city: z.string().optional(),
    content: z.string().optional()
  })).nullish()
}).partial().extend({ locale: z.string().optional() }).strip()

export default defineEventHandler(async (event) => {
  const { locationId } = getRouterParams(event)
  if (!locationId) {
    throw createError({ status: 400, statusText: 'Missing location ID' })
  }
  const { team, user } = await requireCan(event, 'bookings:manage')

  const body = await readValidatedBody(event, bodySchema.parse)
  await assertBookingsLocationReferences(team.id, body)

  // Handle translation updates properly
  if (body.translations && body.locale) {
    const [existing] = await getBookingsLocationsByIds(team.id, [locationId]) as any[]
    if (existing) {
      body.translations = {
        ...existing.translations,
        [body.locale]: {
          ...existing.translations?.[body.locale],
          ...body.translations[body.locale]
        }
      }
    }
  }

  // The plain row before the save, for the Activité entry (#4689). A failed read never blocks the save.
  let before: Record<string, unknown> | null = null
  try {
    [before = null] = await (useDB() as any).select().from(bookingsLocations)
      .where(and(eq(bookingsLocations.id, locationId), eq(bookingsLocations.teamId, team.id)))
  }
  catch { before = null }

  const location = await updateBookingsLocation(locationId, team.id, user.id, {
    title: body.title,
    color: body.color,
    street: body.street,
    zip: body.zip,
    city: body.city,
    location: body.location,
    content: body.content,
    allowedMemberIds: body.allowedMemberIds,
    slots: body.slots,
    products: body.products,
    openDays: (body.openDays) as unknown as string[] | undefined,
    slotSchedule: body.slotSchedule,
    blockedDates: body.blockedDates,
    maxBookingsPerMonth: body.maxBookingsPerMonth,
    translations: body.translations
  } as Parameters<typeof updateBookingsLocation>[3], { seesAll: await can(team.id, user.id, 'bookings:manage', event) })

  // A PATCH that leaves products NULL (e.g. sends `products: null`) gets the own product back (#4044)
  const result = (await ensureLocationProducts(useDB(), team.id, location.id)) ?? location

  // One Activité `update` with before/after; awaited and guarded: a hook failure never fails the save (#4689)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'update', collection: 'bookingsLocations',
      itemId: locationId, before, after: result as Record<string, unknown>, source: 'crouton-bookings',
    })
  }
  catch (err) { console.error('[bookings-locations] Activity hook failed:', err) }
  return result
})
