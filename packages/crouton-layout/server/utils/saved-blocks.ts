/**
 * Reading a team's saved blocks (#5338, #6054) — every `layout_configs` row of
 * one team whose id starts with `saved-block-`, in ONE query, newest first.
 * `tree.meta` is lifted to `icon` / `description`; the tree goes back through
 * `sanitizeLayoutTree` (which drops `meta`) and a row whose tree fails it is
 * skipped. Used by `GET /api/teams/:id/crouton-layouts` and by crouton-pages,
 * which follows the saved blocks of a published page (`followSavedBlocks`).
 *
 * Errors (also a missing `layout_configs` table) are thrown: the caller decides.
 */
import { and, desc, eq, like } from 'drizzle-orm'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import type { SavedLayoutBlock } from '../../app/utils/layout-groups'
import { layoutConfigs } from '../database/schema/layoutConfigs'

type Row = typeof layoutConfigs.$inferSelect

/** The team's saved blocks, newest first. */
export async function readTeamSavedBlocks(teamId: string): Promise<SavedLayoutBlock[]> {
  const rows: Row[] = await useDB()
    .select()
    .from(layoutConfigs)
    .where(and(eq(layoutConfigs.teamId, teamId), like(layoutConfigs.id, 'saved-block-%')))
    .orderBy(desc(layoutConfigs.createdAt))
  return rows.flatMap(toSavedBlock)
}

/** A non-empty string, or undefined. */
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** The row's `tree.meta` as a plain object ({} when absent). */
function metaOf(tree: unknown): Record<string, unknown> {
  const meta = (tree as { meta?: unknown } | null)?.meta
  return typeof meta === 'object' && meta ? meta as Record<string, unknown> : {}
}

/** One saved block, or none when the stored tree is not a valid layout. */
export function toSavedBlock(row: Row): SavedLayoutBlock[] {
  const tree = sanitizeLayoutTree(row.tree)
  if (!tree) return []
  const meta = metaOf(row.tree)
  const description = text(meta.description)
  return [{ id: row.id, name: row.name, icon: text(meta.icon) ?? 'i-lucide-layout-template', ...(description ? { description } : {}), tree }]
}
