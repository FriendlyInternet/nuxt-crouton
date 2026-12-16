// Generated with JSON field post-processing support (v2025-01-11)
import { eq, and, desc, inArray, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import * as tables from './schema'
import type { MainArticle, NewMainArticle } from '../../types'
import * as topicsSchema from '../../../topics/server/database/schema'
import { user } from '~~/server/db/schema'

// Overload order matters: the paginated signature (required `limit`) must come
// first so non-paginated calls fall through to the array overload.
export async function getAllMainArticles(teamId: string, opts: { topic?: string; owner?: string; createdBy?: string; updatedBy?: string; limit: number; offset?: number }): Promise<{ items: any[]; total: number }>
export async function getAllMainArticles(teamId: string, opts?: { topic?: string; owner?: string; createdBy?: string; updatedBy?: string }): Promise<any[]>
export async function getAllMainArticles(teamId: string, opts: { topic?: string; owner?: string; createdBy?: string; updatedBy?: string; limit?: number; offset?: number } = {}) {
  const db = useDB()

  const ownerUser = alias(user as any, 'ownerUser')
  const createdByUser = alias(user as any, 'createdByUser')
  const updatedByUser = alias(user as any, 'updatedByUser')
  const conditions = [eq(tables.mainArticles.teamId, teamId)]
  if (opts.topic) conditions.push(eq(tables.mainArticles.topic, opts.topic))
  if (opts.owner) conditions.push(eq(tables.mainArticles.owner, opts.owner))
  if (opts.createdBy) conditions.push(eq(tables.mainArticles.createdBy, opts.createdBy))
  if (opts.updatedBy) conditions.push(eq(tables.mainArticles.updatedBy, opts.updatedBy))
  const whereExpr = and(...conditions)

  let listQuery = (db as any)
    .select({
      ...tables.mainArticles,
      topicData: topicsSchema.mainTopics,
      ownerUser: {
        id: ownerUser.id,
        name: ownerUser.name,
        email: ownerUser.email,
        image: ownerUser.image
      },
      createdByUser: {
        id: createdByUser.id,
        name: createdByUser.name,
        email: createdByUser.email,
        image: createdByUser.image
      },
      updatedByUser: {
        id: updatedByUser.id,
        name: updatedByUser.name,
        email: updatedByUser.email,
        image: updatedByUser.image
      }
    } as any)
    .from(tables.mainArticles)
    .leftJoin(topicsSchema.mainTopics, eq(tables.mainArticles.topic, topicsSchema.mainTopics.id))
    .leftJoin(ownerUser, eq(tables.mainArticles.owner, ownerUser.id))
    .leftJoin(createdByUser, eq(tables.mainArticles.createdBy, createdByUser.id))
    .leftJoin(updatedByUser, eq(tables.mainArticles.updatedBy, updatedByUser.id))
    .where(whereExpr)
    .orderBy(desc(tables.mainArticles.createdAt))

  if (opts.limit != null) {
    listQuery = listQuery.limit(opts.limit).offset(opts.offset ?? 0)
  }

  const articles = await listQuery

  if (opts.limit != null) {
    const [countRow] = await (db as any)
      .select({ count: sql`count(*)` })
      .from(tables.mainArticles)
      .where(whereExpr)
    return { items: articles, total: Number(countRow?.count ?? 0) }
  }

  return articles
}

export async function getMainArticlesByIds(teamId: string, articleIds: string[]) {
  const db = useDB()

  const ownerUser = alias(user as any, 'ownerUser')
  const createdByUser = alias(user as any, 'createdByUser')
  const updatedByUser = alias(user as any, 'updatedByUser')

  const articles = await (db as any)
    .select({
      ...tables.mainArticles,
      topicData: topicsSchema.mainTopics,
      ownerUser: {
        id: ownerUser.id,
        name: ownerUser.name,
        email: ownerUser.email,
        image: ownerUser.image
      },
      createdByUser: {
        id: createdByUser.id,
        name: createdByUser.name,
        email: createdByUser.email,
        image: createdByUser.image
      },
      updatedByUser: {
        id: updatedByUser.id,
        name: updatedByUser.name,
        email: updatedByUser.email,
        image: updatedByUser.image
      }
    } as any)
    .from(tables.mainArticles)
    .leftJoin(topicsSchema.mainTopics, eq(tables.mainArticles.topic, topicsSchema.mainTopics.id))
    .leftJoin(ownerUser, eq(tables.mainArticles.owner, ownerUser.id))
    .leftJoin(createdByUser, eq(tables.mainArticles.createdBy, createdByUser.id))
    .leftJoin(updatedByUser, eq(tables.mainArticles.updatedBy, updatedByUser.id))
    .where(
      and(
        eq(tables.mainArticles.teamId, teamId),
        inArray(tables.mainArticles.id, articleIds)
      )
    )
    .orderBy(desc(tables.mainArticles.createdAt))

  return articles
}

export async function createMainArticle(data: NewMainArticle) {
  const db = useDB()

  const [article] = await (db as any)
    .insert(tables.mainArticles)
    .values(data)
    .returning()

  return article
}

export async function updateMainArticle(
  recordId: string,
  teamId: string,
  userId: string,
  updates: Partial<MainArticle>,
  options?: { seesAll?: boolean }
) {
  const db = useDB()
  const seesAll = options?.seesAll === true

  const conditions = [
    eq(tables.mainArticles.id, recordId),
    eq(tables.mainArticles.teamId, teamId),
  ]
  if (!seesAll) {
    conditions.push(eq(tables.mainArticles.owner, userId))
  }

  const [article] = await (db as any)
    .update(tables.mainArticles)
    .set({
      ...updates,
      updatedBy: userId
    })
    .where(and(...conditions))
    .returning()

  if (!article) {
    throw createError({
      status: 404,
      statusText: 'MainArticle not found or unauthorized'
    })
  }

  return article
}

export async function deleteMainArticle(
  recordId: string,
  teamId: string,
  userId: string,
  options?: { seesAll?: boolean }
) {
  const db = useDB()
  const seesAll = options?.seesAll === true

  const conditions = [
    eq(tables.mainArticles.id, recordId),
    eq(tables.mainArticles.teamId, teamId),
  ]
  if (!seesAll) {
    conditions.push(eq(tables.mainArticles.owner, userId))
  }

  const [deleted] = await (db as any)
    .delete(tables.mainArticles)
    .where(and(...conditions))
    .returning()

  if (!deleted) {
    if (!seesAll) {
      const [existing] = await (db as any)
        .select({ id: tables.mainArticles.id })
        .from(tables.mainArticles)
        .where(and(
          eq(tables.mainArticles.id, recordId),
          eq(tables.mainArticles.teamId, teamId),
        ))
        .limit(1)
      if (existing) {
        throw createError({
          status: 403,
          statusText: 'MainArticle can only be deleted by its owner'
        })
      }
    }
    throw createError({
      status: 404,
      statusText: 'MainArticle not found or unauthorized'
    })
  }

  return { success: true }
}

export async function assertMainArticleReferences(teamId: string, data: Record<string, any>) {
  await assertRefsInTeam(useDB(), teamId, [
    { field: 'topic', table: topicsSchema.mainTopics, value: data.topic },
  ])
}