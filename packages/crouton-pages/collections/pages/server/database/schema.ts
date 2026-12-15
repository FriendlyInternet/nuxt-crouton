import { nanoid } from 'nanoid'
import { sqliteTable, text, integer, real, customType, uniqueIndex, index } from 'drizzle-orm/sqlite-core'

// Custom JSON column that handles NULL values gracefully during LEFT JOINs
const jsonColumn = customType<any>({
  dataType() {
    return 'text'
  },
  fromDriver(value: unknown): any {
    if (value === null || value === undefined || value === '') {
      return null
    }
    try {
      return JSON.parse(value as string)
    } catch {
      return null
    }
  },
  toDriver(value: any): string {
    return JSON.stringify(value)
  },
})
// Note: This collection has translatable fields: title, slug, content, seoTitle, seoDescription
// Translations are stored in a JSON field without indexes for performance baseline

export const pagesPages = sqliteTable('pages_pages', {
  id: text('id').primaryKey().$default(() => nanoid()),

  teamId: text('teamId').notNull(),
  owner: text('owner').notNull(),

  // Hierarchy fields for tree structure
  parentId: text('parentId'),
  path: text('path').notNull().$default(() => '/'),
  depth: integer('depth').notNull().$default(() => 0),
  order: integer('order').notNull().$default(() => 0),
  title: text('title').notNull(),
  slug: text('slug').notNull(),
  pageType: text('pageType').notNull(),
  content: text('content'),
  config: jsonColumn('config').$default(() => ({})),
  status: text('status').notNull(),
  visibility: text('visibility').notNull(),
  publishedAt: integer('publishedAt', { mode: 'timestamp' }).$default(() => new Date()),
  showInNavigation: integer('showInNavigation', { mode: 'boolean' }).$default(() => true),
  layout: text('layout'),
  seoTitle: text('seoTitle'),
  seoDescription: text('seoDescription'),
  ogImage: text('ogImage'),
  robots: text('robots'),
  // Note: No indexes on translations - measure performance first
  // Add indexes only if queries exceed 50ms with real data
  translations: jsonColumn('translations').$type<{
    [locale: string]: {
      title?: string
      slug?: string
      content?: string
      seoTitle?: string
      seoDescription?: string
    }
  }>(),

  createdAt: integer('createdAt', { mode: 'timestamp' }).notNull().$default(() => new Date()),
  updatedAt: integer('updatedAt', { mode: 'timestamp' }).notNull().$onUpdate(() => new Date()),
  createdBy: text('createdBy').notNull(),
  updatedBy: text('updatedBy').notNull()
}, (table) => [
  uniqueIndex('pages_pages_team_slug_idx').on(table.teamId, table.slug)
])

// Kept copies of a language's text, one per text save, newest 20 per page per language (#5053).
// createdAt is millisecond-precise so quick saves within the same second don't tie in the trim.
export const pagesVersions = sqliteTable('pages_versions', {
  id: text('id').primaryKey().$default(() => nanoid()),
  teamId: text('teamId').notNull(),
  pageId: text('pageId').notNull(),
  locale: text('locale').notNull(),
  content: text('content').notNull(),
  createdAt: integer('createdAt', { mode: 'timestamp_ms' }).notNull().$default(() => new Date()),
  createdBy: text('createdBy').notNull()
}, (table) => [
  index('pages_versions_team_page_locale_created_idx').on(table.teamId, table.pageId, table.locale, table.createdAt)
])
