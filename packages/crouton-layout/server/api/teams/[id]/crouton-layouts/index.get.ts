import { and, desc, eq, like } from 'drizzle-orm'
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { layoutConfigs } from '../../../../database/schema/layoutConfigs'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'

type Row = typeof layoutConfigs.$inferSelect

/**
 * List the team's **saved blocks** (#5338), newest first: every `layout_configs`
 * row of this team whose id starts with `saved-block-` (never `default` or any
 * other layout). `tree.meta` is lifted to `icon` / `description`; the tree goes
 * back through `sanitizeLayoutTree` (which drops `meta`) and a row whose tree
 * fails it is skipped.
 */
export default defineEventHandler(async (event) => {
  const { team } = await resolveTeamAndCheckMembership(event)

  const rows: Row[] = await useDB()
    .select()
    .from(layoutConfigs)
    .where(and(eq(layoutConfigs.teamId, team.id), like(layoutConfigs.id, 'saved-block-%')))
    .orderBy(desc(layoutConfigs.createdAt))

  return rows.flatMap(toSavedBlock)
})

/** A non-empty string, or undefined. */
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** The row's `tree.meta` as a plain object ({} when absent). */
function metaOf(tree: unknown): Record<string, unknown> {
  const meta = (tree as { meta?: unknown } | null)?.meta
  return typeof meta === 'object' && meta ? meta as Record<string, unknown> : {}
}

/** One list entry, or none when the stored tree is not a valid layout. */
function toSavedBlock(row: Row) {
  const tree = sanitizeLayoutTree(row.tree)
  if (!tree) return []
  const meta = metaOf(row.tree)
  const description = text(meta.description)
  return [{ id: row.id, name: row.name, icon: text(meta.icon) ?? 'i-lucide-layout-template', ...(description ? { description } : {}), tree }]
}
