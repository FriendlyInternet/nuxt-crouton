/**
 * The public binders of a collection (#4426) — shared by the public list and item
 * endpoints, which each used to carry their own copy of this lookup.
 *
 * `publicBinderConfigs` returns the parsed `config` of every published, public
 * `pages:collection-binder` page of the team whose `config.collection` is the
 * requested collection. `shownByAnyBinder` says whether at least one of them shows
 * an item (`binderShowsItem`, `app/utils/binder-groups.ts`): an item no public
 * binder shows is never served anonymously.
 */
import { eq, and } from 'drizzle-orm'
import { parseJsonObject } from '../../app/utils/page-path'
import { binderShowsItem } from '../../app/utils/binder-groups'

export async function publicBinderConfigs(
  database: any,
  teamId: string,
  collection: string
): Promise<Record<string, any>[]> {
  const pagesSchema = await import('../../collections/pages/server/database/schema')

  const binderPages = await database
    .select()
    .from(pagesSchema.pagesPages as any)
    .where(
      and(
        eq(pagesSchema.pagesPages.teamId as any, teamId),
        eq(pagesSchema.pagesPages.pageType as any, 'pages:collection-binder'),
        eq(pagesSchema.pagesPages.status as any, 'published'),
        eq(pagesSchema.pagesPages.visibility as any, 'public')
      )
    )

  return (binderPages as any[])
    .map(page => parseJsonObject(page.config))
    .filter(config => config.collection === collection)
}

export function shownByAnyBinder(configs: Record<string, any>[], item: Record<string, any>): boolean {
  return configs.some(config => binderShowsItem(config, item))
}
