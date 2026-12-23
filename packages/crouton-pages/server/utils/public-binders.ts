/**
 * The public binders of a collection (#4426) — shared by the public list and item
 * endpoints, which each used to carry their own copy of this lookup.
 *
 * `publicBinderConfigs` returns the parsed `config` of every published, public
 * `pages:collection-binder` page of the team whose `config.collection` is the
 * requested collection. `shownByAnyBinder` says whether at least one of them shows
 * an item (`binderShowsItem`, `app/utils/binder-groups.ts`): an item no public
 * binder shows is never served anonymously.
 *
 * `publicBinderRows` returns the same binders as rows (no `content`, `config`
 * parsed); the page route picks the item's main binder from them (#5594).
 */
import { eq, and } from 'drizzle-orm'
import { parseJsonObject } from '../../app/utils/page-path'
import { binderShowsItem } from '../../app/utils/binder-groups'

export interface PublicBinderRow {
  id: string
  parentId: string | null
  slug: string
  translations: unknown
  pageType: string
  status: string
  visibility: string
  order: number | null
  robots: string | null
  config: Record<string, any>
}

export async function publicBinderRows(
  database: any,
  teamId: string,
  collection: string
): Promise<PublicBinderRow[]> {
  const pagesSchema = await import('../../collections/pages/server/database/schema')
  const t = pagesSchema.pagesPages as any

  const binderPages = await database
    .select({
      id: t.id,
      parentId: t.parentId,
      slug: t.slug,
      translations: t.translations,
      pageType: t.pageType,
      status: t.status,
      visibility: t.visibility,
      order: t.order,
      robots: t.robots,
      config: t.config
    })
    .from(t)
    .where(
      and(
        eq(pagesSchema.pagesPages.teamId as any, teamId),
        eq(pagesSchema.pagesPages.pageType as any, 'pages:collection-binder'),
        eq(pagesSchema.pagesPages.status as any, 'published'),
        eq(pagesSchema.pagesPages.visibility as any, 'public')
      )
    )

  return (binderPages as any[])
    .map(page => ({ ...page, config: parseJsonObject(page.config) }))
    .filter(page => page.config.collection === collection)
}

export async function publicBinderConfigs(
  database: any,
  teamId: string,
  collection: string
): Promise<Record<string, any>[]> {
  return (await publicBinderRows(database, teamId, collection)).map(row => row.config)
}

export function shownByAnyBinder(configs: Record<string, any>[], item: Record<string, any>): boolean {
  return configs.some(config => binderShowsItem(config, item))
}
