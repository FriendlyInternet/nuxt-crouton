// Generated with JSON field post-processing support (v2025-01-11)
import { eq, and, desc, inArray, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import * as tables from './schema'
import type { MainAdmindoc, NewMainAdmindoc } from '../../types'
import { user } from '~~/server/db/schema'
import { createError } from 'nuxt/server'

// Overload order matters: the paginated signature (required `limit`) must come
// first so non-paginated calls fall through to the array overload.
export async function getAllMainAdmindocs(teamId: string, opts: { owner?: string; createdBy?: string; updatedBy?: string; limit: number; offset?: number }): Promise<{ items: any[]; total: number }>
export async function getAllMainAdmindocs(teamId: string, opts?: { owner?: string; createdBy?: string; updatedBy?: string }): Promise<any[]>
export async function getAllMainAdmindocs(teamId: string, opts: { owner?: string; createdBy?: string; updatedBy?: string; limit?: number; offset?: number } = {}) {
  const db = useDB()

  const ownerUser = alias(user as any, 'ownerUser')
  const createdByUser = alias(user as any, 'createdByUser')
  const updatedByUser = alias(user as any, 'updatedByUser')
  const conditions = [eq(tables.mainAdmindocs.teamId, teamId)]
  if (opts.owner) conditions.push(eq(tables.mainAdmindocs.owner, opts.owner))
  if (opts.createdBy) conditions.push(eq(tables.mainAdmindocs.createdBy, opts.createdBy))
  if (opts.updatedBy) conditions.push(eq(tables.mainAdmindocs.updatedBy, opts.updatedBy))
  const whereExpr = and(...conditions)

  let listQuery = (db as any)
    .select({
      ...tables.mainAdmindocs,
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
    .from(tables.mainAdmindocs)
    .leftJoin(ownerUser, eq(tables.mainAdmindocs.owner, ownerUser.id))
    .leftJoin(createdByUser, eq(tables.mainAdmindocs.createdBy, createdByUser.id))
    .leftJoin(updatedByUser, eq(tables.mainAdmindocs.updatedBy, updatedByUser.id))
    .where(whereExpr)
    .orderBy(desc(tables.mainAdmindocs.createdAt))

  if (opts.limit != null) {
    listQuery = listQuery.limit(opts.limit).offset(opts.offset ?? 0)
  }

  const admindocs = await listQuery

  if (opts.limit != null) {
    const [countRow] = await (db as any)
      .select({ count: sql`count(*)` })
      .from(tables.mainAdmindocs)
      .where(whereExpr)
    return { items: admindocs, total: Number(countRow?.count ?? 0) }
  }

  return admindocs
}

export async function getMainAdmindocsByIds(teamId: string, admindocIds: string[]) {
  const db = useDB()

  const ownerUser = alias(user as any, 'ownerUser')
  const createdByUser = alias(user as any, 'createdByUser')
  const updatedByUser = alias(user as any, 'updatedByUser')

  const admindocs = await (db as any)
    .select({
      ...tables.mainAdmindocs,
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
    .from(tables.mainAdmindocs)
    .leftJoin(ownerUser, eq(tables.mainAdmindocs.owner, ownerUser.id))
    .leftJoin(createdByUser, eq(tables.mainAdmindocs.createdBy, createdByUser.id))
    .leftJoin(updatedByUser, eq(tables.mainAdmindocs.updatedBy, updatedByUser.id))
    .where(
      and(
        eq(tables.mainAdmindocs.teamId, teamId),
        inArray(tables.mainAdmindocs.id, admindocIds)
      )
    )
    .orderBy(desc(tables.mainAdmindocs.createdAt))

  return admindocs
}

export async function createMainAdmindoc(data: NewMainAdmindoc) {
  const db = useDB()

  const [admindoc] = await (db as any)
    .insert(tables.mainAdmindocs)
    .values(data)
    .returning()

  return admindoc
}

export async function updateMainAdmindoc(
  recordId: string,
  teamId: string,
  userId: string,
  updates: Partial<MainAdmindoc>,
  options?: { seesAll?: boolean }
) {
  const db = useDB()
  const seesAll = options?.seesAll === true

  const conditions = [
    eq(tables.mainAdmindocs.id, recordId),
    eq(tables.mainAdmindocs.teamId, teamId),
  ]
  if (!seesAll) {
    conditions.push(eq(tables.mainAdmindocs.owner, userId))
  }

  const [admindoc] = await (db as any)
    .update(tables.mainAdmindocs)
    .set({
      ...updates,
      updatedBy: userId
    })
    .where(and(...conditions))
    .returning()

  if (!admindoc) {
    throw createError({
      status: 404,
      statusText: 'MainAdmindoc not found or unauthorized'
    })
  }

  return admindoc
}

export async function deleteMainAdmindoc(
  recordId: string,
  teamId: string,
  userId: string,
  options?: { seesAll?: boolean }
) {
  const db = useDB()
  const seesAll = options?.seesAll === true

  const conditions = [
    eq(tables.mainAdmindocs.id, recordId),
    eq(tables.mainAdmindocs.teamId, teamId),
  ]
  if (!seesAll) {
    conditions.push(eq(tables.mainAdmindocs.owner, userId))
  }

  const [deleted] = await (db as any)
    .delete(tables.mainAdmindocs)
    .where(and(...conditions))
    .returning()

  if (!deleted) {
    if (!seesAll) {
      const [existing] = await (db as any)
        .select({ id: tables.mainAdmindocs.id })
        .from(tables.mainAdmindocs)
        .where(and(
          eq(tables.mainAdmindocs.id, recordId),
          eq(tables.mainAdmindocs.teamId, teamId),
        ))
        .limit(1)
      if (existing) {
        throw createError({
          status: 403,
          statusText: 'MainAdmindoc can only be deleted by its owner'
        })
      }
    }
    throw createError({
      status: 404,
      statusText: 'MainAdmindoc not found or unauthorized'
    })
  }

  return { success: true }
}

export const MainAdmindocsAccess = {"create":"admin","reorder":"admin"} as const

// Tree hierarchy queries (auto-generated when hierarchy: true)
// Type: MainAdmindoc with hierarchy fields

interface TreeItem {
  id: string
  path: string
  depth: number
  order: number
  [key: string]: any
}

export async function getTreeDataMainAdmindocs(teamId: string) {
  const db = useDB()

  const admindocs = await (db as any)
    .select()
    .from(tables.mainAdmindocs)
    .where(eq(tables.mainAdmindocs.teamId, teamId))
    .orderBy(tables.mainAdmindocs.path, tables.mainAdmindocs.order)

  return admindocs as TreeItem[]
}

export async function updatePositionMainAdmindoc(
  teamId: string,
  id: string,
  newParentId: string | null,
  newOrder: number
) {
  const db = useDB()

  // Get the current item to find its path
  const [current] = await (db as any)
    .select()
    .from(tables.mainAdmindocs)
    .where(
      and(
        eq(tables.mainAdmindocs.id, id),
        eq(tables.mainAdmindocs.teamId, teamId)
      )
    ) as TreeItem[]

  if (!current) {
    throw createError({
      status: 404,
      statusText: 'MainAdmindoc not found'
    })
  }

  // Calculate new path and depth
  let newPath: string
  let newDepth: number

  if (newParentId) {
    const [parent] = await (db as any)
      .select()
      .from(tables.mainAdmindocs)
      .where(
        and(
          eq(tables.mainAdmindocs.id, newParentId),
          eq(tables.mainAdmindocs.teamId, teamId)
        )
      ) as TreeItem[]

    if (!parent) {
      throw createError({
        status: 400,
        statusText: 'Parent MainAdmindoc not found'
      })
    }

    // Prevent moving item to its own descendant
    if (parent.path.startsWith(current.path)) {
      throw createError({
        status: 400,
        statusText: 'Cannot move item to its own descendant'
      })
    }

    newPath = `${parent.path}${id}/`
    newDepth = parent.depth + 1
  } else {
    newPath = `/${id}/`
    newDepth = 0
  }

  const oldPath = current.path

  // Update the item itself
  const [updated] = await (db as any)
    .update(tables.mainAdmindocs)
    .set({
      parentId: newParentId,
      path: newPath,
      depth: newDepth,
      order: newOrder
    })
    .where(
      and(
        eq(tables.mainAdmindocs.id, id),
        eq(tables.mainAdmindocs.teamId, teamId)
      )
    )
    .returning()

  // Update all descendants' paths if the path changed
  if (oldPath !== newPath) {
    // Get all descendants
    const descendants = await (db as any)
      .select()
      .from(tables.mainAdmindocs)
      .where(
        and(
          eq(tables.mainAdmindocs.teamId, teamId),
          sql`${tables.mainAdmindocs.path} LIKE ${oldPath + '%'} AND ${tables.mainAdmindocs.id} != ${id}`
        )
      ) as TreeItem[]

    // Update each descendant's path and depth
    for (const descendant of descendants) {
      const descendantNewPath = descendant.path.replace(oldPath, newPath)
      const depthDiff = newDepth - current.depth

      await (db as any)
        .update(tables.mainAdmindocs)
        .set({
          path: descendantNewPath,
          depth: descendant.depth + depthDiff
        })
        .where(eq(tables.mainAdmindocs.id, descendant.id))
    }
  }

  return updated
}

export async function reorderSiblingsMainAdmindocs(
  teamId: string,
  updates: { id: string; order: number }[]
) {
  const db = useDB()

  const results = []

  for (const update of updates) {
    const [updated] = await (db as any)
      .update(tables.mainAdmindocs)
      .set({ order: update.order })
      .where(
        and(
          eq(tables.mainAdmindocs.id, update.id),
          eq(tables.mainAdmindocs.teamId, teamId)
        )
      )
      .returning()

    if (updated) {
      results.push(updated)
    }
  }

  return results
}