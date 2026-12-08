// Team-based endpoint - requires @fyit/crouton-auth package
// requireCan('pages:edit') handles team resolution, membership and the action check (#4711)
import { useNitroApp } from 'nitropack/runtime'
import { createPagesPage, getPagesPagesByIds } from '../../../../database/queries'
import { nanoid } from 'nanoid'
import { requireCan } from '@fyit/crouton-auth/server/utils/team-auth'
import { z } from 'zod'

const bodySchema = z.object({
  pageType: z.string().min(1, 'pageType is required'),
  config: z.record(z.string(), z.any()).nullish(),
  status: z.string().min(1, 'status is required'),
  visibility: z.string().min(1, 'visibility is required'),
  publishedAt: z.coerce.date().nullish(),
  showInNavigation: z.boolean().nullish(),
  layout: z.string().nullish(),
  ogImage: z.string().nullish(),
  robots: z.string().nullish(),
  title: z.string().nullish(),
  slug: z.string().nullish(),
  content: z.string().nullish(),
  seoTitle: z.string().nullish(),
  seoDescription: z.string().nullish(),
  parentId: z.string().nullable().optional(),
  translations: z.record(
    z.string(),
    z.object({
      title: z.string().min(1, 'Title is required'),
      slug: z.string().min(1, 'Slug is required'),
      content: z.string().optional(),
      seoTitle: z.string().optional(),
      seoDescription: z.string().optional()
    })
  )
}).strip()

export default defineEventHandler(async (event) => {
  const timing = useServerTiming(event)

  const authTimer = timing.start('auth')
  const { team, user } = await requireCan(event, 'pages:edit')
  authTimer.end()

  const body = await readValidatedBody(event, bodySchema.parse)

  // The app's default locale must carry a title and slug. Read at runtime: this
  // collection ships from the package (#2278), so it can't bake one app's locale in.
  const defaultLocale = useRuntimeConfig(event).croutonI18n?.defaultLocale || 'en'
  if (!(body.translations[defaultLocale]?.title && body.translations[defaultLocale]?.slug)) {
    throw createError({
      status: 400,
      statusText: `Translations for title, slug (${defaultLocale}) are required`
    })
  }

  // body is the validated payload (id is not part of the schema) — we generate the id for path calculation
  const dataWithoutId = body

  // Generate ID upfront for correct path calculation
  const recordId = nanoid()

  // Calculate path based on parentId
  let path = `/${recordId}/`
  let depth = 0

  if (dataWithoutId.parentId) {
    const [parent] = await getPagesPagesByIds(team.id, [dataWithoutId.parentId])
    if (parent) {
      path = `${parent.path}${recordId}/`
      depth = (parent.depth || 0) + 1
    }
  }

  // Convert date string to Date object
  if (dataWithoutId.publishedAt) {
    dataWithoutId.publishedAt = new Date(dataWithoutId.publishedAt)
  }
  const dbTimer = timing.start('db')
  const result = await createPagesPage({
    ...dataWithoutId,
    id: recordId,
    path,
    depth,
    teamId: team.id,
    owner: user.id,
    createdBy: user.id,
    updatedBy: user.id
  })
  dbTimer.end()

  // The languages created with a title (#4934)
  const locales = Object.keys(body.translations).filter(l => !!body.translations[l]?.title?.trim())

  // One Activité `create` for the id generated above; awaited and guarded: a hook failure never fails the save (#4785)
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      event, teamId: team.id, operation: 'create', collection: 'pagesPages',
      itemId: recordId, after: result as Record<string, unknown>, source: 'crouton-pages',
      ...(locales.length ? { metadata: { locales } } : {}),
    })
  }
  catch (err) { console.error('[pages-pages] Activity hook failed:', err) }
  return result
})