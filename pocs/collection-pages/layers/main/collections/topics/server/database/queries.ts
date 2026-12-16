// Generated with JSON field post-processing support (v2025-01-11)
import { eq, and, desc, inArray, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import * as tables from './schema'
import type { MainTopic, NewMainTopic } from '../../types'
import { user } from '~~/server/db/schema'

// Overload order matters: the paginated signature (required `limit`) must come
// first so non-paginated calls fall through to the array overload.
export async function getAllMainTopics(teamId: string, opts: { owner?: string; createdBy?: string; updatedBy?: string; limit: number; offset?: number }): Promise<{ items: any[]; total: number }>
export async function getAllMainTopics(teamId: string, opts?: { owner?: string; createdBy?: string; updatedBy?: string }): Promise<any[]>
export async function getAllMainTopics(teamId: string, opts: { owner?: string; createdBy?: string; updatedBy?: string; limit?: number; offset?: number } = {}) {
  const db = useDB()

  const ownerUser = alias(user as any, 'ownerUser')
  const createdByUser = alias(user as any, 'createdByUser')
  const updatedByUser = alias(user as any, 'updatedByUser')
  const conditions = [eq(tables.mainTopics.teamId, teamId)]
  if (opts.owner) conditions.push(eq(tables.mainTopics.owner, opts.owner))
  if (opts.createdBy) conditions.push(eq(tables.mainTopics.createdBy, opts.createdBy))
  if (opts.updatedBy) conditions.push(eq(tables.mainTopics.updatedBy, opts.updatedBy))
  const whereExpr = and(...conditions)

  let listQuery = (db as any)
    .select({
      ...tables.mainTopics,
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
    .from(tables.mainTopics)
    .leftJoin(ownerUser, eq(tables.mainTopics.owner, ownerUser.id))
    .leftJoin(createdByUser, eq(tables.mainTopics.createdBy, createdByUser.id))
    .leftJoin(updatedByUser, eq(tables.mainTopics.updatedBy, updatedByUser.id))
    .where(whereExpr)
    .orderBy(desc(tables.mainTopics.createdAt))

  if (opts.limit != null) {
    listQuery = listQuery.limit(opts.limit).offset(opts.offset ?? 0)
  }

  const topics = await listQuery

  if (opts.limit != null) {
    const [countRow] = await (db as any)
      .select({ count: sql`count(*)` })
      .from(tables.mainTopics)
      .where(whereExpr)
    return { items: topics, total: Number(countRow?.count ?? 0) }
  }

  return topics
}

export async function getMainTopicsByIds(teamId: string, topicIds: string[]) {
  const db = useDB()

  const ownerUser = alias(user as any, 'ownerUser')
  const createdByUser = alias(user as any, 'createdByUser')
  const updatedByUser = alias(user as any, 'updatedByUser')

  const topics = await (db as any)
    .select({
      ...tables.mainTopics,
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
    .from(tables.mainTopics)
    .leftJoin(ownerUser, eq(tables.mainTopics.owner, ownerUser.id))
    .leftJoin(createdByUser, eq(tables.mainTopics.createdBy, createdByUser.id))
    .leftJoin(updatedByUser, eq(tables.mainTopics.updatedBy, updatedByUser.id))
    .where(
      and(
        eq(tables.mainTopics.teamId, teamId),
        inArray(tables.mainTopics.id, topicIds)
      )
    )
    .orderBy(desc(tables.mainTopics.createdAt))

  return topics
}

export async function createMainTopic(data: NewMainTopic) {
  const db = useDB()

  const [topic] = await (db as any)
    .insert(tables.mainTopics)
    .values(data)
    .returning()

  return topic
}

export async function updateMainTopic(
  recordId: string,
  teamId: string,
  userId: string,
  updates: Partial<MainTopic>,
  options?: { seesAll?: boolean }
) {
  const db = useDB()
  const seesAll = options?.seesAll === true

  const conditions = [
    eq(tables.mainTopics.id, recordId),
    eq(tables.mainTopics.teamId, teamId),
  ]
  if (!seesAll) {
    conditions.push(eq(tables.mainTopics.owner, userId))
  }

  const [topic] = await (db as any)
    .update(tables.mainTopics)
    .set({
      ...updates,
      updatedBy: userId
    })
    .where(and(...conditions))
    .returning()

  if (!topic) {
    throw createError({
      status: 404,
      statusText: 'MainTopic not found or unauthorized'
    })
  }

  return topic
}

export async function deleteMainTopic(
  recordId: string,
  teamId: string,
  userId: string,
  options?: { seesAll?: boolean }
) {
  const db = useDB()
  const seesAll = options?.seesAll === true

  const conditions = [
    eq(tables.mainTopics.id, recordId),
    eq(tables.mainTopics.teamId, teamId),
  ]
  if (!seesAll) {
    conditions.push(eq(tables.mainTopics.owner, userId))
  }

  const [deleted] = await (db as any)
    .delete(tables.mainTopics)
    .where(and(...conditions))
    .returning()

  if (!deleted) {
    if (!seesAll) {
      const [existing] = await (db as any)
        .select({ id: tables.mainTopics.id })
        .from(tables.mainTopics)
        .where(and(
          eq(tables.mainTopics.id, recordId),
          eq(tables.mainTopics.teamId, teamId),
        ))
        .limit(1)
      if (existing) {
        throw createError({
          status: 403,
          statusText: 'MainTopic can only be deleted by its owner'
        })
      }
    }
    throw createError({
      status: 404,
      statusText: 'MainTopic not found or unauthorized'
    })
  }

  return { success: true }
}